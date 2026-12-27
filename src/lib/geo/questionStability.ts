import {questionForm} from "./questionForm";
import type { GeoArticle, ProbeResult } from "@/types/geo";
import type { ProbeRun } from "./probeRuns";
import { comparisonIssue } from "./verification";
import { unavailableReply, validObservationTime } from "./consumerEvidence";
import { distinctSamples, entrySignature } from "./measurements";

type Batch = {
  id: string; at: number; rows: ProbeResult[]; expected: number; failed: number; invalid?: string;
};
const pct = (hits: number, total: number) => total ? Math.round(100 * hits / total) : null;
const kind = (p: ProbeResult) => questionForm(p.promptText,p.questionKind).followUp ? "需上文" : p.brandedPrompt ? "品牌点名" : p.productPrompt ? "产品归属" : "自然发现";
function describe(batch: Batch) {
  const { rows, failed, expected } = batch;
  const n = rows.length;
  const missing = Math.max(0, expected - failed - n);
  const issue = failed || missing ? [failed && failed + " 个失败", missing && missing + " 个缺失"].filter(Boolean).join("，") :
    batch.invalid || !n || (expected && expected !== n) ? batch.invalid || "计划与样本不符" :
    rows.some(p => !p.humanReview && (!p.recommendation || p.recommendation === "待判断")) ? "推荐判定待核验" :
    rows.some(r => !r.model || !r.searchEvidence || !r.retrievalMode || kind(r) !== kind(rows[0])) ?
      "模型、检索记录或题型不完整" : comparisonIssue(rows, rows, true);
  const hits = rows.filter(p => p.humanReview ? p.humanReview.verdict !== "absent" : p.mentioned).length;
  const recommends = rows.filter(p => p.humanReview ? p.humanReview.verdict === "correct_recommend" : p.recommendation === "明确推荐").length;
  return { ...batch, missing, issue, hits, recommends, mention: pct(hits, n), rate: issue ? null : pct(recommends, n) };
}
type Round = ReturnType<typeof describe>;
function pairIssue(previous: Round, current: Round) {
  if (previous.issue || current.issue) return current.issue || "上轮不完整";
  if (previous.at >= current.at) return "轮次先后未确认";
  if (kind(previous.rows[0]) !== kind(current.rows[0])) return "题型已变化";
  const difference = comparisonIssue(previous.rows, current.rows, true);
  if (difference) return difference;
  return entrySignature(previous.rows) === entrySignature(current.rows) ? "" : "连接入口已变化";
}

/** Input rows already apply the user's latest manual review. Never jump over a failed or changed round. */
export function questionStability(brandId: string, samples: ProbeResult[], plans: ProbeRun[], articles: GeoArticle[]) {
  const groups = new Map<string, Map<string, Batch>>();
  function get(text: string, id: string, stamp: string) {
    const rounds = groups.get(text) ?? new Map<string, Batch>();
    groups.set(text, rounds);
    const at = Date.parse(stamp);
    const batch = rounds.get(id) ?? { id, at, rows: [], expected: 0, failed: 0 };
    batch.at = Math.max(batch.at, at);
    rounds.set(id, batch);
    return batch;
  }
  const runs = new Map(plans.filter(r => r.brandId === brandId && validObservationTime(r.at)).map(r => [r.id, r]));
  for (const run of runs.values()) {
    const size = run.repeats * run.targets.length;
    if (!size) continue;
    const batches = run.prompts.map(p => get(p.text, run.id, run.at));
    for (const b of batches) b.expected = size;
    for (const failure of run.failed) {
      const batch = batches[Math.floor(failure.slot / size)];
      if (batch) batch.failed++;
    }
  }
  const candidates: ProbeResult[] = [];
  for (const p of samples) {
    if (p.brandId !== brandId || p.providerMode !== "live" || p.observationChannel !== "api" || !p.roundId ||
        !validObservationTime(p.createdAt)) continue;
    // Preserve even an empty round as a break in the series when all its answers conflict or fail.
    const batch = get(p.promptText, p.roundId, p.createdAt);
    batch.expected ||= p.plannedPerPrompt ?? 0;
    if (!p.answerText?.trim() || unavailableReply(p.answerText)) continue;
    const run = runs.get(p.roundId);
    if (run) {
      const target = run.targets.find(t => (t.probeId || t.id) === p.engineId);
      if (!target || !run.prompts.some(q => q.id === p.promptId && q.text === p.promptText) ||
          run.protocol !== p.protocolHash || !p.sampleIndex || p.sampleIndex > run.repeats ||
          (p.probeConfig && (p.probeConfig.id !== target.id || p.probeConfig.model !== target.model))) {
        batch.invalid = "采样计划与实际入口或条件不符";
      }
    }
    candidates.push(p);
  }
  for (const p of distinctSamples(candidates)) get(p.promptText, p.roundId!, p.createdAt).rows.push(p);
  // Partial targeted retests have a verification receipt rather than a full monitoring plan.
  for (const article of articles) {
    if (article.brandId !== brandId) continue;
    for (const v of [...(article.verificationHistory ?? []), article.verification]) {
      const e = v?.evidence;
      if (!e?.failed || !e.afterRound) continue;
      const batch = groups.get(article.targetPrompt)?.get(e.afterRound);
      if (batch) batch.failed = Math.max(batch.failed, e.failed);
    }
  }
  const changed = new Set(articles.filter(a => a.brandId === brandId &&
    (a.publishedUrl || a.linkRecordedAt || a.revisions?.some(r => r.publishedUrl || r.linkRecordedAt) ||
      a.verification?.evidence?.targetUrl || a.verificationHistory?.some(v => v.evidence?.targetUrl))).map(a => a.targetPrompt));
  return [...groups].map(([question, batches]) => {
    const history = [...batches.values()].sort((a, b) => a.at - b.at).map(describe);
    const rounds = history.map((round, i) => {
      const previous = history[i - 1];
      const reason = previous ? pairIssue(previous, round) : round.issue;
      const delta = previous && !reason ? round.rate! - previous.rate! : null;
      return { ...round, reason, delta };
    });
    const last = rounds[rounds.length - 1];
    let start = rounds.length - 1;
    while (start && rounds[start].delta !== null) start--;
    const chain = last.issue ? [] : rounds.slice(start);
    const rates = chain.map(b => b.rate!);
    const trend = chain.length > 1 ? rates[rates.length - 1] - rates[0] : null;
    const range = chain.length > 1 ? [Math.min(...rates), Math.max(...rates)] : null;
    const subject = last.rows[0];
    return { question, rounds, last, chain, trend, range, changed: changed.has(question),
      kind: subject ? kind(subject) : "待核", samples: chain.reduce((n, r) => n + r.rows.length, 0),
      failures: rounds.reduce((n, r) => n + r.failed, 0), missing: rounds.reduce((n, r) => n + r.missing, 0),
      drifts: rounds.filter((r, i) => i && !r.issue && !rounds[i - 1].issue && r.reason).length };
  }).sort((a, b) => (a.trend ?? 0) - (b.trend ?? 0) || b.last.at - a.last.at);
}
export type Stability = ReturnType<typeof questionStability>[number];

/** Compare the exact same set of rounds, never two independently selected time windows. */
export function controlCandidates(target: Stability, groups: Stability[]) {
  if (target.chain.length < 2) return [];
  const required = target.chain.map(r => ({ id: r.id, protocol: r.rows[0].protocolHash, engines: entrySignature(r.rows) }));
  return groups.flatMap(group => {
    if (group.changed || group.question === target.question || target.kind !== group.kind) return [];
    const aligned = group.chain.slice(-required.length);
    if (aligned.length !== required.length || aligned.some((r, i) => r.id !== required[i].id ||
      !required[i].protocol || r.rows.some(p => p.protocolHash !== required[i].protocol) ||
      entrySignature(r.rows) !== required[i].engines)) return [];
    const trend = aligned[aligned.length - 1].rate! - aligned[0].rate!;
    return [{ question: group.question, trend, relative: target.trend! - trend }];
  });
}
