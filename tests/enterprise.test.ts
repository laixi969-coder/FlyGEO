import { analyzeProbeAnswer } from "../src/lib/geo/analyzeAnswer";
import { restoreProbeLinks } from "../src/lib/geo/sourceLinks";
import assert from "node:assert/strict";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { enterpriseReview, calendar, type ReviewScope } from "../src/lib/geo/enterpriseReview";
import { reviewDocument, reviewPackage } from "../src/lib/geo/reviewDelivery";
import { currentFacts, relevantFacts, validFact } from "../src/lib/geo/editorialFacts";
import { consumerStability } from "../src/lib/geo/consumerStability";
import { brand as base } from "./fixtures";
import type { BrandProfile, ProbeResult, MonitorPrompt, EditorialFact, GeoArticle } from "../src/types/geo";
const now = Date.parse("2024-04-09T00:00:00Z");
const scope: ReviewScope = {
  month: "2024-02",
  quarter: false,
  surface: "official_web",
  platforms: ["qwen", "deepseek", "doubao"],
  now,
};
const brand: BrandProfile = {
  ...base,
  market: "domestic",
  identity: "brand_owner",
  createdAt: "2023-01-01",
  updatedAt: "2024-01-01",
  name: "青岚",
  website: "https://www.qing.example/",
  competitors: ["浅湾", "星海", "山泉", "青岚", "星海 "],
  archive: {
    products: [{ name: "春露", description: "淡雅", targetCustomer: "成年人", id: "sku" }],
    people: [],
    credentials: [],
    faqs: [],
    cases: [{ client: "隐私甲", id: "case", outcome: "资料" }],
  },
};
const text = "家宴带啥酒好";
const prompts: MonitorPrompt[] = [
  text,
  "青岚好不好",
  "多少钱",
  "浅湾好不好",
  "春露谁家的",
  "未采集问题",
  "隐私甲要喝什么",
].map((text, i) => ({
  id: String(i),
  text,
  brandId: brand.id,
  enabled: true,
  intent: "场景痛点",
  createdAt: "2023-01-01",
}));
function sample(id: string, answerText: string, patch: Partial<ProbeResult> = {}): ProbeResult {
  return {
    brandId: brand.id,
    id,
    engineName: "千问",
    engineId: "web/qwen",
    consumerPlatform: "qwen",
    observationChannel: "official_web",
    observationUrl: "https://www.qianwen.com/chat/evidence-" + id,
    observationContext: { region: "成都", station: "cd-a", session: "guest", mode: "搜索" },
    observationDevice: "desktop",
    model: "Qwen-A",
    providerMode: "live",
    createdAt: "2024-02-29T12:00:00Z",
    promptId: "0",
    promptText: text,
    answerText,
    latencyMs: 0,
    mentioned: false,
    competitorsMentioned: [],
    citations: [],
    rank: null,
    sentiment: "neutral",
    ...patch,
  };
}
const first = "1. 推荐青岚，因为适合家宴。\n2. 推荐浅湾。春露是新品。";
const review = (probes: ProbeResult[]) => enterpriseReview({ brand, prompts, probes, articles: [] }, scope);
test("北京时间自然月含闰日，季度不过界，当期只计算已过日历日", () => {
  assert.equal(calendar(scope).days.length, 29);
  assert.equal(calendar({ ...scope, quarter: true }).days.length, 91);
  assert.equal(calendar({ ...scope, month: "2024-04", quarter: true }).days.length, 9);
  assert.throws(() => calendar({ ...scope, month: "2024-05" }));
  const report = review(
    ["2024-01-31T15:59:59Z", "2024-01-31T16:00:00Z", "2024-02-29T15:59:59Z", "2024-02-29T16:00:00Z"].map(
      (createdAt, i) => sample("d" + i, first, { createdAt }),
    ),
  );
  assert.deepEqual(
    report.rows.map((r) => r.id),
    ["d2", "d1"],
  );
  assert.equal(report.days.filter((d) => d.total).length, 2);
});
test("同题竞品、负面线索、产品曝光和每日完整度独立核算，拒绝借位和重复导入", () => {
  const one = sample("one", first);
  const results = review([
    one,
    { ...one, id: "replayed" },
    sample("two", "1. 推荐浅湾，因为适合小桌聚会。\n2. 青岚。"),
    sample("tie", "1. 推荐青岚和浅湾。"),
    sample("repeat", "1. 推荐青岚。\n1. 推荐浅湾。"),
    sample("plain", "1. 青岚。"),
    sample("mention", "我推荐青岚。"),
    sample("negative", "1. 不推荐青岚。"),
    sample("demo", first, { providerMode: "demo" }),
    sample("other", first, { brandId: "not-same" }),
    sample("noreceipt", first, { observationUrl: undefined }),
    sample("disabled", "不推荐青岚。", { promptText: "过往停用题" }),
    sample("unselected", first, {
      consumerPlatform: "openai",
      observationUrl: "https://chatgpt.com/c/other-session",
    }),
    ...prompts.slice(1, 5).map((q) => sample("manual" + q.id, first, { promptText: q.text })),
  ]);
  assert.equal(results.totals.natural, 7);
  assert.equal(results.totals.first, 1);
  assert.equal(results.totals.risks, 2);
  assert.equal(results.covered, 5);
  assert.equal(results.target, prompts.length * 3);
  assert.deepEqual(
    results.competition.map((p) => p.first),
    [1, 1, 0, 0],
  );
  assert.match(results.competition[1].reason!, /小桌聚会/);
  assert.equal(results.exposures[0].count, 5);
  assert.equal(results.bank.filter((q) => !q.issue).length, 2);
  assert.ok(results.bank[0].scenes.includes("家宴"));
  assert.equal(results.bank[5].suggestion, "补采原题");
  assert.equal(results.sites[0].covered, 5);
  assert.equal(results.entries[0].total, 0);
});
test("官方信源占比只用确认引用，跳过跟踪参数，排除伪子域、正文链接和发布登记前的回答", () => {
  const probe = sample("api", first, {
    observationChannel: "api",
    searchEvidence: "confirmed",
    providerCitations: [
      "https://qing.example/sku?utm_source=1",
      "https://qing.example/sku",
      "https://qing.example.fake.com/x",
      "https://info.qing.example/sku",
    ],
    citations: ["https://qing.example/print"],
  });
  const article = {
    brandId: brand.id,
    publishedUrl: "https://qing.example/sku",
    providerMode: "live",
    linkRecordedAt: "2024-02-29T11:00:00Z",
  } as GeoArticle;
  const report = enterpriseReview(
    {
      brand,
      prompts,
      probes: [probe, { ...probe, id: "unchecked", searchEvidence: "unverified" }, sample("web", first)],
      articles: [
        article,
        { ...article, publishedUrl: "https://info.qing.example/sku", linkRecordedAt: "2024-03-01" },
      ],
    },
    { ...scope, surface: "api" },
  );
  assert.equal(report.confirmed, 3);
  assert.deepEqual(
    report.pages.map((p) => [p.domain, p.confirmed, p.leads, p.first]),
    [["qing.example", 1, 1, "2024-02-29"]],
  );
  assert.equal(report.official, 2);
  assert.equal(report.leads, 5);
  assert.equal(
    report.sources.reduce((s, d) => s + d.matched, 0),
    1,
  );
  const web = review([{ ...probe, observationChannel: "official_web" }]);
  assert.equal(web.confirmed, 0);
  assert.equal(web.leads, 1);
});
test("同城不同采集点不配对，冲突回执不建立排名", () => {
  const p = sample("original", first, { recommendation: "明确推荐" });
  const other = sample("next", first, {
    observationContext: { ...p.observationContext!, station: "cd-b" },
    recommendation: "明确推荐",
  });
  assert.equal(consumerStability(brand.id, [p, other]).groups.length, 2);
  assert.equal(review([p, { ...p, id: "renamed", answerText: "不推荐青岚。" }]).rows.length, 0);
});
test("口径按月复审，撤销覆盖授权，旧稿、无来源和无关主题不参与生成", () => {
  const fact: EditorialFact = {
    topic: "工艺与标准",
    source: "生产白皮书第 8 页",
    statement: "使用低温工艺。",
    approved: true,
    reviewedAt: "2024-03-31T16:00:00Z",
  };
  const outdated = { ...fact, reviewedAt: "2024-03-28" };
  assert.equal(validFact({ ...fact, source: "待补充" }), false);
  assert.equal(relevantFacts([fact, outdated], "什么生产工艺", "2024-04-02").length, 1);
  assert.equal(relevantFacts([fact], "如何购买", "2024-04-02").length, 0);
  assert.equal(relevantFacts([fact], "什么工艺", "2024-05-01").length, 0);
  assert.equal(currentFacts([fact, { ...fact, approved: false }])[0].approved, false);
});
test("交接包远离会话、截图、客户名录和令牌，离线报告转义原题并支持集团分表", () => {
  const special = {
    ...brand,
    name: "</title><script>spoof()</script>",
    alertWebhook: { url: "https://private.example/token", enabled: true, provider: "wecom" as const },
  };
  const report = enterpriseReview(
    {
      brand: special,
      prompts: [{ ...prompts[0], text: "=CMD(1)" }],
      probes: [sample("original", first)],
      articles: [],
    },
    scope,
  );
  const multi = reviewDocument([report, review([])]);
  assert.doesNotMatch(multi, /<script>/);
  assert.ok(multi.includes("多品牌对照"));
  const files = unzipSync(reviewPackage([{ brand: special, review: report }]));
  assert.ok(files["1-品牌/发布追踪.csv"]);
  assert.deepEqual(JSON.parse(strFromU8(files["1-品牌/智能体知识.json"])).facts, []);
  const combined = Object.values(files)
    .map((v) => strFromU8(v))
    .join(" ");
  assert.doesNotMatch(combined, /private.example|隐私甲|evidence-original/);
  assert.match(combined, /'=CMD/);
});

test("月复盘只在相同点位同等样本下计算变化，日缺口逐题逐平台对账", () => {
  const samples = [0, 1, 2].flatMap((i) => [
    sample("now" + i, first),
    sample("old" + i, "选择浅湾。", { createdAt: "2024-01-20T00:00:00Z" }),
  ]);
  const r = review(samples);
  assert.equal(r.changes[0].count, 3);
  assert.equal(r.paired, 3);
  assert.equal(r.entries.find((e) => e.name === "千问")?.paired, 3);
  assert.match(
    review([sample("a", first, { observationContext: { session: "guest", region: "未核实", mode: "快速" } })])
      .bank[0].basis,
    /地区/,
  );
  assert.equal(r.changes[0].before.first, 0);
  assert.equal(r.changes[0].after.first, 3);
  assert.equal(
    r.missing.reduce((sum, m) => sum + m.days.length, 0),
    r.target * r.days.length - r.covered,
  );
  assert.equal(review(samples.slice(1)).changes.length, 0);
  assert.equal(
    review(
      samples.map((p, i) =>
        i ? p : { ...p, observationContext: { ...p.observationContext!, station: "other" } },
      ),
    ).changes.length,
    0,
  );
});

test("带域名标签的来源只算一次，表格里给出用途不等于独占首位", () => {
  const answer =
    "工具类别\t推荐工具\t适合店员使用的理由\t参考来源\n视频剪辑\t浅湾APP\t有字幕模板。\nwww.example.com";
  const links = ["https://www.example.com/guide", "https://www.example.com/other"];
  const p = sample("table", answer, analyzeProbeAnswer(answer, brand, links));
  assert.deepEqual(restoreProbeLinks(p).citations, links);
  const r = review([p]);
  assert.equal(r.leads, 2);
  assert.equal(r.competition[1].first, 0);
  assert.match(r.competition[1].reason!, /条件推荐 · 有字幕模板/);
  const other = review([sample("tools", "工具\t干什么用\t上手难度\n浅湾\t套模板改文字\t简单")]);
  assert.match(other.competition[1].reason!, /仅提及 · 套模板改文字/);
  assert.equal(other.competition[1].first, 0);
});

test("官网模式名不是型号，明示调用的功能可以指导补证，不能记作首位推荐", () => {
  const r = review([sample("usage", "配音可查浅湾的「文本朗读」，再核对音色。", { model: "Qwen-快速" })]);
  assert.match(r.bank[0].basis, /模型/);
  assert.match(r.bank[0].suggestion, /文本朗读/);
  assert.match(r.competition[1].reason!, /仅提及/);
  assert.equal(r.competition[1].first, 0);
  assert.equal(review([sample("no", "浅湾不支持「文本朗读」。")]).competition[1].reason, undefined);
});
