import type { ArticleVerification, BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "@/types/geo";
import type { ProbeTarget } from "@/data/engines";
import { checkpoints, roundsByTime } from "./verification";
import type { Policy, StrategySignal } from "./strategy";

export type RetestTarget = Pick<ProbeTarget, "id" | "model" | "retrievalMode" | "probeId">;
export type RetestSnapshot = {
  brand: Pick<BrandProfile, "id" | "name" | "aliases" | "competitors" | "market"> & { region?: string };
  article: Pick<
    GeoArticle,
    "id" | "title" | "platform" | "publishedUrl" | "linkRecordedAt" | "targetPrompt" | "brandId" | "providerMode"
  >;
  tier?: MonitorPrompt["tier"];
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

export function scheduleInput(
  brand: BrandProfile,
  article: GeoArticle,
  targets: ProbeTarget[],
  samples: number,
  prompts: MonitorPrompt[],
  probes: ProbeResult[],
  now: number,
): RetestSnapshot {
  const history = probes.filter(
    (p) =>
      p.providerMode === "live" &&
      p.observationChannel === "api" &&
      p.brandId === brand.id &&
      p.promptText === article.targetPrompt &&
      p.answerText.trim(),
  );
  const prior = roundsByTime(history).find((r) => r.latestAt < Date.parse(article.linkRecordedAt || ""));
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
      title: article.title,
      platform: article.platform,
      publishedUrl: article.publishedUrl,
      linkRecordedAt: article.linkRecordedAt,
      targetPrompt: article.targetPrompt,
      brandId: brand.id,
      providerMode: article.providerMode,
    },
    tier: prompts.find((p) => p.brandId === brand.id && p.text === article.targetPrompt)?.tier,
    targets: targets.map(({ id, model, retrievalMode, probeId }) => ({ id, model, retrievalMode, probeId })),
    samples,
    days: checkpoints(article, now)
      .filter((c) => !c.done && !c.missed)
      .map((c) => c.day),
    baseline: (prior?.list ?? []).map(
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
        rank,
      }),
    ),
  };
}
