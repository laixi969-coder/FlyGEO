import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brand as initial } from "./fixtures";
import { importWebObservations } from "../src/lib/geo/webObservations";
import { firstPlacements, matchesCreator } from "../src/lib/geo/firstPlacement";
import { sourceSamples, sourceTrends, sourceCsv, frequentRivals } from "../src/lib/geo/sourceTrends";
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
