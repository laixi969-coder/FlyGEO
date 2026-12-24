import type { BrandProfile, ProbeResult } from "@/types/geo";
import { answerSources } from "./verification";
import { effectiveProbe } from "./analyzeAnswer";

export const DEMO_BRAND_ID = "brand-demo-starcrest";

type Subject = Parameters<typeof effectiveProbe>[1];

export function liveAnswers(probes: ProbeResult[], brandId?: string, brand?: Subject) {
  const seen = new Set<string>();
  const live = probes.filter(p => {
    if (p.brandId !== brandId || p.providerMode !== "live" || !p.answerText?.trim() || seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
  return brand ? live.map(row => effectiveProbe(row, brand)) : live;
}

/** Keep preview answers in history without treating them as observations of a real brand. */
export function getBrandMeasurements(probes: ProbeResult[], brandId?: string, brand?: Subject): ProbeResult[] {
  const measured = liveAnswers(probes, brandId, brand);
  if (brandId === DEMO_BRAND_ID && measured.length === 0) {
    const demo = probes.filter((probe) => probe.brandId === brandId && probe.providerMode === "demo");
    return brand ? demo.map(row => effectiveProbe(row, brand)) : demo;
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
  const key = (p: ProbeResult) => JSON.stringify([p.observationChannel ?? "unknown", p.engineId, p.model, p.promptText]);
  for (const p of results) {
    const prior = latest.get(key(p));
    if (!prior || p.createdAt > prior.at) {
      latest.set(key(p), { round: p.roundId || p.createdAt, at: p.createdAt });
    }
  }
  return results.filter((p) => latest.get(key(p))?.round === (p.roundId || p.createdAt));
}

export function summarizeProbeEvidence(brand: BrandProfile, results: ProbeResult[]) {
  const measured = liveAnswers(results, brand.id, brand);
  const rows = measured.map((p) => ({
    model: p.model,
    question: p.promptText,
    branded: Boolean(p.brandedPrompt),
    product: Boolean(p.productPrompt),
    mentioned: p.mentioned,
    rank: p.rank,
    recommended: p.recommendation === "明确推荐",
    ...answerSources(p),
    search: p.searchEvidence,
  }));
  const count = (items: typeof rows) => ({
    total: items.length,
    hits: items.filter((i) => i.mentioned).length,
    recommended: items.filter(i => i.recommended).length,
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
      linkedAnswers: items.filter((i) => i.links.length || i.providerLinks.length).length,
      citedAnswers: items.filter((i) => i.providerLinks.length).length,
      confirmedSearches: items.filter((i) => i.search === "confirmed").length,
    };
  });
  const reviews = measured.filter((p) => p.humanReview).map((p) => ({
    model: p.model, question: p.promptText, verdict: p.humanReview!.verdict, note: p.humanReview!.note,
  }));
  return { ...stats(rows), questions, models, reviews };
}
