import type { BrandProfile, DomesticPlatformId, MonitorPrompt, ProbeResult } from "@/types/geo";
import { creatorSites, pressSites, type Creator, type Listing } from "@/data/press";
import { consumerSession } from "./consumerEvidence";
import { firstPlacements, freeSites, hostOf, matchesCreator, platformLabel } from "./firstPlacement";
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
    cards: number;
    creator?: Creator;
    rivals: { name: string; attitude: string; basis: string }[];
  }[];
};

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
      sources: plan.ranked.map((s) => ({
        host: s.host,
        cards: s.references.length,
        creator: freeSites.find((site) => s.references.some((card) => matchesCreator(site, card))),
        rivals: s.rivals.map((r) => ({ name: r.name, attitude: r.attitude, basis: r.basis! })),
      })),
    });
  }
  return rows;
}

type Occurrence = { sample: SourceSample; source: SourceSample["sources"][number] };
export type SourceTrend = {
  host: string;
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
      const { host } = source;
      if (!hosts.has(host))
        hosts.set(host, {
          host,
          examples: [],
          questions: new Set(),
          platforms: new Set(),
          rivals: new Map(),
          prices: [],
        });
      const row = hosts.get(host)!;
      row.examples.push({ source, sample });
      row.questions.add(sample.question);
      if (source.creator) row.creator = source.creator;
      row.platforms.add(sample.platform);
      for (const r of source.rivals) {
        if (rival && r.name !== rival) continue;
        if (!row.rivals.has(r.name)) row.rivals.set(r.name, new Set());
        row.rivals.get(r.name)!.add(sample.question);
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
      a.host.localeCompare(b.host),
  );
}

export const offerLabel = (m: Listing) =>
  pressSites[m.site].name + " · " + m.name + " · " + (m.price ? "参考 ¥" + m.price : "登录询价");
export function sourceCsv(rows: SourceTrend[]) {
  const records = [
    [
      "主机名",
      "不同原题",
      "回答数",
      "平台数",
      "重复关联竞品及题数",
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
        String(r.questions.size),
        String(r.examples.length),
        String(r.platforms.size),
        frequentRivals(r)
          .map(([n, qs]) => n + " " + qs.size + "题")
          .join("、"),
        platformLabel(s.platform),
        s.channel,
        s.keyword,
        s.scene,
        s.question,
        String(c.cards),
        c.rivals.map((x) => [x.name, x.attitude, x.basis].join(" · ")).join("、"),
        c.creator ? creatorSites[c.creator].name + " " + creatorSites[c.creator].url : "",
        r.prices.map(offerLabel).join(" / "),
        r.prices.map((m) => m.detail || pressSites[m.site].catalog).join(" / "),
      ]);
  return "\uFEFF" + records.map((cells) => cells.map(csvCell).join(",")).join("\r\n");
}
