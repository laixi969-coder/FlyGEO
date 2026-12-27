import { validFact } from "./editorialFacts";
import { validStation } from "./samplingPlan";
import type { GeoState } from "@/store/useGeoStore";
import type { BrandProfile } from "@/types/geo";
import { DEMO_BRAND_ID } from "./measurements";
import { validProbeRun } from "./probeRuns";
import { safeLink } from "./sourceLinks";

const collections = [
  "prompts",
  "probes",
  "probeRuns",
  "questionSources",
  "keywordAssets",
  "keywordImportBatches",
  "articles",
  "actionItems",
  "reputations",
  "marketingReports",
  "mediaOrders",
] as const;
type Rows = Pick<GeoState, (typeof collections)[number]>;
export type BrandSnapshot = Rows & {
  brand: BrandProfile;
  audit?: GeoState["siteAudits"][string];
  pool?: GeoState["keywordPools"][string];
  comments: GeoState["reputationCommentRounds"];
};

// No account settings, keys, notification endpoints, visitor reports or gateway configuration.
function portable(value: unknown): unknown {
  const privateKeys =
    /^(?:.*(?:apiKey|apiSecret|token|password|webhook)|authorization|extraHeadersJson|cookie|quickCheck|engines|integrations|distributionGateways|__proto__|constructor|prototype)$/i;
  return JSON.parse(JSON.stringify(value, (key, v) => (privateKeys.test(key) ? undefined : v)));
}

export function captureBrand(state: GeoState, id: string): BrandSnapshot {
  const brand = state.brands.find((b) => b.id === id);
  if (!brand || id === DEMO_BRAND_ID) throw Error("请先选择企业品牌。");
  const selected = Object.fromEntries(
    collections.map((k) => [k, state[k].filter((row) => row.brandId === id)]),
  ) as Rows;
  const comments = Object.fromEntries(
    selected.reputations.flatMap((r) =>
      state.reputationCommentRounds[r.id] ? [[r.id, state.reputationCommentRounds[r.id]]] : [],
    ),
  );
  return parseBrandSnapshot(
    { ...selected, brand, comments, audit: state.siteAudits[id], pool: state.keywordPools[id] },
    id,
  );
}

export function validId(s: unknown): s is string {
  return typeof s === "string" && /^[\w.:-]{1,200}$/.test(s) && !Object.hasOwn(Object.prototype, s);
}

export function parseBrandSnapshot(raw: unknown, id: string): BrandSnapshot {
  const invalid = (): never => {
    throw Error("品牌同步资料格式不完整、存在冲突或归属不一致。");
  };
  if (!validId(id) || id === DEMO_BRAND_ID || !raw || typeof raw !== "object") invalid();
  const s = portable(raw) as BrandSnapshot;
  const text = (v: unknown) => typeof v === "string";
  const strings = (v: unknown) => Array.isArray(v) && v.every(text);
  const date = (v: string) => text(v) && Number.isFinite(Date.parse(v));
  const b = s?.brand;
  if (
    !b ||
    b.id !== id ||
    !text(b.name) ||
    !b.name.trim() ||
    b.name.length > 300 ||
    !date(b.createdAt) ||
    ![b.aliases, b.competitors, b.categories].every(strings) ||
    !Array.isArray(b.sources) ||
    ![b.region, b.website, b.summary].every(text) ||
    !["domestic", "global"].includes(b.market)
  )
    invalid();
  if (
    b.archive &&
    ![b.archive.products, b.archive.faqs, b.archive.cases, b.archive.credentials].every(
      (a) => Array.isArray(a) && a.every(Boolean),
    )
  )
    invalid();
  if (b.archive?.editorial !== undefined && (!Array.isArray(b.archive.editorial) || !b.archive.editorial.every(validFact))) invalid();
  if (b.factCard && (!Array.isArray(b.factCard.keyNumbers) || !strings(b.factCard.forbiddenWords))) invalid();
  for (const k of collections) {
    const seen = new Set<string>();
    if (!Array.isArray(s[k])) invalid();
    for (const row of s[k]) {
      if (!row || row.brandId !== id || !validId(row.id) || seen.has(row.id)) invalid();
      seen.add(row.id);
    }
  }
  const validChecks = (checks: unknown) =>
    checks === undefined || (Array.isArray(checks) && checks.every((c) => c && typeof c === "object"));
  if (
    s.prompts.some((p) => !text(p.text) || !p.text.trim() || typeof p.enabled !== "boolean") ||
    s.probes.some(
      (p) =>
        ![p.answerText, p.promptText, p.model, p.engineId].every(text) ||
        !date(p.createdAt) ||
        !strings(p.competitorsMentioned) ||
        !strings(p.citations) ||
        (p.observationContext?.station !== undefined && !validStation(p.observationContext.station,p.observationContext.region)) ||
        (p.providerCitations && !strings(p.providerCitations)) ||
        (p.observationUrl && !safeLink(p.observationUrl)) ||
        (p.humanReview &&
          ![
            "not_recommended",
            "incorrect_info",
            "correct_recommend",
            "mentioned_not_recommended",
            "absent",
          ].includes(p.humanReview.verdict)),
    ) ||
    s.probes.some(
      (p) =>
        p.probeConfig &&
        (!text(p.probeConfig.id) ||
          !text(p.probeConfig.model) ||
          (p.probeConfig.probeId !== undefined && !text(p.probeConfig.probeId)) ||
          (p.probeConfig.retrievalMode !== undefined &&
            !["none", "web"].includes(p.probeConfig.retrievalMode))),
    ) ||
    s.actionItems.some((a) => !text(a.promptText) || !strings(a.weakEngines)) ||
    s.articles.some(
      (a) =>
        ![a.title, a.content, a.targetPrompt].every(text) ||
        !strings(a.complianceIssues) ||
        !validChecks(a.editorialChecks) ||
        (a.revisions &&
          (!Array.isArray(a.revisions) ||
            a.revisions.some(
              (r) =>
                !r ||
                !text(r.title) ||
                !text(r.content) ||
                !Number.isSafeInteger(r.revision) ||
                !validChecks(r.editorialChecks) ||
                (r.publishedUrl && !safeLink(r.publishedUrl)),
            ))) ||
        (a.publishedUrl && !safeLink(a.publishedUrl)) ||
        (a.verificationHistory && !Array.isArray(a.verificationHistory)) ||
        [...(a.verificationHistory ?? []), a.verification].some(
          (v) =>
            v?.evidence &&
            (!Array.isArray(v.evidence.samples) || v.evidence.samples.some((r) => !r?.probeId)),
        ),
    ) ||
    s.probeRuns.some((r) => !validProbeRun(r)) ||
    s.mediaOrders.some(
      (o) =>
        !text(o.articleTitle) ||
        !Number.isFinite(o.priceYuan) ||
        (o.articleSnapshot &&
          (!validChecks(o.articleSnapshot.editorialChecks) || !text(o.articleSnapshot.content))),
    ) ||
    s.questionSources.some((q) => ![q.text, q.core, q.reference].every(text)) ||
    (s.audit && (s.audit.brandId !== id || !Array.isArray(s.audit.checks))) ||
    (s.pool && ![s.pool.neutral, s.pool.negative, s.pool.event].every(strings))
  )
    invalid();
  for (const p of s.probes)
    if (p.probeConfig) {
      const { id, model, probeId, retrievalMode } = p.probeConfig;
      p.probeConfig = { id, model, probeId, retrievalMode };
    }
  const posts = new Set(s.reputations.map((r) => r.id));
  if (
    !s.comments ||
    Array.isArray(s.comments) ||
    Object.entries(s.comments).some(([key, v]) => !posts.has(key) || !Array.isArray(v?.comments))
  )
    invalid();
  return {
    brand: b,
    comments: s.comments,
    pool: s.pool,
    audit: s.audit,
    ...(Object.fromEntries(collections.map((k) => [k, s[k]])) as Rows),
  };
}

// One atomic store update. A pull never replaces another brand, a local credential or a same-question visitor snapshot.
export function restoreBrand(state: GeoState, s: BrandSnapshot, revision: number): Partial<GeoState> {
  const id = s.brand.id;
  const previous = state.brands.find((b) => b.id === id);
  const rows = Object.fromEntries(
    collections.map((k) => {
      const others = state[k].filter((r) => r.brandId !== id);
      const ids = new Set(others.map((r) => r.id));
      if (s[k].some((r) => ids.has(r.id))) throw Error("发现与其他品牌重复的记录编号，已取消恢复。");
      return [k, [...s[k], ...others]];
    }),
  ) as Rows;
  const local = new Map(state.prompts.filter((p) => p.brandId === id && p.quickCheck).map((p) => [p.id, p]));
  rows.prompts = rows.prompts.map((p) =>
    local.get(p.id)?.text === p.text ? { ...p, quickCheck: local.get(p.id)?.quickCheck } : p,
  );
  const siteAudits = { ...state.siteAudits },
    keywordPools = { ...state.keywordPools };
  if (s.audit) siteAudits[id] = s.audit;
  else delete siteAudits[id];
  if (s.pool) keywordPools[id] = s.pool;
  else delete keywordPools[id];
  const comments = { ...state.reputationCommentRounds };
  for (const r of state.reputations) if (r.brandId === id) delete comments[r.id];
  return {
    ...rows,
    activeBrandId: id,
    siteAudits,
    keywordPools,
    brands: [
      { ...s.brand, alertWebhook: previous?.alertWebhook },
      ...state.brands.filter((b) => b.id !== id),
    ],
    reputationCommentRounds: { ...comments, ...s.comments },
    cloudRevisions: { ...state.cloudRevisions, [id]: revision },
  };
}
