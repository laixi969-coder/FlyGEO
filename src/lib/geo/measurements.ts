import type { BrandProfile, ProbeResult } from "@/types/geo";
import { buildEntityMatcher } from "./diagnostics";

export const DEMO_BRAND_ID = "brand-demo-starcrest";

/** Keep preview answers in history without treating them as observations of a real brand. */
export function getBrandMeasurements(probes: ProbeResult[], brandId?: string): ProbeResult[] {
  const history = probes.filter((probe) => probe.brandId === brandId);
  const measured = history.filter((probe) => probe.providerMode === "live");
  if (brandId === DEMO_BRAND_ID && measured.length === 0) {
    return history.filter((probe) => probe.providerMode === "demo");
  }
  return measured;
}

export function searchLabel(probe: ProbeResult) {
  if (probe.searchEvidence === "confirmed") return "已确认检索";
  if (probe.searchEvidence === "not_observed") return "未观测到检索";
  if (probe.providerMode === "live") return "检索状态未核验";
  return "本地模拟";
}

/** Use the last run per model and question so a targeted retry can complete a shared baseline. */
export function latestModelBatches(results: ProbeResult[]) {
  const latest = new Map<string, { round: string; at: string }>();
  const key = (p: ProbeResult) => JSON.stringify([p.engineId, p.model, p.promptText]);
  for (const p of results) {
    const prior = latest.get(key(p));
    if (!prior || p.createdAt > prior.at) {
      latest.set(key(p), { round: p.roundId || p.createdAt, at: p.createdAt });
    }
  }
  return results.filter((p) => latest.get(key(p))?.round === (p.roundId || p.createdAt));
}

export function summarizeProbeEvidence(brand: BrandProfile, results: ProbeResult[]) {
  const matcher = buildEntityMatcher([brand.name, ...(brand.aliases || [])]);
  const measured = results.filter((p) => p.brandId === brand.id && p.providerMode === "live");
  const rows = measured.map((p) => ({
    model: p.model,
    question: p.promptText,
    branded: p.brandedPrompt ?? Boolean(matcher?.test(p.promptText)),
    product: Boolean(p.productPrompt),
    mentioned: p.mentioned,
    rank: p.rank,
    links: p.citations.length,
    providerLinks: p.providerCitations?.length ?? 0,
    search: p.searchEvidence,
  }));
  const count = (items: typeof rows) => ({
    total: items.length,
    hits: items.filter((i) => i.mentioned).length,
    ranked: items.filter((i) => i.rank !== null).length,
  });
  const stats = (items: typeof rows) => ({
    discovery: count(items.filter((i) => !i.branded && !i.product)),
    product: count(items.filter((i) => i.product)),
    branded: count(items.filter((i) => i.branded)),
  });
  const questions = [...new Set(rows.map((i) => i.question))].map((question) => {
    const items = rows.filter((i) => i.question === question);
    return { question, branded: items[0].branded, product: items[0].product, ...count(items) };
  }).sort((a, b) => Number(a.branded) - Number(b.branded));
  const models = [...new Set(rows.map((i) => i.model))].map((model) => {
    const items = rows.filter((i) => i.model === model);
    return {
      model, ...stats(items),
      linkedAnswers: items.filter((i) => i.links > 0).length,
      citedAnswers: items.filter((i) => i.providerLinks > 0).length,
      confirmedSearches: items.filter((i) => i.search === "confirmed").length,
    };
  });
  const reviews = measured.filter((p) => p.humanReview?.note?.trim()).map((p) => ({
    model: p.model, question: p.promptText, note: p.humanReview!.note,
  }));
  return { ...stats(rows), questions, models, reviews };
}
