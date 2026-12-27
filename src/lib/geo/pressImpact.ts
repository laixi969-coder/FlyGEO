import type { GeoArticle, MediaOrder, ProbeResult } from "@/types/geo";
import { orderMatchesArticle } from "./publication";
import { answerLinks, baselineFor, comparisonIssue, pageKey, roundsByTime } from "./verification";
import { DEMO_BRAND_ID, entrySignature } from "./measurements";

const day = 86400000;
const positive = (p: ProbeResult) =>
  p.mentioned &&
  p.sentiment !== "negative" &&
  (p.humanReview ? p.humanReview.verdict === "correct_recommend" : p.recommendation === "明确推荐");
const count = (rows: ProbeResult[]) => rows.filter(positive).length;
const exact = (p: ProbeResult, key: string) => answerLinks(p).get(key)?.provider === true;
export type Impact = {
  brandId: string;
  articleId: string;
  title: string;
  url: string;
  prompt: string;
  channel?: string;
  engine: string;
  rounds: { id: string; at: number; n: number; recommended: number; cited: number }[];
};

// Compare the same search-enabled API on the last two complete rounds. No inferred
// model URLs, supplier labels, topic similarity or host-wide credit.
export function pressImpacts(
  brandId: string,
  articles: GeoArticle[],
  probes: ProbeResult[],
  orders: MediaOrder[],
  now: number,
) {
  const out: Impact[] = [];
  if (!brandId || brandId === DEMO_BRAND_ID) return out;
  const rows = probes.filter(
    (p) => p.brandId === brandId && p.providerMode === "live" && p.observationChannel === "api",
  );
  for (const a of articles) {
    const key = pageKey(a.publishedUrl || "");
    if (
      a.brandId !== brandId ||
      !a.targetPrompt?.trim() ||
      !key ||
      !a.linkRecordedAt ||
      a.providerMode !== "live" ||
      a.status === "draft"
    )
      continue;
    const cutoff = Date.parse(a.linkRecordedAt);
    const matching = rows.filter((p) => p.promptText === a.targetPrompt);
    const before = baselineFor(a, matching);
    const [recent, prior] = roundsByTime(matching).filter((g) => g.latestAt > cutoff);
    if (
      !before ||
      !recent ||
      !prior ||
      recent.latestAt > now ||
      recent.latestAt < now - 30 * day ||
      prior.list.some((p) => !(Date.parse(p.createdAt) > cutoff)) ||
      recent.list.some((p) => !(Date.parse(p.createdAt) >= prior.latestAt + day))
    )
      continue;
    const groups = [before, prior, recent];
    const samples = groups.flatMap((g) => g.list);
    if (
      new Set(samples.map((p) => p.id)).size !== samples.length ||
      samples.some((p) => !p.id || p.searchEvidence !== "confirmed" || p.apiOrigin === "custom") ||
      before.list.some((p) => exact(p, key)) ||
      [recent, prior].some(
        (g) =>
          comparisonIssue(before.list, g.list, true) ||
          entrySignature(g.list) !== entrySignature(before.list) ||
          count(g.list) <= count(before.list) ||
          g.list.some(
            (p) =>
              p.sentiment === "negative" || p.recommendation === "明确不推荐" || (exact(p, key) && !positive(p)),
          ),
      )
    )
      continue;
    const latest = a.verification?.evidence;
    if (
      latest?.failed ||
      (latest?.revision !== undefined && latest.revision !== (a.revision ?? 1)) ||
      (latest && latest.targetUrl && pageKey(latest.targetUrl) !== key)
    )
      continue;
    const order = orders.find(
      (o) =>
        orderMatchesArticle(o, a) &&
        o.articleSnapshot?.targetPrompt === a.targetPrompt &&
        (o.status === "published" || o.status === "cited") &&
        pageKey(o.publishedUrl || "") === key,
    );
    for (const engine of new Set(before.list.map((p) => p.engineId))) {
      const rounds = groups.map((g) => {
        const batch = g.list.filter((p) => p.engineId === engine);
        return {
          id: g.roundId,
          at: g.latestAt,
          n: batch.length,
          recommended: count(batch),
          cited: batch.filter((p) => exact(p, key) && positive(p)).length,
        };
      });
      if (rounds[0].n < 3 || !rounds.slice(1).every((r) => r.cited > 0 && r.recommended > rounds[0].recommended))
        continue;
      out.push({
        brandId,
        articleId: a.id,
        title: a.title,
        prompt: a.targetPrompt,
        url: key,
        channel: order?.channelName,
        engine: before.list.find((p) => p.engineId === engine)!.engineName,
        rounds,
      });
    }
  }
  return out;
}

// A comparable page is evidence for that page. Only an identical case link or
// an actual, matched placement plus a matching host may identify the outlet.
export function outletImpact(impacts: Impact[], prompt: string | undefined, name: string, sample?: string) {
  const key = sample && pageKey(sample);
  if (!key || !prompt) return;
  return impacts.find(
    (x) =>
      x.prompt === prompt &&
      (key === x.url || (x.channel === name && new URL(key).hostname === new URL(x.url).hostname)),
  );
}
export function impactLabel(x: Impact) {
  const [b, p, r] = x.rounds;
  return (
    x.engine +
    " · 获荐 " +
    [b, p, r].map((m) => m.recommended + "/" + m.n).join(" → ") +
    " · 后两轮同页引用且获荐 " +
    (p.cited + r.cited) +
    "/" +
    (p.n + r.n)
  );
}

export function topicHosts(brandId: string, prompt: string | undefined, probes: ProbeResult[]) {
  const hosts = new Map<string, Set<string>>();
  if (!prompt || brandId === DEMO_BRAND_ID) return hosts;
  for (const p of probes) {
    if (
      p.brandId !== brandId ||
      p.promptText !== prompt ||
      p.searchEvidence !== "confirmed" ||
      p.providerMode !== "live" ||
      !p.answerText.trim()
    )
      continue;
    for (const [key, link] of answerLinks(p)) {
      if (!link.provider) continue;
      const host = new URL(key).hostname;
      if (!hosts.has(host)) hosts.set(host, new Set());
      hosts.get(host)!.add(p.engineName);
    }
  }
  return hosts;
}
