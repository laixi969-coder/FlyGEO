import type { BrandProfile, HumanVerdict, ProbeResult, RecommendationVerdict, SentimentType } from "@/types/geo";
import { extractUrlsFromText } from "./sourceLinks";
import { analyzeSentimentScoped, buildEntityMatcher, classifyQuestion, visibleAnswerText } from "./diagnostics";
import { inspectQuickAnswer, recommendationVerdict } from "./quickCheck";

type Subject = Pick<BrandProfile, "name"> & Partial<Pick<BrandProfile, "aliases" | "competitors" | "archive">>;
const reviewed: Record<HumanVerdict, RecommendationVerdict> = {
  correct_recommend: "明确推荐",
  not_recommended: "明确不推荐",
  mentioned_not_recommended: "提及",
  incorrect_info: "信息有误",
  absent: "未提及",
};

function inspectProse(prose: string, brand: Subject) {
  const matcher = buildEntityMatcher([brand.name, ...(brand.aliases ?? [])]);
  const mentioned = Boolean(matcher?.test(prose));
  const recommendation = matcher ? recommendationVerdict(prose, matcher) : "待判断";
  let listPosition: number | null = null;
  let rank: number | null = null;
  if (mentioned && matcher) {
    for (const line of prose.split("\n")) {
      const item = line.replace(/\*\*/g, "").match(/^\s*(?:#{1,4}\s*)?(\d{1,2})[.、)）\]]\s*(.+)/);
      if (!item) continue;
      const position = Number(item[1]);
      const subject = item[2].split(/[:：]|\s[—–]\s/)[0];
      if (position < 1 || position > 20 || !matcher.test(subject)) continue;
      listPosition ??= position;
      // An endorsement elsewhere in the response cannot turn this list into a recommendation.
      if (recommendation === "明确推荐" && recommendationVerdict(line, matcher) === "明确推荐") {
        rank = position;
        break;
      }
    }
  }
  const sentiment: SentimentType = recommendation === "明确不推荐" ? "negative" :
    mentioned && matcher ? analyzeSentimentScoped(prose, matcher) : "neutral";
  return { mentioned, rank, listPosition, recommendation, sentiment };
}

function trackedNames(prose: string, brand: Subject, prior: string[] = []) {
  if (!brand.competitors) return prior;
  // Keep confirmed alias merges even if only the old spelling occurs in the source.
  return brand.competitors.filter((name) => prior.includes(name) || buildEntityMatcher([name])?.test(prose));
}

export function analyzeProbeAnswer(answerText: string, brand: Subject, explicitCitations: string[] = []) {
  const prose = visibleAnswerText(answerText);
  return {
    ...inspectProse(prose, brand),
    competitorsMentioned: trackedNames(prose, brand),
    citations: [...new Set([...explicitCitations, ...extractUrlsFromText(answerText)])],
  };
}

/** Derived display/measurement view. Never overwrite the recorded machine verdict or human note. */
export function effectiveProbe(row: ProbeResult, brand: Subject): ProbeResult {
  const prose = visibleAnswerText(row.answerText);
  const automatic = inspectProse(prose, brand);
  const manual = row.humanReview?.verdict;
  const recommendation = manual ? reviewed[manual] : automatic.recommendation;
  return {
    ...row,
    ...automatic,
    ...classifyQuestion(brand, { text: row.promptText, questionKind: row.questionKind }),
    recommendation,
    mentioned: manual ? manual !== "absent" : automatic.mentioned,
    rank: manual ? (manual === "correct_recommend" ? automatic.rank ?? automatic.listPosition : null) : automatic.rank,
    sentiment: manual === "absent" ? "neutral" : manual === "not_recommended" ? "negative" :
      manual === "correct_recommend" ? "positive" : automatic.sentiment,
    competitorsMentioned: trackedNames(prose, brand, row.competitorsMentioned),
  };
}

/** Candidate names are never counted until a user adds one to the tracked list. */
export function competitorCandidates(brand: BrandProfile, rows: ProbeResult[]) {
  const known = new Set([brand.name, ...brand.aliases, ...brand.competitors].map(n => n.trim().normalize("NFKC").toLowerCase()));
  const candidates = [];
  for (const row of rows) {
    if (row.brandId !== brand.id || row.providerMode !== "live") continue;
    for (const name of inspectQuickAnswer(row.answerText, brand.name).others) {
      const key = name.toLowerCase();
      if (known.has(key)) continue;
      known.add(key);
      candidates.push({ name, row });
      if (candidates.length === 5) return candidates;
    }
  }
  return candidates;
}
