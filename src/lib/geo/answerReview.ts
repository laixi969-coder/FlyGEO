import type { BrandProfile, ProbeResult } from "@/types/geo";
import { analyzeProbeAnswer } from "./analyzeAnswer";
import { visibleAnswerText } from "./diagnostics";
import { hasSamplingChannel, liveAnswers } from "./measurements";
import { consumerPlatforms } from "./consumerEvidence";
import { DEFAULT_TEXT_ENGINES } from "@/data/engines";

export const labels = ["未提及", "提及", "明确推荐", "明确不推荐", "待判断"] as const;
export type Label = (typeof labels)[number];
export type Role = "first" | "second" | "decision";
export type Votes = Partial<Record<Role, Label>>;
export type Ballots = Record<string, Votes>;

export function parseBallots(raw: string | null): Ballots {
  const rows = JSON.parse(raw ?? "{}");
  if (!rows || typeof rows !== "object" || Array.isArray(rows)) throw Error("盲标记录格式错误");
  for (const v of Object.values(rows) as Votes[]) {
    if (
      !v ||
      typeof v !== "object" ||
      Array.isArray(v) ||
      Object.entries(v).some(([k, l]) => !["first", "second", "decision"].includes(k) || !labels.includes(l)) ||
      (v.decision && !(v.first && v.second && v.first !== v.second))
    )
      throw Error("盲标记录无效");
  }
  return rows;
}

export function reviewLanguage(text: string) {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "日语";
  if (/[가-힣]/u.test(text)) return "韩语";
  if (/推荐|适合|建议|首选/.test(text)) return "中文";
  if (/\b(?:recomiendo|recomendamos|precio|opción|marcas?|mejor|para el)\b/i.test(text)) return "西班牙语";
  if (/\b(?:recomendo|não|melhor|preço)\b/i.test(text)) return "葡萄牙语";
  if (/\b(?:je|recommande|recommandons|pour|meilleur|prix)\b/i.test(text)) return "法语";
  if (/\b(?:empfehle|empfehlen|nicht|besten|für|preis)\b/i.test(text)) return "德语";
  if (/\b(?:the|recommend(?:ed)?|i|for|is|can|and|it|we|to|a|best|avoid)\b/i.test(text)) return "英语";
  if (/\p{Script=Han}/u.test(text)) return "中文";
  return "其他或待核";
}

export function reviewEntry(row: ProbeResult) {
  if (row.providerMode === "demo") return "本地演示";
  if (!hasSamplingChannel(row)) return "渠道未知";
  const platform =
    row.observationChannel === "api"
      ? row.connectionId || row.engineId.split("/")[0]
      : (row.consumerPlatform ?? row.domesticPlatform ?? row.engineId.split("/").at(-1));
  const name = DEFAULT_TEXT_ENGINES.find((e) => e.id === platform)?.shortName ?? platform ?? row.engineName;
  if (row.observationChannel === "api")
    return row.apiOrigin === "custom" ? "自定义 API · " + platform : name + " · API";
  const consumer = consumerPlatforms.find(p => p.id === platform)?.name ?? name;
  return consumer + (row.observationChannel === "official_web" ? " · 官网" : " · 应用");
}

// Only ids, immutable capture time and labels are saved. Re-run the current rules without any human override.
export function reviewSamples(brand: BrandProfile, probes: ProbeResult[]) {
  return liveAnswers(probes, brand.id)
    .filter(hasSamplingChannel)
    .map((row) => {
      const { recommendation } = analyzeProbeAnswer(row.answerText, brand);
      const key = JSON.stringify([row.id, row.roundId, row.createdAt]);
      return {
        key,
        row,
        prediction: recommendation,
        entry: reviewEntry(row),
        language: reviewLanguage(visibleAnswerText(row.answerText)),
      };
    });
}

type Sample = ReturnType<typeof reviewSamples>[number];
export function consensus(v?: Votes) {
  if (!v?.first || !v.second) return;
  return v.first === v.second ? v.first : v.decision;
}

export function reviewError(expected: Label, actual: Label) {
  if (expected === "待判断") return "人工待核";
  if (expected === actual) return "";
  if (actual === "明确推荐") return "推荐误判";
  if (expected === "明确推荐") return "推荐漏判";
  if (actual === "未提及") return "提及漏判";
  if (expected === "未提及") return "提及误判";
  return "态度不一致";
}

export function scoreReviews(samples: Sample[], ballots: Ballots) {
  const groups = new Map<
    string,
    {
      entry: string;
      language: string;
      total: number;
      pending: number;
      disputes: number;
      skipped: number;
      scored: number;
      mentionFP: number;
      mentionFN: number;
      recommendationFP: number;
      recommendationFN: number;
      different: number;
    }
  >();
  for (const { entry, language, key, prediction } of samples) {
    const id = JSON.stringify([entry, language]);
    const row = groups.get(id) ?? {
      entry,
      language,
      total: 0,
      pending: 0,
      disputes: 0,
      skipped: 0,
      scored: 0,
      mentionFP: 0,
      mentionFN: 0,
      recommendationFP: 0,
      recommendationFN: 0,
      different: 0,
    };
    groups.set(id, row);
    row.total++;
    const v = ballots[key],
      expected = consensus(v);
    if (!v?.first || !v.second) row.pending++;
    else if (!expected) row.disputes++;
    else if (expected === "待判断") row.skipped++;
    else {
      row.scored++;
      if (prediction !== expected) row.different++;
      if (prediction !== "未提及" && expected === "未提及") row.mentionFP++;
      if (prediction === "未提及" && expected !== "未提及") row.mentionFN++;
      if (prediction === "明确推荐" && expected !== "明确推荐") row.recommendationFP++;
      if (prediction !== "明确推荐" && expected === "明确推荐") row.recommendationFN++;
    }
  }
  return [...groups.values()].sort((a, b) => b.different - a.different || b.scored - a.scored);
}
