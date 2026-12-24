import type { ArticleVerification, GeoArticle, GeoContentPlatform } from "@/types/geo";
import { journey, type diagnoseQuestions } from "./opportunities";
import { DEMO_BRAND_ID } from "./measurements";
import { confirmedCitation, pageKey } from "./verification";

export type StrategySignal = {
  version: 2;
  adverse: boolean;
  afterRound: string;
  brandId: string;
  page: string;
  channel: GeoContentPlatform;
  stage: string;
  at: number;
  cited: boolean;
  delta: number | null;
  rankDelta: number | null;
  value: number;
};
export type Policy = { enabled: boolean; since: number };

// A verified page citation is observable even without a baseline. Unpaired
// absence is not negative feedback. Never reward a rank change on its own as a citation.
export function signalFrom(
  article: Pick<
    GeoArticle,
    "brandId" | "platform" | "publishedUrl" | "providerMode" | "targetPrompt" | "linkRecordedAt"
  >,
  verification: ArticleVerification,
): StrategySignal | undefined {
  const e = verification.evidence,
    at = Date.parse(verification.verifiedAt);
  const page = pageKey(article.publishedUrl || "");
  if (
    article.brandId === DEMO_BRAND_ID ||
    article.providerMode !== "live" ||
    !page ||
    !Number.isFinite(at) ||
    !article.linkRecordedAt ||
    !(Date.parse(article.linkRecordedAt) <= at) ||
    e?.version !== 2 ||
    e.strategyVersion !== 2 ||
    (e.recordedAt && e.recordedAt !== article.linkRecordedAt) ||
    e.targetUrl !== article.publishedUrl ||
    e.failed !== 0 ||
    !e.afterRound ||
    !e.samples?.length ||
    e.kind === "preview"
  )
    return;
  const cited = confirmedCitation({ ...article, verification });
  const comparable =
    !e.reason &&
    !!e.beforeRound &&
    e.beforeRound !== e.afterRound &&
    e.beforeRate !== undefined &&
    [e.beforeRate, e.afterRate].every((n) => Number.isFinite(n) && n >= 0 && n <= 100);
  if (!cited && !comparable) return;
  const delta = comparable ? e.afterRate - e.beforeRate! : null;
  const rankDelta =
    comparable && verification.beforeRank !== null && verification.afterRank !== null
      ? verification.beforeRank - verification.afterRank
      : null;
  const movement = delta ? Math.sign(delta) : Math.sign(rankDelta ?? 0);
  // Outcomes are bounded. A citation combined with a loss yields only a weak signal.
  // A genuine same-page citation can coexist with a critical or erroneous answer.
  // Keep that citation visible, but do not reward it as a channel win.
  const adverse = e.samples.some(s => s.adverse);
  const value = adverse
    ? movement < 0 ? -0.65 : 0
    : cited ? (movement < 0 ? 0.25 : 1) : movement * 0.65;
  return {
    version: 2,
    adverse,
    afterRound: e.afterRound,
    brandId: article.brandId,
    page,
    channel: article.platform,
    stage: journey(article.targetPrompt),
    at,
    cited,
    delta,
    rankDelta,
    value,
  };
}

export function learnChannels(brandId: string, articles: GeoArticle[], stored: StrategySignal[], policy: Policy) {
  const unique = new Map<string, StrategySignal>();
  const add = (signal?: StrategySignal) => {
    if (signal?.version !== 2 || !policy.enabled || signal.brandId !== brandId || signal.at <= policy.since) return;
    const previous = unique.get(signal.page);
    if (!previous || previous.at < signal.at) unique.set(signal.page, signal);
  };
  const localRounds = new Set<string>();
  for (const article of articles) {
    if (article.brandId !== brandId) continue;
    for (const v of [...(article.verificationHistory ?? []), article.verification]) {
      if (!v) continue;
      if (v.evidence?.afterRound && v.evidence.samples.some(s => s.adverse)) localRounds.add(v.evidence.afterRound);
      add(signalFrom(article, v));
    }
  }
  for (const signal of stored) if (!localRounds.has(signal.afterRound)) add(signal);
  const groups = new Map<string, StrategySignal[]>();
  for (const row of unique.values()) {
    const key = JSON.stringify([row.stage, row.channel]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return [...groups.values()]
    .map((rows) => ({
      stage: rows[0].stage,
      channel: rows[0].channel,
      rows,
      // Two neutral prior observations shrink small cohorts towards zero.
      score: rows.reduce((s, r) => s + r.value, 0) / (rows.length + 2),
    }))
    .sort((a, b) => b.score - a.score || b.rows.length - a.rows.length);
}

export function applyLearning(
  diagnostics: ReturnType<typeof diagnoseQuestions>,
  model: ReturnType<typeof learnChannels>,
) {
  const ranked = diagnostics.map((d, index) => {
    const fixed = d.labels.some((l) => ["人工核验有误", "负面或明确不推荐", "数字待核"].includes(l));
    const possible = model.filter((m) => m.stage === d.stage && m.rows.length >= 2);
    const base = possible.find((m) => m.channel === d.action.recommendedChannel)?.score ?? 0;
    const best = possible[0];
    const chosen =
      !fixed &&
      d.issues.length &&
      best &&
      best.score >= 0.2 &&
      (best.channel === d.action.recommendedChannel || best.score - base >= 0.2)
        ? best
        : undefined;
    const action = chosen
      ? {
          ...d.action,
          recommendedChannel: chosen.channel,
          reason:
            d.action.reason +
            "同阶段 " +
            chosen.rows.length +
            " 个页面的历史复测支持优先尝试" +
            chosen.channel +
            "。",
        }
      : d.action;
    return { ...d, action, index, chosen, fixed, weight: fixed ? 0 : (chosen?.score ?? base) };
  });
  // Reorder only peers. Correction tasks keep their exact positions and channels.
  const peers = new Map<string, typeof ranked>();
  const bucket = (d: (typeof ranked)[number]) => JSON.stringify([d.action.priority, d.natural]);
  for (const d of ranked) {
    if (d.fixed || !d.issues.length) continue;
    const key = bucket(d);
    if (!peers.has(key)) peers.set(key, []);
    peers.get(key)!.push(d);
  }
  const output = [...ranked];
  for (const rows of peers.values()) {
    const sorted = [...rows].sort((a, b) => b.weight - a.weight || a.index - b.index);
    rows.forEach((d, i) => {
      output[d.index] = sorted[i];
    });
  }
  return output;
}
