import type { ProbeTarget } from "@/data/engines";
import type { BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "@/types/geo";
import { computeProtocolHash } from "./diagnostics";

// Only record the plan and unresolved slots. Successful originals stay in IndexedDB's samples store.
export type ProbeRun = {
  id: string;
  brandId: string;
  at: string;
  protocol: string;
  prompts: Pick<MonitorPrompt, "id" | "text">[];
  targets: Pick<ProbeTarget, "id" | "model" | "probeId" | "retrievalMode">[];
  repeats: number;
  failed: { slot: number; reason: string }[];
  attempts: { at: string; roundId: string; scheduled: number; failed: number; separate?: boolean }[];
};

/** Reject malformed plans before an imported slot can select a different paid call. */
export function validProbeRun(run: ProbeRun) {
  const text = (v: unknown) => typeof v === "string" && Boolean(v.trim());
  if (
    !run ||
    !text(run.id) ||
    !text(run.brandId) ||
    !text(run.protocol) ||
    !Number.isFinite(Date.parse(run.at)) ||
    ![1, 3, 5].includes(run.repeats) ||
    !Array.isArray(run.prompts) ||
    !Array.isArray(run.targets) ||
    !Array.isArray(run.failed) ||
    !Array.isArray(run.attempts) ||
    run.attempts[0]?.roundId !== run.id
  )
    return false;
  const total = run.prompts.length * run.targets.length * run.repeats;
  if (
    !total ||
    total > 2000 ||
    run.prompts.some((p) => !text(p?.id) || !text(p?.text)) ||
    run.targets.some(
      (t) =>
        !text(t?.id) ||
        !text(t.model) ||
        (t.probeId !== undefined && !text(t.probeId)) ||
        (t.retrievalMode !== undefined && !["web", "none"].includes(t.retrievalMode)),
    ) ||
    new Set(run.prompts.map((p) => p.id)).size !== run.prompts.length ||
    new Set(run.targets.map((t) => t.probeId || t.id)).size !== run.targets.length ||
    run.failed.some(
      (f) => !Number.isSafeInteger(f?.slot) || f.slot < 0 || f.slot >= total || !text(f.reason),
    ) ||
    new Set(run.failed.map((f) => f.slot)).size !== run.failed.length
  )
    return false;
  let missing = total;
  for (const a of run.attempts) {
    if (
      !a ||
      !text(a.roundId) ||
      !Number.isFinite(Date.parse(a.at)) ||
      !missing ||
      a.scheduled !== missing ||
      !Number.isSafeInteger(a.failed) ||
      a.failed < 0 ||
      a.failed > missing
    )
      return false;
    missing = a.failed;
  }
  return missing === run.failed.length;
}

export function replayPlan(
  run: ProbeRun,
  brand: BrandProfile,
  bank: MonitorPrompt[],
  engines: ProbeTarget[],
) {
  if (!validProbeRun(run)) throw Error("原采样记录不完整，请新开一轮。");
  const prompts = run.prompts.map(({ id, text }) =>
    bank.find((p) => p.brandId === brand.id && p.id === id && p.text === text),
  );
  const targets = run.targets.map((t) =>
    engines.find(
      (e) =>
        e.id === t.id &&
        e.probeId === t.probeId &&
        e.model === t.model &&
        e.retrievalMode === t.retrievalMode,
    ),
  );
  if (
    brand.id !== run.brandId ||
    !run.failed.length ||
    prompts.some((p) => !p?.enabled) ||
    targets.some((e) => !e)
  )
    throw Error("原题已停用或模型配置有变。请恢复原配置，或新开一轮。");
  const setup = {
    brand,
    prompts: prompts as MonitorPrompt[],
    engines: targets as ProbeTarget[],
    samplesPerPrompt: run.repeats,
  };
  if (computeProtocolHash(setup) !== run.protocol) throw Error("品牌、地区或采样条件已变化，请新开一轮。");
  return { ...setup, mode: "live" as const, onlySlots: run.failed.map((f) => f.slot) };
}

type ResponseData = {
  roundId: string;
  protocolHash: string;
  results: ProbeResult[];
  errors: { slot: number; message: string }[];
};
export function completeRun(
  brand: BrandProfile,
  prompts: MonitorPrompt[],
  targets: ProbeTarget[],
  repeats: number,
  data: ResponseData,
  prev?: ProbeRun,
  articles: GeoArticle[] = [],
) {
  const at = new Date().toISOString();
  const total = prompts.length * targets.length * repeats;
  const scheduled = prev?.failed.length ?? total;
  if (
    !data.roundId ||
    data.protocolHash !==
      computeProtocolHash({ brand, prompts, engines: targets, samplesPerPrompt: repeats }) ||
    (prev &&
      (prev.protocol !== data.protocolHash ||
        prev.brandId !== brand.id ||
        !prev.failed.length ||
        prev.attempts.some((a) => a.roundId === data.roundId) ||
        prev.prompts.some((p, i) => p.id !== prompts[i]?.id || p.text !== prompts[i]?.text) ||
        prev.targets.some(
          (t, i) =>
            t.id !== targets[i]?.id || t.model !== targets[i]?.model || t.probeId !== targets[i]?.probeId,
        ))) ||
    !Array.isArray(data.results) ||
    !Array.isArray(data.errors) ||
    scheduled !== data.errors.length + data.results.length
  )
    throw Error("采样计划与响应不一致，请核查本次回执。");
  const missing = new Set(prev?.failed.map((f) => f.slot) ?? Array.from({ length: total }, (_, i) => i));
  const failed = data.errors.map(({ slot, message }) => {
    if (!missing.delete(slot)) throw Error("失败记录无法对应原采样计划。");
    // Provider errors may contain credentials or payloads. Persist only the category.
    const reason = /超时|timeout/i.test(message)
      ? "请求超时"
      : /限额|限流|429/.test(message)
        ? "服务限额"
        : /未返回|空回答/.test(message)
          ? "未取得正文"
          : "模型调用失败";
    return { slot, reason };
  });
  const run: ProbeRun = {
    id: prev?.id ?? data.roundId,
    brandId: brand.id,
    at: prev?.at ?? at,
    protocol: data.protocolHash,
    prompts: prompts.map(({ id, text }) => ({ id, text })),
    targets: targets.map(({ id, model, probeId, retrievalMode }) => ({ id, model, probeId, retrievalMode })),
    repeats,
    failed,
    attempts: [...(prev?.attempts ?? []), { at, roundId: data.roundId, scheduled, failed: failed.length }],
  };
  if (!validProbeRun(run)) throw Error("采样记录不完整，请核对问句与模型配置。");
  const ids = new Set<string>();
  // Keep the original plan for retries, but never fill a pre-publication baseline with later observations.
  const results = data.results.map((p) => {
    const qi = prompts.findIndex((q) => q.id === p.promptId && q.text === p.promptText);
    const ti = targets.findIndex((t) => (t.probeId || t.id) === p.engineId);
    const n = p.sampleIndex ?? 0;
    if (
      qi < 0 ||
      ti < 0 ||
      !p.id ||
      ids.has(p.id) ||
      !Number.isSafeInteger(n) ||
      n < 1 ||
      n > repeats ||
      p.providerMode !== "live" ||
      p.observationChannel !== "api" ||
      !Number.isFinite(Date.parse(p.createdAt)) ||
      p.plannedSamples !== total ||
      p.plannedPerPrompt !== targets.length * repeats ||
      (p.probeConfig && (p.probeConfig.id !== targets[ti].id || p.probeConfig.model !== targets[ti].model)) ||
      !missing.delete((qi * targets.length + ti) * repeats + n - 1) ||
      p.protocolHash !== run.protocol ||
      p.roundId !== data.roundId ||
      p.brandId !== brand.id ||
      !p.answerText?.trim()
    )
      throw Error("回答无法对应本轮计划，不能合并。");
    ids.add(p.id);
    if (!prev) return p;
    const split = articles.some(
      (a) =>
        a.brandId === brand.id &&
        a.targetPrompt === p.promptText &&
        a.publishedUrl &&
        (a.baselineRoundId === run.id || Date.parse(a.linkRecordedAt || "") >= Date.parse(run.at)),
    );
    if (split) run.attempts[run.attempts.length - 1].separate = true;
    return { ...p, roundId: split ? data.roundId : run.id, retryRoundId: data.roundId };
  });
  return { run, results };
}
