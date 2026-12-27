import { questionForm } from "./questionForm";
import type { BrandProfile, ProbeResult } from "@/types/geo";
import { answerSources } from "./verification";
import { consumerEntry, consumerReceipt, officialConversation, unavailableReply, validObservationTime } from "./consumerEvidence";
import { effectiveProbe } from "./analyzeAnswer";

export const DEMO_BRAND_ID = "brand-demo-starcrest";

type Subject = Parameters<typeof effectiveProbe>[1];

function entryKey(p: ProbeResult) {
  return [p.brandId, p.observationChannel ?? "unknown", p.apiOrigin === "custom", p.connectionId || p.engineId.split("/")[0],
    p.engineId, p.model];
}

export function entrySignature(rows: ProbeResult[]) {
  return JSON.stringify(rows.map(p => JSON.stringify([...entryKey(p), p.sampleIndex, p.retrievalMode,
    p.searchEvidence, p.apiOrigin])).sort());
}

/** A review replaces a copy of the same answer. Conflicting evidence cannot establish a result. */
function reconcile(rows: ProbeResult[], key: (p: ProbeResult) => string) {
  const selected = new Map<string, ProbeResult | null>();
  const disputed = new Set<string>();
  const stamp = (p: ProbeResult) => p.humanReview ? Date.parse(p.humanReview.reviewedAt) || 0 : -Infinity;
  // Prefer the original observation and the shorter URL over a replay with tracking tags.
  function earlier(row: ProbeResult, old: ProbeResult) {
    const time = Date.parse(row.createdAt) - Date.parse(old.createdAt);
    if (time) return time < 0;
    const length = (row.observationUrl?.length ?? 0) - (old.observationUrl?.length ?? 0);
    return length ? length < 0 : row.id < old.id;
  }
  for (const row of rows) {
    const id = key(row);
    const old = selected.get(id);
    if (old === undefined) { selected.set(id, row); continue; }
    if (!old) continue;
    if (old.promptText?.trim() !== row.promptText?.trim() || old.answerText?.trim() !== row.answerText?.trim()) {
      selected.set(id, null);
    } else if (stamp(row) > stamp(old)) {
      selected.set(id, row);
      disputed.delete(id);
    } else if (stamp(row) === stamp(old)) {
      if (old.humanReview?.verdict !== row.humanReview?.verdict) disputed.add(id);
      else if (earlier(row, old)) selected.set(id, row);
    }
  }
  for (const id of disputed) selected.delete(id);
  return [...selected.values()].filter((p): p is ProbeResult => p !== null);
}

export function distinctSamples(rows: ProbeResult[]) {
  return reconcile(reconcile(rows, p => JSON.stringify([p.brandId, p.id])), p => {
    if (p.observationChannel === "api" && p.roundId && p.sampleIndex)
      return JSON.stringify([...entryKey(p), p.promptText.trim(), p.roundId, p.sampleIndex]);
    const receipt = consumerEntry(p) && consumerReceipt(p);
    return JSON.stringify([p.brandId, receipt ? "receipt" : "id", receipt || p.id]);
  });
}

export function liveCandidates(probes: ProbeResult[], brandId?: string, brand?: Subject) {
  const live: ProbeResult[] = [];
  for (const p of probes) {
    if (p.brandId !== brandId || p.providerMode !== "live" || !p.promptText?.trim() || !p.answerText?.trim() ||
        !validObservationTime(p.createdAt) || unavailableReply(p.answerText)) continue;
    if (p.observationChannel === "official_web" || p.observationChannel === "official_app") {
      const platform = consumerEntry(p);
      const receipt = consumerReceipt(p);
      if (!platform || !receipt) continue;
      live.push({ ...p, observationUrl: officialConversation(platform, p.observationUrl) || undefined });
    } else live.push(p);
  }
  return brand ? live.map(row => effectiveProbe(row, brand)) : live;
}

export function liveAnswers(probes: ProbeResult[], brandId?: string, brand?: Subject) {
  return distinctSamples(liveCandidates(probes, brandId, brand));
}

/** Keep preview answers in history without treating them as observations of a real brand. */
export function brandCandidates(probes: ProbeResult[], brandId?: string, brand?: Subject): ProbeResult[] {
  const measured = liveCandidates(probes, brandId, brand);
  if (brandId === DEMO_BRAND_ID && measured.length === 0) {
    const demo = probes.filter((probe) => probe.brandId === brandId && probe.providerMode === "demo");
    return brand ? demo.map(row => effectiveProbe(row, brand)) : demo;
  }
  return measured;
}

export function getBrandMeasurements(probes: ProbeResult[], brandId?: string, brand?: Subject) {
  return distinctSamples(brandCandidates(probes, brandId, brand));
}

export function searchLabel(probe: ProbeResult) {
  if (probe.searchEvidence === "confirmed") return "已确认检索";
  if (probe.searchEvidence === "not_observed") return "未观测到检索";
  if (probe.providerMode === "live") return "检索状态未核验";
  return "本地模拟";
}

/** Consumer conversations are independent observations. Only model runs replace a prior batch. */
export function latestModelBatches(results: ProbeResult[]) {
  const latest = new Map<string, { rounds: Set<string>; at: number }>();
  const key = (p: ProbeResult) => JSON.stringify([...entryKey(p), p.promptText.trim()]);
  for (const p of results) {
    if (consumerEntry(p) || !validObservationTime(p.createdAt)) continue;
    const prior = latest.get(key(p));
    const at = Date.parse(p.createdAt);
    const round = p.roundId || p.createdAt;
    if (!prior || at > prior.at) latest.set(key(p), { rounds: new Set([round]), at });
    // A date-only backup cannot establish the order of two distinct same-day rounds.
    else if (at === prior.at) prior.rounds.add(round);
  }
  return distinctSamples(results.filter((p) => consumerEntry(p) ||
    (validObservationTime(p.createdAt) && latest.get(key(p))?.rounds.has(p.roundId || p.createdAt))));
}

export function hasSamplingChannel(row: ProbeResult) {
  return row.observationChannel === "api" || row.observationChannel === "official_web" || row.observationChannel === "official_app";
}

export function summarizeProbeEvidence(brand: BrandProfile, results: ProbeResult[]) {
  const all = liveAnswers(results, brand.id, brand);
  const measured = all.filter(hasSamplingChannel);
  const rows = measured.map((p) => ({
    model: p.model,
    connection: p.apiOrigin === "custom" ? "自定义连接 · " + p.engineId : p.connectionId || p.engineId,
    channel: p.observationChannel,
    question: p.promptText,
    followUp:questionForm(p.promptText,p.questionKind).followUp,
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
    discovery: count(items.filter((i) => !i.branded && !i.product && !i.followUp)),
    followUps:count(items.filter(i=>!i.branded && !i.product && i.followUp)),
    product: count(items.filter((i) => i.product)),
    branded: count(items.filter((i) => i.branded)),
  });
  const questions = [...new Set(rows.map((i) => i.question))].map((question) => {
    const items = rows.filter((i) => i.question === question);
    return { question,followUp:items[0].followUp, branded: items[0].branded, product: items[0].product, ...count(items) };
  }).sort((a, b) => Number(a.branded) - Number(b.branded));
  const byEntry = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = JSON.stringify([row.channel, row.connection, row.model]);
    const items = byEntry.get(key) ?? [];
    items.push(row);
    byEntry.set(key, items);
  }
  const models = [...byEntry.values()].map((items) => {
    const { model, connection, channel } = items[0];
    return {
      model, connection, channel, ...stats(items),
      linkedAnswers: items.filter((i) => i.links.length || i.providerLinks.length).length,
      citedAnswers: items.filter((i) => i.providerLinks.length).length,
      confirmedSearches: items.filter((i) => i.search === "confirmed").length,
    };
  });
  const reviews = measured.filter((p) => p.humanReview).map((p) => ({
    model: p.model, question: p.promptText, verdict: p.humanReview!.verdict, note: p.humanReview!.note,
  }));
  return { ...stats(rows), questions, models, reviews, unknownChannels: all.length - measured.length };
}
