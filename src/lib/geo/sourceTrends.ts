import type { BrandProfile, DomesticPlatformId, MonitorPrompt, ProbeResult } from "@/types/geo";
import { creatorSites, pressSites, type Creator, type Listing } from "@/data/press";
import { consumerSession } from "./consumerEvidence";
import {
  channelFits,
  questionKey,
  isSourceSubject,
  firstPlacements,
  freeSites,
  hostOf,
  matchesCreator,
  platformLabel,
} from "./firstPlacement";
import { liveAnswers } from "./measurements";
import { csvCell } from "./exportText";

export type SourceSample = {
  question: string;
  keyword: string;
  scene: string;
  platform: DomesticPlatformId;
  channel: "official_web" | "official_app" | "api";
  sources: {
    host: string;
    publisher?: string;
    cards: number;
    creator?: Creator;
    rivals: { name: string; attitude: string; basis: string }[];
  }[];
};

// These are displayed publication names, never inferred URLs. A general
// publisher name (e.g. 知乎 or 网易) cannot prove a creator article path.
const namedCreators = new Map<string, Creator>([
  ["百家号", "baijiahao"],
  ["今日头条", "toutiao"],
  ["什么值得买", "smzdm"],
  ["CSDN博客", "csdn"],
  ["51CTO博客", "cto"],
  ["博客园", "cnblogs"],
  ["微信公众平台", "wechat"],
  ["搜狐号", "sohu"],
  ["网易号", "netease"],
  ["知乎专栏", "zhihu"],
]);
function publisherClues(probe: ProbeResult, plan: ReturnType<typeof firstPlacements>) {
  if (
    !probe.publisherTitles?.length ||
    probe.humanReview?.verdict === "incorrect_info" ||
    probe.sentiment === "negative" ||
    probe.recommendation === "明确不推荐"
  )
    return [];
  const groups = new Map<string, Set<string>>();
  for (const label of probe.publisherTitles) {
    const match = /^(.+)[-–—]\s*([\p{L}\d.·]{2,48})$/u.exec(label);
    if (!match) continue;
    const [, title, publisher] = match;
    if (!groups.has(publisher)) groups.set(publisher, new Set());
    groups.get(publisher)!.add(title.normalize("NFKC").trim());
  }
  return [...groups].map(([publisher, titles]) => ({
    host: "",
    publisher,
    creator: namedCreators.get(publisher),
    cards: titles.size,
    rivals: plan.rivals
      .filter((r) => {
        return [...titles].some((t) => isSourceSubject(t, r.name));
      })
      .map(({ name, attitude }) => ({
        name,
        attitude,
        basis: probe.consumerPlatform === "hunyuan" ? "引用来源标题" : "检索资料标题",
      })),
  }));
}

// A row is one valid answer. Only carry the counts and the evidence type into
// cross-question views. No order credentials, conversation IDs or original copy.
export function sourceSamples(
  brand: BrandProfile,
  prompts: MonitorPrompt[],
  probes: ProbeResult[],
  now = Date.now(),
) {
  const bank = new Map(prompts.filter((q) => q.brandId === brand.id).map((q) => [q.text.trim(), q]));
  const rows: SourceSample[] = [];
  const sessions = new Set<string>();
  for (const probe of liveAnswers(probes, brand.id)) {
    const question = probe.promptText.trim();
    const plan = firstPlacements(brand, question, [probe], [], now);
    const [platform] = plan.platforms;
    const channel = probe.observationChannel;
    if (!platform || !channel) continue;
    if (channel !== "api") {
      const key = JSON.stringify([platform, consumerSession(probe)]);
      if (sessions.has(key)) continue;
      sessions.add(key);
    }
    const q = bank.get(question);
    rows.push({
      question,
      keyword: q?.coreKeyword?.trim() || "",
      scene: [q?.longTailKeyword, q?.sceneKeywords, q?.intent].filter(Boolean).join(" · "),
      platform,
      channel,
      sources: [
        ...plan.ranked.map((s) => ({
          host: s.host,
          cards: s.references.length,
          creator: freeSites.find((site) => s.references.some((card) => matchesCreator(site, card))),
          rivals: s.rivals.map((r) => ({ name: r.name, attitude: r.attitude, basis: r.basis! })),
        })),
        ...publisherClues(probe, plan),
      ],
    });
  }
  return rows;
}

type Occurrence = { sample: SourceSample; source: SourceSample["sources"][number] };
export type SourceTrend = {
  host: string;
  publisher?: string;
  examples: Occurrence[];
  questions: Set<string>;
  platforms: Set<DomesticPlatformId>;
  rivals: Map<string, Set<string>>;
  creator?: Creator;
  prices: Listing[];
};
export function frequentRivals(row: SourceTrend) {
  return [...row.rivals].filter(([, questions]) => questions.size >= 2).sort((a, b) => b[1].size - a[1].size);
}

// Extra links, repeated runs or different products from the same company on
// one question cannot create recurrence. Rank each rival separately.
export function sourceTrends(samples: SourceSample[], catalog: Listing[], rival = "") {
  const hosts = new Map<string, SourceTrend>();
  for (const sample of samples)
    for (const source of sample.sources) {
      if (rival && !source.rivals.some((r) => r.name === rival)) continue;
      const { host, publisher } = source;
      const key = publisher ? "label:" + publisher : host;
      if (!hosts.has(key))
        hosts.set(key, {
          host,
          publisher,
          examples: [],
          questions: new Set(),
          platforms: new Set(),
          rivals: new Map(),
          prices: [],
        });
      const row = hosts.get(key)!;
      row.examples.push({ source, sample });
      row.questions.add(questionKey(sample.question));
      if (source.creator) row.creator = source.creator;
      row.platforms.add(sample.platform);
      for (const r of source.rivals) {
        if (rival && r.name !== rival) continue;
        if (!row.rivals.has(r.name)) row.rivals.set(r.name, new Set());
        row.rivals.get(r.name)!.add(questionKey(sample.question));
      }
    }
  for (const m of catalog) if (m.readable && m.sample) hosts.get(hostOf(m.sample))?.prices.push(m);
  const price = (m?: Listing) => (m?.price && m.price > 0 ? m.price : Infinity);
  for (const row of hosts.values()) row.prices.sort((a, b) => price(a) - price(b));
  const tier = (r: SourceTrend) => (r.creator ? 0 : r.prices.length ? 1 : 2);
  return [...hosts.values()].sort(
    (a, b) =>
      tier(a) - tier(b) ||
      (frequentRivals(b)[0]?.[1].size ?? 0) - (frequentRivals(a)[0]?.[1].size ?? 0) ||
      b.questions.size - a.questions.size ||
      b.platforms.size - a.platforms.size ||
      b.examples.length - a.examples.length ||
      price(a.prices[0]) - price(b.prices[0]) ||
      (a.publisher || a.host).localeCompare(b.publisher || b.host),
  );
}

// The site's other citations say nothing about this particular competitor.
export function rivalReach(row: SourceTrend, name: string) {
  const platforms = new Set<DomesticPlatformId>();
  const recommended = new Set<string>();
  for (const { sample, source } of row.examples) {
    for (const r of source.rivals) {
      if (r.name !== name) continue;
      platforms.add(sample.platform);
      if (["明确推荐", "条件推荐"].includes(r.attitude)) recommended.add(questionKey(sample.question));
    }
  }
  return { platforms, recommended };
}

type Opportunity = Pick<SourceSample, "platform" | "question"> & { names: Set<string>; labelOnly: boolean };
type Cells = Map<string, Opportunity>;
type Channel = { site: Creator; cells: Cells };
const combination = (s: SourceSample) => JSON.stringify([s.keyword, s.platform, questionKey(s.question)]);
export function publicationPlan(rows: SourceTrend[], rival = "", allSamples: SourceSample[] = []) {
  const groups = new Map<
    string,
    { free: Map<Creator, Channel>; paid: Map<string, { cells: Cells; offers: Listing[] }> }
  >();
  // Rival and recurrence filters can hide a free route. That must never
  // make a paid alternative look incremental.
  const existingFree = new Set(
    allSamples
      .filter((s) => s.sources.some((c) => c.creator && channelFits(c.creator, s.keyword + " " + s.question)))
      .map(combination),
  );
  for (const row of rows)
    for (const { sample, source } of row.examples) {
      if (!groups.has(sample.keyword)) groups.set(sample.keyword, { free: new Map(), paid: new Map() });
      const group = groups.get(sample.keyword)!;
      const key = combination(sample);
      const names = source.rivals.filter((r) => !rival || r.name === rival).map((r) => r.name);
      const site = source.creator;
      let cells: Cells;
      if (site) {
        if (!channelFits(site, sample.keyword + " " + sample.question)) continue;
        if (!group.free.has(site)) group.free.set(site, { site, cells: new Map() });
        cells = group.free.get(site)!.cells;
      } else {
        if (!names.length || !row.prices.length || existingFree.has(key)) continue;
        if (!group.paid.has(row.host)) group.paid.set(row.host, { cells: new Map(), offers: row.prices });
        cells = group.paid.get(row.host)!.cells;
      }
      if (!cells.has(key))
        cells.set(key, {
          platform: sample.platform,
          question: sample.question,
          names: new Set(),
          labelOnly: !!source.publisher,
        });
      if (!source.publisher) cells.get(key)!.labelOnly = false;
      for (const name of names) cells.get(key)!.names.add(name);
    }
  return [...groups].map(([keyword, g]) => {
    // A creator may have several hosts. Recompute the remaining evidence
    // after each choice so one answer never counts towards two increments.
    const covered = new Set<string>();
    const free = [];
    const pending = [...g.free.values()];
    while (pending.length) {
      const options = pending
        .map((c) => {
          const keys = [...c.cells.keys()].filter((k) => !covered.has(k));
          const linked = keys.map((k) => c.cells.get(k)!).filter((x) => x.names.size);
          return { channel: c, keys, linked: linked.length, direct: linked.filter((x) => !x.labelOnly).length };
        })
        .sort(
          (a, b) =>
            b.direct - a.direct ||
            b.linked - a.linked ||
            b.keys.length - a.keys.length ||
            a.channel.site.localeCompare(b.channel.site),
        );
      const { channel, keys, linked } = options[0];
      if (!keys.length) break;
      for (const key of keys) covered.add(key);
      pending.splice(pending.indexOf(channel), 1);
      free.push({ site: channel.site, added: keys.map((key) => channel.cells.get(key)!), linked });
    }
    const paid = [...g.paid]
      .map(([host, { cells, offers }]) => ({
        host,
        offer: offers[0],
        extra: [...cells].filter(([k]) => !covered.has(k)).map(([, s]) => s),
      }))
      .filter((x) => x.extra.length)
      .sort(
        (a, b) =>
          b.extra.length - a.extra.length ||
          (a.offer.price || Infinity) - (b.offer.price || Infinity) ||
          a.host.localeCompare(b.host),
      );
    return { keyword, free, paid };
  });
}

export function strategyCsv(plans: ReturnType<typeof publicationPlan>) {
  const rows = [["核心词", "建议", "渠道", "自有账号或公开参考价", "平台", "用户原题", "关联竞品", "入口"]];
  for (const { keyword, free, paid } of plans) {
    for (const [index, { site, added }] of free.entries())
      for (const x of added)
        rows.push([
          keyword,
          "免费顺序 " + (index + 1) + (x.labelOnly ? " · 仅署名" : " · 有主机名"),
          creatorSites[site].name,
          "¥0",
          platformLabel(x.platform),
          x.question,
          [...x.names].join("、"),
          creatorSites[site].url,
        ]);
    for (const { host, offer, extra } of paid)
      for (const x of extra)
        rows.push([
          keyword,
          "仅供核价",
          host,
          offerLabel(offer),
          platformLabel(x.platform),
          x.question,
          [...x.names].join("、"),
          offer.detail || pressSites[offer.site].catalog,
        ]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export const offerLabel = (m: Listing) =>
  pressSites[m.site].name + " · " + m.name + " · " + (m.price ? "参考 ¥" + m.price : "登录询价");
export function sourceCsv(rows: SourceTrend[]) {
  const records = [
    [
      "主机名",
      "仅有资料署名",
      "不同原题",
      "回答数",
      "平台数",
      "重复关联竞品、独立题数、关联平台、获荐题数",
      "平台",
      "采样入口",
      "核心词",
      "场景与长尾词",
      "原题",
      "本回答来源条数",
      "竞品及关联依据",
      "自有账号（无采购费）",
      "公开刊位及参考价",
      "核价入口",
    ],
  ];
  for (const r of rows)
    for (const { sample: s, source: c } of r.examples)
      records.push([
        r.host,
        r.publisher || "",
        String(r.questions.size),
        String(r.examples.length),
        String(r.platforms.size),
        frequentRivals(r)
          .map(([n, qs]) => {
            const { platforms, recommended } = rivalReach(r, n);
            return (
              n +
              " " +
              qs.size +
              "题 · " +
              [...platforms].map(platformLabel).join("/") +
              " · 回答推荐 " +
              recommended.size +
              "题"
            );
          })
          .join("、"),
        platformLabel(s.platform),
        s.channel,
        s.keyword,
        s.scene,
        s.question,
        String(c.cards),
        c.rivals.map((x) => [x.name, x.attitude, x.basis].join(" · ")).join("、"),
        c.creator
          ? channelFits(c.creator, s.keyword + " " + s.question)
            ? creatorSites[c.creator].name + " " + creatorSites[c.creator].url
            : "题材不符，仅观察"
          : "",
        r.prices.map(offerLabel).join(" / "),
        r.prices.map((m) => m.detail || pressSites[m.site].catalog).join(" / "),
      ]);
  return "\uFEFF" + records.map((cells) => cells.map(csvCell).join(",")).join("\r\n");
}
