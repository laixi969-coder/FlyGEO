import { promptTerms,sceneWords } from "./keywordDirectory";
import { liveAnswers } from "./measurements";
import type { MonitorPrompt, ProbeResult } from "@/types/geo";
import { DOMESTIC_PLATFORMS, platformOfAnswer } from "./domesticCoverage";
import { decisionFor } from "./userQuestions";
import { answerSources } from "./verification";

export function keywordReport(brandId: string, prompts: MonitorPrompt[], results: ProbeResult[],categories:string[]=[]) {
  const byQuestion = new Map<string, ProbeResult[]>();
  const valid = liveAnswers(results, brandId);
  for (const row of valid) {
    const text = row.promptText.trim();
    const list = byQuestion.get(text) ?? [];
    list.push(row);
    byQuestion.set(text, list);
  }
  return prompts.filter((p) => p.brandId === brandId).map((prompt) => {
    const rows = byQuestion.get(prompt.text.trim()) || [];
    const byPlatform = new Map<string, { name: string; total: number; mentions: number }>();
    for (const row of rows) {
      const family = platformOfAnswer(row);
      const platform = DOMESTIC_PLATFORMS.find((candidate) => candidate.id === family);
      const name = platform?.name || row.model;
      const key = family || row.model;
      const stats = byPlatform.get(key) ?? { name, total: 0, mentions: 0 };
      stats.total++;
      if (row.mentioned) stats.mentions++;
      byPlatform.set(key, stats);
    }
    const terms=promptTerms(prompt,categories);
    return { id: prompt.id,...terms,questionKind:prompt.questionKind,scenes:sceneWords(terms),
      intent: decisionFor(prompt.text)?.label ?? prompt.intent,
      originalCount: new Set(prompt.originalSources).size,
      basis: prompt.origin==="quick-check" ? "访客快检" : prompt.originalSources?.length ? "有原话记录" : prompt.expansionSources?.length ? "原话拓展 · 待验证" : "未关联原话",
      tier: prompt.tier || "", enabled: prompt.enabled, platforms: [...byPlatform.values()],
      samples: rows.map((r) => ({ id: r.id, model: r.model, channel: r.observationChannel || "unknown",
        date: r.createdAt, mentioned: r.mentioned, conversation: r.observationUrl, ...answerSources(r) })) };
  });
}
