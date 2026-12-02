import { additionalProbeTarget, isEngineConfigured, selectedProbeTargets, usesProviderOrigin, type ProbeTarget } from "@/data/engines";
import type { DomesticPlatformId, MonitorPrompt, ProbeResult, TextEngineConfig } from "@/types/geo";
import { latestModelBatches } from "./measurements";

type Platform = { id: DomesticPlatformId; name: string; webName?: string; home: string; hosts: string[]; model: RegExp };

export const DOMESTIC_PLATFORMS: Platform[] = [
  { id: "doubao", name: "豆包", home: "https://www.doubao.com/chat/", hosts: ["www.doubao.com", "doubao.com"], model: /^(?:doubao(?:-|$)|seed[-.]?\d)/i },
  { id: "glm", name: "智谱 GLM", home: "https://chatglm.cn/", hosts: ["chatglm.cn", "www.chatglm.cn"], model: /^(?:chat)?glm[-.\d]/i },
  { id: "hunyuan", name: "腾讯元宝 / 混元", webName: "腾讯元宝", home: "https://yuanbao.tencent.com/", hosts: ["yuanbao.tencent.com"], model: /^(?:hunyuan(?:[-.\d]|$)|hy[-.]?\d)/i },
  { id: "qwen", name: "千问", home: "https://www.qianwen.com/", hosts: ["www.qianwen.com", "qianwen.com", "tongyi.aliyun.com"], model: /^(?:qwen(?:[-.\d]|$)|qwq[-\d])/i },
  { id: "ernie", name: "百度文心", home: "https://wenxin.baidu.com/", hosts: ["wenxin.baidu.com", "yiyan.baidu.com"], model: /^ernie[-.\d]/i },
  { id: "kimi", name: "Kimi", home: "https://www.kimi.com/", hosts: ["www.kimi.com", "kimi.com", "kimi.moonshot.cn"], model: /^(?:kimi|moonshot)[-.\d]/i },
  { id: "deepseek", name: "DeepSeek", home: "https://chat.deepseek.com/", hosts: ["chat.deepseek.com"], model: /^deepseek[-.\d]/i },
];

export function modelPlatform(model: string, connectionId?: string): DomesticPlatformId | undefined {
  if (connectionId === "ollama" || connectionId?.startsWith("ollama/")) return;
  const id = (model || "").split("/").pop()!.replace(/^cmaas-/i, "");
  if (/embedding|rerank|distill|seedance|seedream|(?:^|[-_.])(?:image|video|audio|ocr|asr|tts|coder|code|vl)(?:[-_.\d]|$)/i.test(id)) return;
  if ((connectionId === "doubao" || connectionId === "doubao-web") && /^(?:ep|bot)-[\w-]+$/i.test(id)) return "doubao";
  return DOMESTIC_PLATFORMS.find((p) => p.model.test(id))?.id;
}

export function platformOfAnswer(row: ProbeResult) {
  return row.observationChannel === "official_web" ? row.domesticPlatform
    : modelPlatform(row.model, row.connectionId ?? row.engineId);
}

/** Strip navigation tracking while retaining parameters that identify the conversation. */
export function conversationUrl(raw: string) {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const name of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|from|from_logout|enter_type)$/i.test(name)) url.searchParams.delete(name);
    }
    url.searchParams.sort();
    return url.href;
  } catch { return ""; }
}

// Only use a key on its saved connection. The provider's live catalog supplies every
// candidate that has not already been explicitly selected in the workspace.
export function domesticRoutes(engines: TextEngineConfig[], envIds: string[], catalogs: Partial<Record<string, { ids: string[] }>>) {
  const routes = new Map<DomesticPlatformId, ProbeTarget[]>();
  function add(engine: ProbeTarget) {
    if (!isEngineConfigured(engine, envIds) || engine.id === "ollama") return;
    const family = modelPlatform(engine.model, usesProviderOrigin(engine) ? engine.id : undefined);
    if (!family) return;
    const list = routes.get(family) ?? [];
    if (!list.some((candidate) => candidate.id === engine.id && candidate.model === engine.model)) list.push(engine);
    routes.set(family, list);
  }
  selectedProbeTargets(engines).forEach(add);
  for (const engine of engines) {
    if (!isEngineConfigured(engine, envIds) || engine.id === "ollama") continue;
    if (usesProviderOrigin(engine)) add(engine);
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

export function domesticCoverage(brandId: string, prompts: Pick<MonitorPrompt, "text" | "enabled">[], answers: ProbeResult[], samples = 1): PlatformCoverage[] {
  const required = [...new Set(prompts.filter((p) => p.enabled).map((p) => p.text.trim()).filter(Boolean))];
  const allowed = new Set(required);
  const valid = answers.filter((p) => p.providerMode === "live" && p.brandId === brandId && p.answerText?.trim() && allowed.has(p.promptText.trim()));
  const latest = latestModelBatches(valid.filter((p) => p.observationChannel !== "official_web"));
  return DOMESTIC_PLATFORMS.map(({ id, name }) => {
    const api = new Map<string, Map<string, Set<number>>>();
    for (const p of latest.filter((p) => platformOfAnswer(p) === id)) {
      const q = p.promptText.trim();
      const groups = api.get(q) ?? new Map<string, Set<number>>();
      const key = JSON.stringify([p.engineId, p.model, p.roundId]);
      const observations = groups.get(key) ?? new Set<number>();
      observations.add(p.sampleIndex || 1);
      groups.set(key, observations);
      api.set(q, groups);
    }
    const web = new Map<string, Set<string>>();
    for (const p of valid.filter((p) => p.observationChannel === "official_web" && platformOfAnswer(p) === id)) {
      const q = p.promptText.trim();
      const sessions = web.get(q) ?? new Set<string>();
      const session = conversationUrl(p.observationUrl || "");
      if (session) sessions.add(session);
      web.set(q, sessions);
    }
    const missing = required.filter((q) => Math.max(0, web.get(q)?.size || 0,
      ...[...(api.get(q)?.values() ?? [])].map((group) => group.size)) < samples);
    return { id, name, answeredQuestions: required.length - missing.length, requiredQuestions: required.length,
      apiQuestions: api.size, webQuestions: web.size, full: required.length > 0 && missing.length === 0, missing };
  });
}
