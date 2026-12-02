import type { MonitorPrompt, ProbeResult } from "@/types/geo";
import { DOMESTIC_PLATFORMS, platformOfAnswer } from "./domesticCoverage";

export function keywordReport(brandId: string, prompts: MonitorPrompt[], results: ProbeResult[]) {
  const byQuestion = new Map<string, ProbeResult[]>();
  const valid = results.filter((r) => r.brandId === brandId && r.providerMode === "live" && r.answerText.trim());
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
    return { id: prompt.id, text: prompt.text, core: prompt.coreKeyword || "", longTail: prompt.longTailKeyword || "",
      intent: prompt.intent, tier: prompt.tier || "", enabled: prompt.enabled, platforms: [...byPlatform.values()],
      samples: rows.map((r) => ({ id: r.id, model: r.model, channel: r.observationChannel || "api",
        conversation: r.observationUrl, links: r.citations, providerLinks: r.providerCitations || [] })) };
  });
}
