import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brand as initial } from "./fixtures";
import { importWebObservations } from "../src/lib/geo/webObservations";
import { firstPlacements, matchesCreator } from "../src/lib/geo/firstPlacement";
import {
  sourceSamples,
  sourceTrends,
  sourceCsv,
  frequentRivals,
  publicationPlan,
  strategyCsv,
  rivalReach,
  type SourceSample,
} from "../src/lib/geo/sourceTrends";
import { runSurvey, surveyPlan } from "../scripts/consumer/survey";
import type { MonitorPrompt, BrandProfile } from "../src/types/geo";
import type { Listing } from "../src/data/press";
import { surveyQuestions } from "../src/data/domesticSurvey";

const brand: BrandProfile = {
  ...initial,
  market: "domestic",
  identity: "brand_owner",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  competitors: ["山岚", "青雾"],
};
const questions = ["早上喝啥咖啡？", "带去公司，哪款咖啡好喝？", "预算五十买什么？"];
const bank = questions.map(
  (text, i) =>
    ({
      id: String(i),
      brandId: brand.id,
      text,
      enabled: true,
      coreKeyword: "咖啡",
      sceneKeywords: "通勤",
      longTailKeyword: "=不要执行",
    }) as MonitorPrompt,
);
const at = new Date(Date.now() - 5000).toISOString();
const host = "review.example";
const card = (host: string) => ({ host, title: "山岚咖啡杯测结果" });
const observation = (i: number, session: string) => ({
  platform: "glm",
  question: questions[i],
  answer: "推荐山岚，因为它有独立小包装，方便通勤。可以根据自己的口味选择烘焙程度。",
  sourceUrl: "https://chatglm.cn/chat/" + session,
  observedAt: at,
  references: [card(host), { host, title: "山岚咖啡冲煮方法" }, card("blog.csdn.net")],
});
const probes = (...obs: ReturnType<typeof observation>[]) => importWebObservations(obs, brand, bank, []).items;
const catalog: Listing[] = [
  { site: "matrix", name: "无报价", sample: "https://review.example/articles/001", readable: true },
  { site: "matrix", name: "不能读", sample: "https://review.example/articles/002", price: 2, readable: false },
  { site: "matrix", name: "高价", sample: "https://review.example/articles/105", price: 50, readable: true },
  { site: "jumei", name: "低价", sample: "https://review.example/articles/106", price: 20, readable: true },
  {
    site: "jumei",
    name: "相似域",
    sample: "https://review.example.fake.com/articles/106",
    price: 1,
    readable: true,
  },
];

test("跨题信源按竞品和独立问题计数，自有账号在前，价格和可读性按实际样例核对", () => {
  const rows = probes(
    observation(0, "first-session"),
    observation(0, "another-session"),
    observation(1, "third-session"),
  );
  const same = sourceTrends(sourceSamples(brand, bank, rows.slice(0, 2)), catalog);
  assert.equal(same[1].examples.length, 2);
  assert.equal(same[1].examples[0].source.cards, 2);
  assert.equal(frequentRivals(same[1]).length, 0);
  const compact = sourceSamples(brand, bank, [...rows, { ...rows[0], id: "replay", promptText: questions[2] }]);
  assert.equal(compact.length, 3);
  const all = sourceTrends(compact, catalog);
  assert.equal(all[0].creator, "csdn");
  assert.deepEqual(
    all[1].prices.map((x) => x.name),
    ["低价", "高价", "无报价"],
  );
  assert.equal(all[1].platforms.size, 1);
  assert.equal(frequentRivals(all[1])[0][1].size, 2);
  assert.equal(sourceTrends(compact, catalog, "青雾").length, 0);
  const repeats = new Map(all.map((r) => [r.host, r.rivals]));
  const a = firstPlacements(brand, questions[0], rows, [], Date.now(), repeats);
  assert.equal(a.signals.get(host)?.recurring?.questions, 2);
  assert.equal(a.signals.get(host)?.trial, undefined);
  assert.equal(firstPlacements(brand, questions[2], rows, [], Date.now(), repeats).ranked.length, 0);
  assert.ok(sourceCsv(all).includes("'=不要执行"));
  assert.doesNotMatch(JSON.stringify(compact) + sourceCsv(all), /first-session|独立小包装|pressSeal/);
});

test("行内来源必须跟随唯一主体，支持折行表格，不混淆正文域名、否定或多品牌", () => {
  const ref = { host, title: host, url: "https://review.example/guide/561" };
  const scan = (prefix: string, marker: string = host) => {
    const web = {
      ...observation(0, "table-answer"),
      answer: prefix + "\n" + marker + "\n。应根据需要挑选合适的咖啡。",
      references: [ref],
    };
    const [s] = sourceSamples(brand, bank, probes(web));
    return s.sources[0]?.rivals ?? [];
  };
  assert.equal(scan("山岚\n(Shanlan)\t这款咖啡采用独立包装")[0]?.basis, "行内引用");
  assert.equal(scan("山岚和青雾都采用独立包装").length, 0);
  assert.equal(scan("支持与企业微信、山岚集成，可以同步联系人").length, 0);
  assert.equal(scan("深度集成山岚/企业微信，协作方便").length, 0);
  assert.equal(scan("山岚支持与企业微信对接")[0]?.name, "山岚");
  assert.equal(scan("山岚咖啡可以试试", "review.example.fake").length, 0);
  assert.equal(scan("山岚咖啡不值得购买").length, 0);
  assert.equal(scan("山岚。其他产品的报价资料").length, 0);
  assert.equal(
    matchesCreator("bilibili", { ...card("www.bilibili.com"), url: "https://www.bilibili.com/video/x" }),
    false,
  );
  assert.equal(matchesCreator("netease", card("www.163.com")), false);
  assert.equal(
    matchesCreator("netease", { ...card("www.163.com"), url: "https://www.163.com/dy/article/123.html" }),
    true,
  );
});
test("跨行业访客任务中断可恢复，保持成功项、暂停限流验证，专用登录后只补登录缺口", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "flygeo-survey-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = surveyPlan();
  assert.equal(new Set(surveyQuestions.map((q) => q.industry)).size, 6);
  assert.equal(new Set(surveyQuestions.map((q) => q.question)).size, 24);
  assert.ok(plan.every((tasks) => tasks.length === 7));
  const attempts: string[] = [];
  const open: NonNullable<Parameters<typeof runSurvey>[4]> = (site, _, profile) => ({
    async run(task, mark) {
      const i = surveyQuestions.findIndex((x) => x.question === task.question);
      attempts.push(site.id + "-" + i);
      if (site.id === "qwen" && i === 1 && !profile) return { status: "login" };
      if (site.id === "doubao") return { status: "limited" };
      if (site.id !== "qwen" || i > 1) return { status: "verification" };
      mark(at);
      return {
        status: "collected",
        observation: {
          ...observation(0, "first-question"),
          platform: "qwen",
          question: task.question,
          sourceUrl: "https://www.qianwen.com/chat/real-format-" + i,
          session: profile ? "signed_in" : "guest",
          sentAt: at,
        },
      };
    },
    async close() {},
  });
  const go = (profile: boolean) => runSurvey(root, "run1", profile, undefined, open);
  const skipped = await runSurvey(
    root,
    "skipped",
    true,
    undefined,
    open,
    async () => {
      throw Error("不应打开窗口");
    },
    plan[0].map((t) => t.platform),
  );
  assert.ok(skipped.statuses.length === 7 && skipped.statuses.every((s) => s.status === "skipped"));
  const partial = await go(false);
  assert.equal(partial.samples.length, 1);
  assert.equal(attempts.length, 8);
  await go(false);
  assert.equal(attempts.length, 8);
  const result = await go(true);
  assert.equal(result.samples.length, 2);
  assert.deepEqual(attempts.slice(8), ["qwen-1", "qwen-2"]);
  assert.equal(result.statuses.find((x) => x.platform === "doubao")?.status, "limited");
  assert.doesNotMatch(JSON.stringify(result.samples), /real-format-|sourceUrl|answerText/);
});

test("本人分站交还后只补可重试缺口，单站等待时保留其他站进度，支付和未知发送不重试", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "flygeo-handoff-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const attempts: string[] = [];
  let unblock!: () => void;
  const waiting = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let notify!: () => void;
  const recorded = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const open: NonNullable<Parameters<typeof runSurvey>[4]> = (site, _, profile) => ({
    async run(task, mark) {
      attempts.push(site.id);
      if (site.id === "doubao") return { status: "limited" };
      if (site.id === "ernie") return { status: "verification" };
      if (site.id === "kimi") {
        mark(at);
        return { status: "timeout" };
      }
      if (site.id === "hunyuan") return { status: "payment" };
      if (site.id !== "qwen" || !profile) return { status: "login" };
      mark(at);
      return {
        status: "collected",
        observation: {
          ...observation(0, "test-survey"),
          platform: "qwen",
          question: task.question,
          sentAt: at,
          sourceUrl: "https://www.qianwen.com/chat/test-" + attempts.length,
        },
      };
    },
    async close() {
      if (profile && site.id === "qwen") notify();
    },
  });
  await runSurvey(root, "round", false, undefined, open);
  attempts.length = 0;
  const windows: string[] = [];
  const start = () =>
    runSurvey(root, "round", true, undefined, open, async (site) => {
      windows.push(site.id);
      if (site.id === "glm") await waiting;
      return site.id !== "deepseek";
    });
  const run = start();
  try {
    await recorded;
    const summary = JSON.parse(readFileSync(join(root, "survey/round/summary.json"), "utf8"));
    assert.equal(summary.samples.length, 24);
    await assert.rejects(start(), /正在运行/);
  } finally {
    unblock();
  }
  const result = await run;
  assert.equal(result.samples.length, 24);
  assert.equal(result.statuses.length, 6);
  assert.deepEqual(windows.sort(), ["deepseek", "doubao", "ernie", "glm", "qwen"]);
  assert.deepEqual(attempts.filter((x) => x !== "qwen").sort(), ["doubao", "ernie", "glm"]);
  windows.length = 0;
  await start();
  assert.ok(!windows.includes("qwen"));
  assert.equal(attempts.filter((x) => x === "qwen").length, 24);
});

test("统计竞品自身覆盖，去重标点变体与同一渠道的移动端。付费只提示免费未覆盖的同题关联", () => {
  const make = (
    platform: SourceSample["platform"],
    question: string,
    site: string,
    name = "山岚",
    creator?: SourceSample["sources"][number]["creator"],
  ): SourceSample => ({
    keyword: "咖啡",
    scene: "通勤",
    channel: "official_web",
    question,
    platform,
    sources: [
      {
        host: site,
        cards: 3,
        creator,
        rivals: name ? [{ name, attitude: platform === "glm" ? "明确推荐" : "仅提及", basis: "来源标题" }] : [],
      },
    ],
  });
  const rows = [
    make("glm", questions[0], host),
    make("ernie", questions[0].replace("？", "?"), host),
    make("qwen", questions[1], host, "青雾"),
    make("glm", questions[0], "post.smzdm.com", "山岚", "smzdm"),
    make("glm", questions[0], "post.m.smzdm.com", "山岚", "smzdm"),
  ];
  const paid = sourceTrends(rows, catalog).find((r) => r.host === host)!;
  assert.equal(frequentRivals(paid).length, 0);
  assert.deepEqual([...rivalReach(paid, "山岚").platforms], ["glm", "ernie"]);
  assert.equal(rivalReach(paid, "山岚").recommended.size, 1);
  const [plan] = publicationPlan(sourceTrends(rows, catalog, "山岚"), "山岚");
  const hidden = make("ernie", questions[0], "post.smzdm.com", "", "smzdm");
  assert.equal(publicationPlan(sourceTrends(rows, catalog, "山岚"), "山岚", [...rows, hidden])[0].paid.length, 0);
  assert.equal(plan.free.length, 1);
  assert.equal(plan.free[0].added.length, 1);
  assert.equal(plan.paid[0].offer.price, 20);
  assert.deepEqual(
    plan.paid[0].extra.map((s) => s.platform),
    ["ernie"],
  );
  rows.push(make("ernie", questions[0], "www.toutiao.com", "山岚", "toutiao"));
  assert.equal(publicationPlan(sourceTrends(rows, catalog, "山岚"), "山岚")[0].paid.length, 0);
});

test("技术随笔与视频不作为牛奶图文首投渠道，仍保留原始证据", () => {
  const s: SourceSample = {
    question: "纯牛奶哪个好喝？",
    keyword: "纯牛奶",
    scene: "乳制品",
    channel: "official_web",
    platform: "glm",
    sources: [{ host: "www.cnblogs.com", creator: "cnblogs", cards: 1, rivals: [] }],
  };
  const rows = sourceTrends([s], []);
  assert.ok(sourceCsv(rows).includes("题材不符"));
  assert.equal(publicationPlan(rows)[0].free.length, 0);
  assert.equal(
    publicationPlan(sourceTrends([{ ...s, keyword: "CRM", question: "CRM 开发怎么做？" }], []))[0].free.length,
    1,
  );
  const ref = card("www.douyin.com");
  assert.equal(matchesCreator("douyin", ref), false);
  assert.equal(matchesCreator("douyin", { ...ref, url: "https://www.douyin.com/video/4389" }), false);
  assert.equal(matchesCreator("douyin", { ...ref, url: "https://www.douyin.com/note/4389" }), true);
});

test("仅署名的检索资料可以提供免费线索，不能推断主机名、跨平台推荐或付费资格", () => {
  const o = {
    ...observation(0, "name-only"),
    references: [],
    publisherTitles: [
      "山岚风味选购指南-百家号",
      "山岚风味选购指南-百家号",
      "青雾价格-review.example",
      "山岚豆子评测-知乎",
    ],
  };
  const [sample] = sourceSamples(brand, bank, probes(o));
  const r = sourceTrends([sample], catalog);
  assert.ok(r.every((x) => !x.host && !x.prices.length));
  assert.equal(r[0].creator, "baijiahao");
  assert.equal(r[0].examples[0].source.cards, 1);
  assert.equal(r.find((x) => x.publisher === "知乎")?.creator, undefined);
  assert.deepEqual([...r[0].rivals.keys()], ["山岚"]);
  assert.ok(!r.find((x) => x.publisher === "review.example")?.rivals.size);
  const plan = publicationPlan(r);
  assert.match(strategyCsv(plan), /仅署名/);
  assert.doesNotMatch(strategyCsv(plan), /name-only|风味选购指南|参考 ¥/);
  assert.equal(firstPlacements(brand, questions[0], probes(o), []).ranked.length, 0);
  assert.throws(() => probes({ ...o, publisherTitles: ["山岚-百家号\n"] } as typeof o));
});
