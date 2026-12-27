import type { BrandProfile, MonitorPrompt } from "@/types/geo";
import { importWebObservations } from "./webObservations";
import { surveyQuestions, surveyTopics } from "@/data/domesticSurvey";
import { DOMESTIC_PLATFORMS, consumerSession } from "./consumerEvidence";
import { guestReasons, type Failure } from "./guestMonitor";
import { sourceSamples, type SourceSample } from "./sourceTrends";
import { csvCell } from "./exportText";

export function surveyCoverageCsv(
  samples: SourceSample[],
  stops: { platform: string; question: string; status: string }[],
) {
  const rows = [["行业", "核心词", "原题", ...DOMESTIC_PLATFORMS.map((p) => p.webName || p.name)]];
  for (const { industry, keyword, question } of surveyQuestions) {
    rows.push([
      industry,
      keyword,
      question,
      ...DOMESTIC_PLATFORMS.map((p) => {
        const answer = samples.find((s) => s.question === question && s.platform === p.id);
        if (answer) return "已回答 · " + answer.sources.reduce((sum, x) => sum + x.cards, 0) + " 条来源";
        const stop = stops.find((x) => x.platform === p.id);
        if (!stop) return "未计入";
        const reason =
          stop.status === "skipped"
            ? "本轮跳过"
            : stop.status === "profile_missing"
              ? "未登录"
              : guestReasons[stop.status as Failure] || "待核对";
        return stop.question === question ? reason : "未执行 · " + reason;
      }),
    ]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function surveySummary(observations: unknown, now = Date.now()) {
  if (!Array.isArray(observations) || observations.length > surveyQuestions.length * DOMESTIC_PLATFORMS.length)
    throw Error("请选择行业抽样导出的 observations.json。");
  const cells = new Set<string>(),
    sessions = new Set<string>();
  for (const r of observations) {
    if (
      !surveyQuestions.some((x) => x.question === r?.question) ||
      !DOMESTIC_PLATFORMS.some((x) => x.id === r.platform) ||
      (r.channel && r.channel !== "official_web")
    )
      throw Error("文件包含题库以外的原题或平台。");
    const key = JSON.stringify([r.platform, r.question]);
    if (cells.has(key)) throw Error("同一轮不能重复导入同一平台与题目。");
    cells.add(key);
  }
  const samples: SourceSample[] = [];
  const at = new Date(now).toISOString();
  for (const topic of surveyTopics) {
    const records = observations.filter((r) => topic.questions.includes(r.question));
    if (!records.length) continue;
    const brand: BrandProfile = {
      id: "survey-" + topic.keyword,
      name: "匿名行业问卷",
      aliases: [],
      identity: "brand_owner",
      market: "domestic",
      categories: [topic.industry],
      competitors: topic.competitors,
      website: "",
      region: "",
      summary: "",
      sources: [],
      createdAt: at,
      updatedAt: at,
    };
    const prompts: MonitorPrompt[] = topic.questions.map((text, i) => ({
      id: "q" + i,
      text,
      brandId: brand.id,
      enabled: true,
      createdAt: at,
      coreKeyword: topic.keyword,
      sceneKeywords: topic.industry,
      intent: i === 1 ? "品类推荐" : "场景痛点",
    }));
    const { items } = importWebObservations(records, brand, prompts, []);
    for (const p of items) {
      const key = JSON.stringify([p.consumerPlatform, consumerSession(p)]);
      if (sessions.has(key)) throw Error("同一会话不能计入不同题目。");
      sessions.add(key);
    }
    samples.push(...sourceSamples(brand, prompts, items, now));
  }
  return samples;
}
