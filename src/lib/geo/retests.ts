import {questionForm} from "./questionForm";
import type { ArticleVerification, BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "@/types/geo";
import type { ProbeTarget } from "@/data/engines";
import { baselineFor, checkpoints } from "./verification";
import { classifyQuestion, computeProtocolHash } from "./diagnostics";
import { effectiveProbe } from "./analyzeAnswer";
import type { Policy, StrategySignal } from "./strategy";

export type RetestTarget = Pick<ProbeTarget, "id" | "model" | "retrievalMode" | "probeId" | "probeWebSearch">;
export type RetestSnapshot = {
  brand: Pick<BrandProfile, "id" | "name" | "aliases" | "competitors" | "market"> & { region?: string };
  article: Pick<
    GeoArticle,
    "baselineRoundId" | "revision" | "id" | "title" | "platform" | "publishedUrl" | "linkRecordedAt" | "targetPrompt" | "brandId" | "providerMode"
  >;
  tier?: MonitorPrompt["tier"];
  questionKind?: MonitorPrompt["questionKind"];
  allowObservation?: boolean;
  targets: RetestTarget[];
  samples: number;
  days: number[];
  baseline: Pick<
    ProbeResult,
    | "roundId"
    | "createdAt"
    | "engineId"
    | "model"
    | "promptProtocol"
    | "plannedPerPrompt"
    | "retrievalMode"
    | "searchEvidence"
    | "sampleIndex"
    | "mentioned"
    | "recommendation"
    | "rank"
  >[];
};
export type RetestRun = {
  day: number;
  due: number;
  state: "pending" | "running" | "success" | "partial" | "failed" | "missed" | "unknown" | "cancelled";
  message: string;
  reserved: number;
  finished: number | null;
  roundId: string | null;
};
export type RetestPlan = {
  id: string;
  brand: string;
  article: string;
  state: "active" | "paused" | "cancelled" | "finished";
  message: string;
  name: string;
  title: string;
  url: string;
  recordedAt: string;
  targets: RetestTarget[];
  samples: number;
  runs: RetestRun[];
};
export type RetestResult = {
  plan: string;
  day: number;
  article: string;
  brand: string;
  recordedAt: string;
  results: ProbeResult[];
  verification: ArticleVerification;
};
export type RetestData = {
  plans: RetestPlan[];
  signals: StrategySignal[];
  policy: Policy;
  enabled: boolean;
  dailyLimit: number;
  consumed: number;
};

export function preflight(
  brand: RetestSnapshot["brand"],
  question: string,
  baseline: RetestSnapshot["baseline"],
  targets: RetestTarget[],
  samples: number,
) {
  if (!targets.length) return "没有可用的复测模型";
  if (!baseline.length) return "登记前没有可用的同题基线";
  const count = baseline.length;
  if (baseline.some(p => p.plannedPerPrompt !== count || !p.sampleIndex ||
    p.roundId !== baseline[0].roundId || !p.promptProtocol || p.promptProtocol !== baseline[0].promptProtocol))
    return "基线不完整或缺少配置记录";
  const expected = targets.flatMap(t => Array.from({length: samples}, (_, i) =>
    JSON.stringify([t.probeId || t.id, i + 1])));
  if (expected.length !== count) return "抽样数 " + count + " → " + expected.length;
  const observed = baseline.map(p => JSON.stringify([p.engineId, p.sampleIndex]));
  if (JSON.stringify(expected.sort()) !== JSON.stringify(observed.sort())) return "引擎或抽样序号与基线不同";
  const hash = computeProtocolHash({brand: {...brand, region: brand.region ?? ""}, prompts: [{text: question}], engines: targets, samplesPerPrompt: samples});
  return hash === baseline[0].promptProtocol ? "" : "品牌、地域、模型或检索配置与基线不同";
}

// Recover the request model and search setting, not the provider's returned model or observed search state.
// Connection URLs and credentials always come from the locally enabled connections.
export function retestSetup(
  brand: BrandProfile, article: GeoArticle, probes: ProbeResult[], configured: ProbeTarget[],
  override?: {targets: ProbeTarget[]; samples: number},
) {
  const prior = baselineFor(article, probes);
  const baseline = prior?.list ?? [];
  const byTarget = new Map(baseline.map(p => [p.engineId, p]));
  const restored: ProbeTarget[] = [];
  const missing: string[] = [];
  for (const [key, row] of byTarget) {
    const config = row.probeConfig;
    const connection = configured.find(t => (t.probeId || t.id) === key) ??
      (config && configured.find(t => t.id === config.id));
    if (!connection || (config?.probeWebSearch && (!connection.probeWebSearch || !connection.apiKey?.trim() || connection.retrievalMode !== "web")) ||
        (config && (config.id !== connection.id ||
        (config.model !== connection.model && !connection.availableModels?.includes(config.model))))) {
      missing.push(config?.model ?? row.model);
      continue;
    }
    restored.push({
      ...connection, ...(config && { model: config.model, probeId: config.probeId, retrievalMode: config.retrievalMode }),
      probeWebSearch: config?.probeWebSearch === true ? true : undefined,
    });
  }
  const original = Math.max(1, ...baseline.map(p => p.sampleIndex ?? 1));
  const samples = override?.samples ?? ([1, 3, 5].includes(original) ? original : 1);
  const targets = override?.targets ?? (byTarget.size ? restored : configured.slice(0, 3));
  const issue = !override && missing.length ? "请先启用基线模型 " + missing.join("、") :
    preflight(brand, article.targetPrompt, baseline, targets, samples);
  return {targets, samples, issue, roundId: prior?.roundId};
}

export function scheduleInput(
  brand: BrandProfile,
  article: GeoArticle,
  targets: ProbeTarget[],
  samples: number,
  prompts: MonitorPrompt[],
  probes: ProbeResult[],
  now: number,
): RetestSnapshot {
  const prior = baselineFor(article, probes);
  const prompt = prompts.find(p => p.brandId === brand.id && p.text === article.targetPrompt);
  const kind = classifyQuestion(brand, prompt ?? {text: article.targetPrompt});
  return {
    brand: {
      id: brand.id,
      name: brand.name,
      market: brand.market,
      region: brand.region?.trim() || undefined,
      aliases: brand.aliases,
      competitors: brand.competitors,
    },
    article: {
      id: article.id,
      revision: article.revision ?? 1,
      baselineRoundId: article.baselineRoundId,
      title: article.title,
      platform: article.platform,
      publishedUrl: article.publishedUrl,
      linkRecordedAt: article.linkRecordedAt,
      targetPrompt: article.targetPrompt,
      brandId: brand.id,
      providerMode: article.providerMode,
    },
    tier: prompt?.tier,
    questionKind: questionForm(article.targetPrompt,kind.questionKind).followUp ? "follow_up" : kind.brandedPrompt ? "brand" : kind.productPrompt ? "product" : "natural",
    targets: targets.map(({ id, model, retrievalMode, probeId, probeWebSearch }) => ({
      id, model, retrievalMode, probeId, ...(probeWebSearch && { probeWebSearch }),
    })),
    samples,
    days: checkpoints(article, now)
      .filter((c) => !c.done && !c.missed)
      .map((c) => c.day),
    baseline: (prior?.list ?? []).map(p => effectiveProbe(p, brand)).map(
      ({
        roundId,
        createdAt,
        engineId,
        model,
        promptProtocol,
        plannedPerPrompt,
        retrievalMode,
        searchEvidence,
        sampleIndex,
        mentioned,
        recommendation,
        rank,
      }) => ({
        roundId,
        createdAt,
        engineId,
        model,
        promptProtocol,
        plannedPerPrompt,
        retrievalMode,
        searchEvidence,
        sampleIndex,
        mentioned,
        recommendation,
        rank,
      }),
    ),
  };
}
