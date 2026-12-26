import { additionalProbeTarget, isEngineConfigured, selectedProbeTargets, usesProviderOrigin, type ProbeTarget } from "@/data/engines";
import type { DomesticPlatformId, MonitorPrompt, ProbeResult, TextEngineConfig } from "@/types/geo";
import { latestModelBatches, liveCandidates } from "./measurements";
import { csvCell } from "./exportText";

export const apiPlatforms = [
  { id: "openai", name: "OpenAI" }, { id: "gemini", name: "Gemini" },
  { id: "claude", name: "Claude" }, { id: "perplexity", name: "Perplexity" },
  { id: "grok", name: "Grok" }, { id: "openrouter", name: "OpenRouter" },
] as const;

function outsideDomestic(id?: string) {
  const connection = id?.split("/")[0];
  return connection === "ollama" || apiPlatforms.some(p => p.id === connection);
}

import { DOMESTIC_PLATFORMS } from "./consumerEvidence";
export { DOMESTIC_PLATFORMS, consumerEntry, consumerPlatforms } from "./consumerEvidence";

export function modelPlatform(model: string, connectionId?: string): DomesticPlatformId | undefined {
  if (outsideDomestic(connectionId)) return;
  const id = (model || "").split("/").pop()!.replace(/^cmaas-/i, "");
  if (/embedding|rerank|distill|seedance|seedream|(?:^|[-_.])(?:image|video|audio|ocr|asr|tts|coder|code|vl)(?:[-_.\d]|$)/i.test(id)) return;
  if ((connectionId === "doubao" || connectionId === "doubao-web") && /^(?:ep|bot)-[\w-]+$/i.test(id)) return "doubao";
  return DOMESTIC_PLATFORMS.find((p) => p.model.test(id))?.id;
}

export function platformOfAnswer(row: ProbeResult) {
  if (row.apiOrigin === "custom") return;
  if (row.observationChannel === "official_web" || row.observationChannel === "official_app") {
    const platform = row.consumerPlatform ?? row.domesticPlatform;
    if (row.domesticPlatform && platform !== row.domesticPlatform) return;
    return DOMESTIC_PLATFORMS.find(p => p.id === platform)?.id;
  }
  return modelPlatform(row.model, row.connectionId ?? row.engineId);
}

// Only use a key on its saved connection. The provider's live catalog supplies every
// candidate that has not already been explicitly selected in the workspace.
export function domesticRoutes(engines: TextEngineConfig[], envIds: string[], catalogs: Partial<Record<string, { ids: string[] }>>) {
  const routes = new Map<DomesticPlatformId, ProbeTarget[]>();
  function add(engine: ProbeTarget) {
    if (outsideDomestic(engine.id) || !usesProviderOrigin(engine) || !isEngineConfigured(engine, envIds)) return;
    const family = modelPlatform(engine.model, engine.id);
    if (!family) return;
    const list = routes.get(family) ?? [];
    if (!list.some((candidate) => candidate.id === engine.id && candidate.model === engine.model)) list.push(engine);
    routes.set(family, list);
  }
  selectedProbeTargets(engines).forEach(add);
  for (const engine of engines) {
    if (outsideDomestic(engine.id) || !usesProviderOrigin(engine) || !isEngineConfigured(engine, envIds)) continue;
    add(engine);
    const ranked = (catalogs[engine.id]?.ids ?? []).filter((model) => modelPlatform(model))
      .map((model, index) => ({ model, index, priority: /preview|experimental|highspeed|prime/i.test(model) ? 2 : /flash/i.test(model) ? 0 : 1 }))
      .sort((a, b) => a.priority - b.priority || a.index - b.index);
    for (const { model } of ranked) add(model === engine.model ? engine : additionalProbeTarget(engine, model));
  }
  return routes;
}

export interface PlatformCoverage {
  id: DomesticPlatformId;
  name: string;
  answeredQuestions: number;
  requiredQuestions: number;
  apiQuestions: number;
  webQuestions: number;
  full: boolean;
  missing: string[];
}

export function enabledQuestions<T extends Pick<MonitorPrompt, "text" | "enabled">>(prompts: T[]) {
  const questions = new Map<string, T>();
  for (const p of prompts) {
    const text = p.text.trim();
    if (p.enabled && text && !questions.has(text)) questions.set(text, p);
  }
  return [...questions.values()];
}

export function coverageTasksCsv(coverage: PlatformCoverage[], samples: number) {
  const tasks = [...coverage].sort((a, b) => b.missing.length - a.missing.length)
    .flatMap(row => row.missing.map(q => [row.name, q, samples, DOMESTIC_PLATFORMS.find(p => p.id === row.id)!.home]));
  return "\uFEFF" + [["待补平台", "原始问句", "单一入口目标样本数", "官网入口"], ...tasks]
    .map(row => row.map(csvCell).join(",")).join("\r\n");
}

export function domesticCoverage(brandId: string, prompts: Pick<MonitorPrompt, "text" | "enabled">[], answers: ProbeResult[], samples = 1): PlatformCoverage[] {
  const required = enabledQuestions(prompts).map(p => p.text.trim());
  const allowed = new Set(required);
  const latest = latestModelBatches(liveCandidates(answers, brandId).filter(p => allowed.has(p.promptText.trim())));
  return DOMESTIC_PLATFORMS.map(({ id, name }) => {
    const api = new Map<string, Map<string, Set<number>>>();
    for (const p of latest.filter(p => p.observationChannel === "api" && platformOfAnswer(p) === id)) {
      const q = p.promptText.trim();
      const groups = api.get(q) ?? new Map<string, Set<number>>();
      const key = JSON.stringify([p.connectionId || p.engineId.split("/")[0], p.engineId, p.model, p.roundId || p.createdAt]);
      const observations = groups.get(key) ?? new Set<number>();
      observations.add(p.sampleIndex || 1);
      groups.set(key, observations);
      api.set(q, groups);
    }
    const web = new Map<string, number>();
    for (const p of latest.filter(p => p.observationChannel === "official_web" && platformOfAnswer(p) === id)) {
      const q = p.promptText.trim();
      web.set(q,(web.get(q) ?? 0) + 1);
    }
    const missing = required.filter((q) => Math.max(0, web.get(q) || 0,
      ...[...(api.get(q)?.values() ?? [])].map((group) => group.size)) < samples);
    return { id, name, answeredQuestions: required.length - missing.length, requiredQuestions: required.length,
      apiQuestions: api.size, webQuestions: web.size, full: required.length > 0 && missing.length === 0, missing };
  });
}
