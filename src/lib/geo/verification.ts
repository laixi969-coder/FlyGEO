import type { ArticleVerification, CitationMatch, GeoArticle, ProbeResult } from "@/types/geo";
import { safeLink } from "./sourceLinks";

export const matchLabel: Record<CitationMatch, string> = {
  provider: "服务商同页引用",
  link: "仅匹配页面链接",
  domain: "仅同域线索",
  none: "未匹配发布页",
  preview: "预复测 · 未登记发布页",
};

// Keep page identity (including scheme, path, routing hashes and meaningful query arguments).
export function pageKey(raw: string) {
  const url = safeLink(raw);
  if (!url) return;
  if (!/^#(?:!|\/)/.test(url.hash)) url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

export function answerLinks(p: ProbeResult) {
  const links = new Map<string, { url: string; provider: boolean }>();
  const add = (url: string, provider: boolean) => {
    const key = pageKey(url);
    if (key && !links.has(key)) links.set(key, { url, provider });
  };
  if (p.providerMode === "live" && p.observationChannel === "api")
    for (const u of p.providerCitations ?? []) add(u, true);
  for (const u of p.citations ?? []) add(u, false);
  return links;
}

export function answerSources(p: ProbeResult) {
  const links: string[] = [], providerLinks: string[] = [];
  for (const {url, provider} of answerLinks(p).values()) (provider ? providerLinks : links).push(url);
  return { links, providerLinks };
}

function matchPage(target: string | undefined, row: ProbeResult): { kind: CitationMatch; url?: string } {
  if (!target) return { kind: "preview" };
  const links = answerLinks(row);
  const exact = links.get(target);
  if (exact) return { kind: exact.provider ? "provider" : "link", url: exact.url };
  const host = new URL(target).hostname;
  for (const [key, value] of links) if (new URL(key).hostname === host) return { kind: "domain", url: value.url };
  return { kind: "none" };
}

// Server schedules keep the comparison fields of nonempty answers, never their text.
export type BaselineSample = Pick<
  ProbeResult,
  | "brandId"
  | "promptText"
  | "providerMode"
  | "observationChannel"
  | "roundId"
  | "createdAt"
  | "engineId"
  | "model"
  | "promptProtocol"
  | "protocolHash"
  | "plannedSamples"
  | "plannedPerPrompt"
  | "retrievalMode"
  | "searchEvidence"
  | "sampleIndex"
  | "mentioned"
  | "rank"
> &
  ({ answerText: string } | { metadataOnly: true });
const hasAnswer = (p: BaselineSample) => ("metadataOnly" in p ? p.metadataOnly : !!p.answerText.trim());
const rate = (rows: BaselineSample[]) => Math.round((100 * rows.filter((p) => p.mentioned).length) / rows.length);
function best(rows: BaselineSample[]) {
  const ranks = rows.flatMap((p) => (p.mentioned && p.rank !== null ? [p.rank] : []));
  return ranks.length ? Math.min(...ranks) : null;
}

export function roundsByTime<T extends BaselineSample>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const p of rows) {
    if (!p.roundId) continue;
    if (!groups.has(p.roundId)) groups.set(p.roundId, []);
    groups.get(p.roundId)!.push(p);
  }
  return [...groups]
    .map(([roundId, list]) => ({
      roundId,
      list,
      samples: list.length,
      mentionRate: rate(list),
      latestAt: Math.max(...list.map((p) => Date.parse(p.createdAt))),
      protocolHash: list[0].protocolHash || "",
    }))
    .sort((a, b) => b.latestAt - a.latestAt);
}

export function comparisonIssue(before: BaselineSample[], after: ProbeResult[], singlePrompt = false) {
  if (!before.length || !after.length) return "缺少基线或复测样本";
  const hash = singlePrompt ? "promptProtocol" : "protocolHash";
  const count = singlePrompt ? "plannedPerPrompt" : "plannedSamples";
  const signature = (p: BaselineSample) =>
    JSON.stringify([
      p.brandId,
      p.promptText,
      p.engineId,
      p.model,
      p.retrievalMode,
      p.searchEvidence,
      p.sampleIndex,
    ]);
  for (const batch of [before, after]) {
    if (batch.some((p) => p.providerMode !== "live" || p.observationChannel !== "api"))
      return "含模拟、官网或未知渠道样本";
    if (batch.some((p) => !p[hash] || !p.roundId || p.roundId !== batch[0].roundId || p[hash] !== batch[0][hash]))
      return "条件指纹缺失或轮次不一致";
    if (batch.some((p) => !p[count])) return "旧轮次缺少计划样本数";
    if (
      batch.some((p) => p[count] !== batch.length || !p.sampleIndex || !hasAnswer(p)) ||
      new Set(batch.map(signature)).size !== batch.length
    )
      return "样本缺失或重复";
  }
  const fields = [
    ["品牌", "brandId"],
    ["问句", "promptText"],
    ["引擎", "engineId"],
    ["模型版本", "model"],
    ["检索设置", "retrievalMode"],
    ["检索状态", "searchEvidence"],
    ["抽样序号", "sampleIndex"],
  ] as const;
  const changes = fields
    .filter(
      ([, key]) =>
        JSON.stringify(before.map((p) => p[key]).sort()) !== JSON.stringify(after.map((p) => p[key]).sort()),
    )
    .map(([label]) => String(label));
  if (before.length !== after.length) changes.unshift("抽样数 " + before.length + " → " + after.length);
  if (changes.length) return changes.join("、") + " 已变，仅作本轮观察";
  if (before[0][hash] !== after[0][hash]) return "品牌、地域、问句或模型配置指纹已变，仅作本轮观察";
  if (JSON.stringify(before.map(signature).sort()) !== JSON.stringify(after.map(signature).sort()))
    return "实际模型、问句、检索状态或样本序号不一致";
  return "";
}

export function verifyArticle(
  article: Pick<GeoArticle, "brandId" | "publishedUrl" | "linkRecordedAt" | "targetPrompt">,
  history: BaselineSample[],
  results: ProbeResult[],
  failed = 0,
): ArticleVerification {
  const matches = (p: BaselineSample) =>
    p.brandId === article.brandId &&
    p.promptText === article.targetPrompt &&
    p.providerMode === "live" &&
    p.observationChannel === "api" &&
    hasAnswer(p);
  const rows = results.filter(matches);
  if (!rows.length) throw new Error("未取得对应问句的实测回答");
  const targetUrl = article.publishedUrl?.trim() || "";
  const target = pageKey(targetUrl);
  if (targetUrl && !target) throw new Error("请先修正发布链接");
  const cutoff = Date.parse(article.linkRecordedAt || "");
  const baseline = roundsByTime(history.filter(matches)).find((r) => r.latestAt < cutoff);
  const before = baseline?.list ?? [];
  const reason = !target
    ? "未登记发布页"
    : !Number.isFinite(cutoff)
      ? "缺少首次链接登记时间"
      : failed
        ? "本次实测有失败样本"
        : comparisonIssue(before, rows, true);
  const samples = rows.map((p) => ({
    probeId: p.id,
    model: p.model,
    engine: p.engineName,
    mentioned: p.mentioned,
    rank: p.rank,
    ...matchPage(target, p),
  }));
  const order: CitationMatch[] = ["provider", "link", "domain", "none", "preview"];
  const kind = order.find((k) => samples.some((s) => s.kind === k))!;
  const beforeRank = reason ? null : best(before);
  const afterRank = best(rows);
  const improved = beforeRank !== null && afterRank !== null && afterRank < beforeRank;
  return {
    verifiedAt: new Date().toISOString(),
    engineName: [...new Set(rows.map((p) => p.engineName))].join(" / "),
    beforeRank,
    afterRank,
    urlCited: kind === "provider",
    verdict: kind === "provider" ? "cited" : improved ? "rank_up" : "not_yet",
    note: reason || "与链接登记前最近一轮同题实测可比，变化不能单独归因于发稿。",
    evidence: {
      version: 2,
      targetUrl,
      kind,
      samples,
      reason,
      failed,
      beforeRound: baseline?.roundId,
      afterRound: rows[0].roundId,
      beforeRate: reason ? undefined : rate(before),
      afterRate: rate(rows),
    },
  };
}

export function confirmedCitation<T extends Pick<GeoArticle, "verification" | "publishedUrl">>(a: T) {
  const e = a.verification?.evidence;
  return Boolean(
    a.publishedUrl &&
    e?.version === 2 &&
    e.kind === "provider" &&
    e.targetUrl === a.publishedUrl &&
    e.samples.some(
      (s) => s.kind === "provider" && s.url && pageKey(s.url) && pageKey(s.url) === pageKey(a.publishedUrl!),
    ),
  );
}

export const RETEST_DAYS = [3, 7, 14, 30];

export function checkpoints(a: GeoArticle, now: number) {
  const start = Date.parse(a.linkRecordedAt || "");
  if (!Number.isFinite(start) || !a.publishedUrl) return [];
  const history = [...(a.verificationHistory ?? []), a.verification];
  const days = RETEST_DAYS;
  return days.map((day, index) => {
    const at = start + day * 86400000;
    const end = start + (days[index + 1] ?? Infinity) * 86400000;
    const done = history.some(
      (v) =>
        v?.evidence &&
        v.evidence.targetUrl === a.publishedUrl &&
        !v.evidence.failed &&
        Date.parse(v.verifiedAt) >= at &&
        Date.parse(v.verifiedAt) < end,
    );
    return { day, at, done, due: !done && at <= now && now < end, missed: !done && now >= end };
  });
}
