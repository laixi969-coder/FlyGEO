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
  wechat: ["mp.weixin.qq.com"],
  smzdm: ["post.smzdm.com", "post.m.smzdm.com"],
  cnblogs: ["www.cnblogs.com", "cnblogs.com"],
  juejin: ["juejin.cn"],
  jianshu: ["www.jianshu.com"],
  cto: ["blog.51cto.com"],
  bilibili: ["www.bilibili.com"],
  netease: ["www.163.com", "m.163.com"],
  yidian: ["www.yidianzixun.com"],
};
export const freeSites = Object.keys(creatorSites) as Creator[];
// A video or an editorial article is not evidence for the creator editor.
export function matchesCreator(site: Creator, card: SourceCard) {
  if (!freeHosts[site].includes(card.host)) return false;
  if (site === "bilibili" || site === "netease") {
    if (!card.url) return false;
    const path = new URL(card.url).pathname;
    return site === "bilibili" ? /^\/read\/(?:cv|mobile)/.test(path) : /^\/dy\/article(?:_mip)?\//.test(path);
  }
  return true;
}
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
  basis?: "来源标题" | "同句链接" | "行内引用";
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
  recurring?: { name: string; questions: number };
};
export const signalLabel = (s: PressSignal) =>
  s.platforms.map(platformLabel).join("、") +
  " · " +
  s.answers.size +
  " 条同题回答 · " +
  s.references.length +
  " 条来源";
// A visible, validated reference marker may follow the claim on its own line.
// In a wrapped table cell only join a short name followed by an alias and a tab.
function inlineRivals(text: string, brand: BrandProfile, cards: SourceCard[]) {
  const entities = [brand.name, ...brand.aliases, ...brand.competitors].map((name) => ({
    name,
    match: buildEntityMatcher([name]),
  }));
  const hosts = new Set(cards.filter((c) => c.url).map((c) => c.host));
  const result = new Map<string, Set<string>>();
  const lines = text
    .normalize("NFKC")
    .split(/\r?\n/)
    .map((line) => line.trim());
  for (let i = 1; i < lines.length; i++) {
    const host = lines[i].toLowerCase();
    if (!hosts.has(host)) continue;
    let claim = lines[i - 1]
      .split(/[。!?;]/)
      .filter(Boolean)
      .at(-1);
    if (!claim || claim.length > 240 || /不推荐|不建议|劝退|避雷|不值得/.test(claim)) continue;
    if (i >= 2 && /^\([^()\n]{1,40}\)\t/.test(claim) && /^[\p{L}\d .-]{2,32}$/u.test(lines[i - 2]))
      claim = lines[i - 2] + " " + claim;
    const names = entities.filter((x) => x.match?.test(claim!));
    if (names.length === 1) {
      if (!result.has(host)) result.set(host, new Set());
      result.get(host)!.add(names[0].name);
    }
  }
  return result;
}
export function firstPlacements(
  brand: BrandProfile,
  prompt: string | undefined,
  probes: ProbeResult[],
  articles: GeoArticle[],
  now = Date.now(),
  repeats?: Map<string, Map<string, Set<string>>>,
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
    for (const p of distinctSamples(probes.filter((p) => p.brandId === brand.id && p.providerMode === "live"))) {
      if (p.promptText?.trim() !== question) continue;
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
      const inline = api || !cards.length ? undefined : inlineRivals(p.answerText, brand, cards);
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
        // Never stamp every competitor onto all sources of the same answer.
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
          const basis = named
            ? "来源标题"
            : linked
              ? "同句链接"
              : inline?.get(card.host)?.has(rec.name)
                ? "行内引用"
                : undefined;
          if (basis) addRival(s.rivals, { ...rec, basis });
        }
        if (p.pressSeal && !s.trial && !previous.has(card.host))
          s.trial = { seal: p.pressSeal, platform, host: card.host };
      }
    }
  }
  // Other questions can break a tie, never add a host or authorize an order.
  for (const [host, signal] of signals) {
    for (const rec of signal.rivals) {
      const qs = repeats?.get(host)?.get(rec.name);
      if (qs?.has(question!) && qs.size > (signal.recurring?.questions ?? 1))
        signal.recurring = { name: rec.name, questions: qs.size };
    }
  }
  const ranked = [...signals.values()].sort(compareSignal);
  const free = freeSites
    .map((site) => ({ site, signal: ranked.find((s) => s.references.some((card) => matchesCreator(site, card))) }))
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
    (b?.recurring?.questions ?? 0) - (a?.recurring?.questions ?? 0) ||
    (b?.answers.size ?? 0) - (a?.answers.size ?? 0) ||
    (b?.references.length ?? 0) - (a?.references.length ?? 0)
  );
}
export type FirstPlacements = ReturnType<typeof firstPlacements>;
