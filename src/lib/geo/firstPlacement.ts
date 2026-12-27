import type { BrandProfile, DomesticPlatformId, GeoArticle, ProbeResult } from "@/types/geo";
import { creatorSites, type Creator } from "@/data/press";
import { DOMESTIC_PLATFORMS, platformOfAnswer } from "./domesticCoverage";
import { consumerReceipt, validConsumerAnswer } from "./consumerEvidence";
import { DEMO_BRAND_ID, distinctSamples } from "./measurements";
import { toolEvidence } from "./analyzeAnswer";
import { buildEntityMatcher } from "./diagnostics";
import { pressHost, sourceCards, sourcePage, type SourceCard } from "./pressReferences";
import { safeLink } from "./sourceLinks";

export const signalAge = 30 * 86400000;
export const freeHosts: Record<Creator, string[]> = {
  baijiahao: ["baijiahao.baidu.com"],
  toutiao: ["www.toutiao.com", "toutiao.com", "m.toutiao.com"],
  sohu: ["www.sohu.com", "m.sohu.com"],
  zhihu: ["www.zhihu.com", "zhuanlan.zhihu.com", "zhihu.com"],
  rednote: ["www.xiaohongshu.com", "xiaohongshu.com"],
  csdn: ["blog.csdn.net", "bbs.csdn.net"],
  douyin: ["www.douyin.com", "douyin.com"],
};
export const freeSites = Object.keys(creatorSites) as Creator[];
export const hostOf = (url?: string) => pressHost(safeLink(url)?.hostname) || "";
export const platformLabel = (id: DomesticPlatformId) => DOMESTIC_PLATFORMS.find((p) => p.id === id)?.name || id;
export function apiCards(r: ProbeResult) {
  if (r.observationChannel !== "api" || r.apiOrigin !== "preset" || r.searchEvidence !== "confirmed") return [];
  return sourceCards(
    (r.providerCitations || []).slice(0, 100).flatMap((link) => {
      const url = sourcePage(link);
      return url ? [{ host: new URL(url).hostname, url, title: "" }] : [];
    }),
  );
}
export type TrialEvidence = { seal: string; platform: DomesticPlatformId; host: string };
type Recommendation = {
  name: string;
  quote: string;
  reason?: string;
  attitude: ReturnType<typeof toolEvidence>[number]["attitude"];
  platform: DomesticPlatformId;
};
function addRival(list: Recommendation[], rec: Recommendation) {
  if (!list.some((r) => r.name === rec.name && r.platform === rec.platform && r.attitude === rec.attitude))
    list.push(rec);
}
export type PressSignal = {
  host: string;
  platforms: DomesticPlatformId[];
  answers: Set<string>;
  references: SourceCard[];
  rivals: Recommendation[];
  trial?: TrialEvidence;
};
export const signalLabel = (s: PressSignal) =>
  s.platforms.map(platformLabel).join("、") +
  " · " +
  s.answers.size +
  " 条同题回答 · " +
  s.references.length +
  " 条来源";
export function firstPlacements(
  brand: BrandProfile,
  prompt: string | undefined,
  probes: ProbeResult[],
  articles: GeoArticle[],
  now = Date.now(),
) {
  const question = prompt?.trim();
  const previous = new Set(
    articles
      .filter((a) => a.brandId === brand.id && a.targetPrompt?.trim() === question && a.publishedUrl)
      .map((a) => hostOf(a.publishedUrl)),
  );
  const platforms = new Set<DomesticPlatformId>(),
    signals = new Map<string, PressSignal>(),
    rivals: Recommendation[] = [],
    seen = new Set<string>();
  let samples = 0;
  const own = buildEntityMatcher([brand.name, ...brand.aliases]);
  if (question && brand.id !== DEMO_BRAND_ID) {
    for (const p of distinctSamples(
      probes.filter(
        (p) => p.brandId === brand.id && p.providerMode === "live" && p.promptText.trim() === question,
      ),
    )) {
      const platform = platformOfAnswer(p),
        age = now - Date.parse(p.createdAt);
      if (
        !platform ||
        !Number.isFinite(age) ||
        age < 0 ||
        age > signalAge ||
        !validConsumerAnswer(question, p.answerText)
      )
        continue;
      const api = p.observationChannel === "api";
      const key = api ? (p.apiOrigin === "preset" && p.id ? "api/" + p.id : "") : consumerReceipt(p);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      samples++;
      platforms.add(platform);
      if (
        p.humanReview?.verdict === "incorrect_info" ||
        p.sentiment === "negative" ||
        p.recommendation === "明确不推荐"
      )
        continue;
      const recommendations = toolEvidence(p.answerText, brand, false)
        .filter((e) => e.attitude !== "明确不推荐" && !own?.test(e.name))
        .map((e) => ({ ...e, platform }));
      for (const r of recommendations) addRival(rivals, r);
      const cards = api ? apiCards(p) : sourceCards(p.references);
      for (const card of cards) {
        if (!signals.has(card.host))
          signals.set(card.host, {
            host: card.host,
            platforms: [],
            answers: new Set(),
            references: [],
            rivals: [],
          });
        const s = signals.get(card.host)!;
        if (!s.platforms.includes(platform)) s.platforms.push(platform);
        s.answers.add(key);
        if (!s.references.some((c) => (c.url || c.title) === (card.url || card.title))) s.references.push(card);
        // Only attribute a competitor when the card itself names them, or the
        // provider URL is adjacent to the recommendation in the actual answer.
        for (const rec of recommendations) {
          const named = buildEntityMatcher([rec.name])?.test(card.title.normalize("NFKC"));
          const linked =
            card.url &&
            p.answerText
              .split(/[\n。！？]/)
              .some(
                (line) =>
                  line.includes(card.url!) &&
                  !/[?#]/.test(card.url!) &&
                  /(?:\s|^|[（(])(https?:\/\/[^\s）)]+)(?:[）)]|$|\s)/.exec(line)?.[1] === card.url &&
                  buildEntityMatcher([rec.name])?.test(line.normalize("NFKC")) &&
                  line.length <= 350 &&
                  recommendations.filter((other) => line.includes(other.name)).length === 1,
              );
          if (named || linked) addRival(s.rivals, rec);
        }
        if (p.pressSeal && !s.trial && !previous.has(card.host))
          s.trial = { seal: p.pressSeal, platform, host: card.host };
      }
    }
  }
  const ranked = [...signals.values()].sort(compareSignal);
  const free = freeSites
    .map((site) => ({ site, signal: ranked.find((s) => freeHosts[site].includes(s.host)) }))
    .sort((a, b) => compareSignal(a.signal, b.signal));
  return { ranked, signals, free, samples, platforms, rivals, previous };
}
function strongestLink(signal?: PressSignal) {
  if (signal?.rivals.some((r) => r.attitude === "明确推荐")) return 3;
  if (signal?.rivals.some((r) => r.attitude === "条件推荐")) return 2;
  if (signal?.rivals.some((r) => r.attitude === "仅提及")) return 1;
  return 0;
}
export function compareSignal(a?: PressSignal, b?: PressSignal) {
  return (
    Number(!!b) - Number(!!a) ||
    (b?.platforms.length ?? 0) - (a?.platforms.length ?? 0) ||
    strongestLink(b) - strongestLink(a) ||
    (b?.answers.size ?? 0) - (a?.answers.size ?? 0) ||
    (b?.references.length ?? 0) - (a?.references.length ?? 0)
  );
}
export type FirstPlacements = ReturnType<typeof firstPlacements>;
