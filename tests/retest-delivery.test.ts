import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeProbeAnswer } from "../src/lib/geo/analyzeAnswer";
import { computeProtocolHash } from "../src/lib/geo/diagnostics";
import { retestSetup, scheduleInput } from "../src/lib/geo/retests";
import { checkpoints, verifyArticle } from "../src/lib/geo/verification";
import { learnChannels, signalFrom } from "../src/lib/geo/strategy";
import { orderMatchesArticle, publishIssue, signedOff } from "../src/lib/geo/publication";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { useGeoStore } from "../src/store/useGeoStore";
import type { BrandProfile, GeoArticle, ProbeResult, EditorialCheck } from "../src/types/geo";
import { reviewedArticle } from "./fixtures";
import fixture from "../docs/flygeo/acceptance.json";

Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
const brand = { ...fixture.brand, id: "delivery", name: "青岚", aliases: [] } as BrandProfile;
const engine = DEFAULT_TEXT_ENGINES.find((t) => t.id === "deepseek")!;
const t0 = Date.now() - 4 * 86400000;
const date = (n: number) => new Date(t0 + n * 86400000).toISOString();
const article = {
  id: "draft",
  brandId: brand.id,
  publishedUrl: "https://news.example/a",
  linkRecordedAt: date(0),
  targetPrompt: "推荐哪个品牌？",
  platform: "知乎深度评测",
  providerMode: "live",
  title: "标题",
  content: "内容",
} as GeoArticle;
function row(id: string, answerText: string, n: number, samples = 1): ProbeResult {
  const hash = computeProtocolHash({
    brand,
    prompts: [{ text: article.targetPrompt }],
    engines: [engine],
    samplesPerPrompt: samples,
  });
  return {
    ...fixture.probes[0],
    id,
    brandId: brand.id,
    answerText,
    ...analyzeProbeAnswer(answerText, brand),
    engineId: engine.id,
    engineName: engine.name,
    model: "returned-version",
    probeConfig: { id: engine.id, model: engine.model, retrievalMode: engine.retrievalMode },
    createdAt: date(n),
    roundId: id,
    promptText: article.targetPrompt,
    promptProtocol: hash,
    protocolHash: hash,
    observationChannel: "api",
    providerMode: "live",
    plannedPerPrompt: samples,
    plannedSamples: samples,
    searchEvidence: "not_observed",
    retrievalMode: "none",
  };
}
const before = row("before", "1. 甲\n2. 乙\n3. 我推荐青岚。", -1);
const after = row("after", "1. 我推荐青岚。", 3);
test("复测沿用请求模型与次数，抽样数不同时仅展示真实差异，当前窗口仍可补做", () => {
  const base = row("base", "首轮", -1, 3);
  const rows = [1, 2, 3].map((i) => ({ ...base, id: "p" + i, sampleIndex: i }));
  const current = {
    ...engine,
    model: "changed",
    availableModels: [engine.model],
    retrievalMode: "none" as const,
  };
  const setup = retestSetup(brand, article, rows, [current]);
  assert.equal(setup.samples, 3);
  assert.equal(setup.targets[0].model, engine.model);
  assert.equal(setup.targets[0].retrievalMode, engine.retrievalMode);
  assert.equal(setup.issue, "");
  assert.match(retestSetup(brand, article, rows, []).issue, /启用/);
  assert.match(
    retestSetup(brand, article, rows, [current], { targets: [current], samples: 1 }).issue,
    /抽样数/,
  );
  const mismatch = verifyArticle(article, rows, [after]);
  assert.match(mismatch.evidence!.reason, /抽样数 3 → 1/);
  assert.doesNotMatch(mismatch.evidence!.reason, /品牌|模型|引擎|检索|问句/);
  const a = { ...article, verification: mismatch };
  const slot = checkpoints(a, Date.now())[0];
  assert.ok(slot.attempted && !slot.done && slot.due);
  assert.deepEqual(scheduleInput(brand, a, [engine], 3, [], rows, Date.now()).days, [3, 7, 14, 30]);
  assert.equal(
    checkpoints({ ...article, verification: verifyArticle(article, [before], [after]) }, Date.now())[0].done,
    true,
  );
});
test("仅提及、反问、无判定样本即使有同页引用也不给渠道加分，人工核对可以恢复明确推荐", () => {
  const absent = row("none", "推荐云溪。", -1);
  const mention = row("mention", "1. 青岚也有这个产品。", 3);
  const uncertain = row("uncertain", "推荐青岚吗？不推荐。", 3);
  assert.equal(mention.recommendation, "提及");
  assert.equal(uncertain.recommendation, "待判断");
  for (const r of [mention, uncertain, { ...after, recommendation: undefined }]) {
    for (const cited of [true, false]) {
      const v = verifyArticle(
        article,
        [absent],
        [{ ...r, providerCitations: cited ? [article.publishedUrl!] : [] }],
      );
      assert.equal(v.urlCited, cited);
      assert.equal(v.afterRank, null);
      assert.equal(signalFrom(article, v)?.value, 0);
    }
  }
  const corrected = verifyArticle(
    article,
    [absent],
    [
      {
        ...mention,
        humanReview: {
          verdict: "correct_recommend",
          note: "人工核对",
          reviewedAt: date(4),
        },
      },
    ],
  );
  assert.equal(signalFrom(article, corrected)?.value, 0.65);
});
test("负面序号、人工否决和旧版反馈不得提升渠道得分", () => {
  const negative = row("negative", "1. 不推荐青岚，返修率高。", 3);
  const v = verifyArticle(article, [before], [negative]);
  assert.equal(negative.sentiment, "negative");
  assert.equal(v.afterRank, null);
  assert.equal(v.verdict, "not_yet");
  assert.equal(signalFrom(article, v)?.value, 0);
  const positive = { ...after, providerCitations: [article.publishedUrl!] };
  const supported = verifyArticle(article, [before], [positive]);
  const signal = signalFrom(article, supported)!;
  assert.equal(signal.value, 1);
  const rejected = verifyArticle(
    article,
    [before],
    [
      {
        ...positive,
        humanReview: {
          verdict: "incorrect_info",
          note: "型号错误",
          reviewedAt: date(4),
        },
      },
    ],
  );
  const policy = { enabled: true, since: 0 };
  assert.equal(
    learnChannels(brand.id, [{ ...article, verification: rejected }], [signal], policy)[0].score,
    0,
  );
  assert.equal(
    learnChannels(brand.id, [], [JSON.parse(JSON.stringify({ ...signal, version: undefined }))], policy)
      .length,
    0,
  );
  assert.equal(
    signalFrom(article, { ...supported, evidence: { ...supported.evidence!, strategyVersion: undefined } }),
    undefined,
  );
});
test("多稿按当前证据更新，换页和删除不沿用旧结论。修改稿件需重审，旧订单可追溯", async () => {
  const { getState, setState } = useGeoStore;
  setState({ brands: [brand], probes: [before, after], articles: [], actionItems: [], mediaOrders: [] });
  const store = getState();
  const action = store.addActionItem({
    brandId: brand.id,
    promptText: article.targetPrompt,
    priority: "P0",
    reason: "缺口",
    weakEngines: [],
    recommendedChannel: article.platform,
    status: "todo",
  });
  const status = () => getState().actionItems[0].status;
  const add = () =>
    store.addArticle({ ...article, publishedUrl: undefined, linkRecordedAt: undefined, actionId: action.id });
  const a = add(),
    b = add();
  const latest = () => getState().articles.find((x) => x.id === a.id)!;
  store.updateArticle(a.id, { publishedUrl: article.publishedUrl });
  assert.equal(status(), "published");
  const result = { ...after, id: "new-answer", roundId: "later", createdAt: new Date().toISOString() };
  const v = verifyArticle(latest(), [before, after], [result]);
  await store.recordArticleVerification(a.id, v, [result]);
  assert.equal(getState().probes.filter(p => p.id === result.id).length, 1);
  assert.equal(status(), "verified");
  store.updateArticle(b.id, { publishedUrl: "https://news.example/b" });
  assert.equal(status(), "verified");
  store.updateArticle(a.id, { publishedUrl: "https://news.example/replaced" });
  await store.recordArticleVerification(a.id, v, [result]);
  assert.equal(getState().probes.filter(p => p.id === result.id).length, 1);
  assert.equal(status(), "published");
  store.deleteArticle(b.id);
  store.updateArticle(a.id, { publishedUrl: "" });
  assert.equal(status(), "writing");
  const checks = reviewedArticle.editorialChecks as EditorialCheck[];
  assert.equal(signedOff(1, Array(5).fill(checks[0])), false);
  store.updateArticle(a.id, { editorialChecks: checks });
  assert.equal(publishIssue(latest()), "");
  const order = store.addMediaOrder({
    brandId: brand.id,
    articleId: a.id,
    articleRevision: 1,
    articleSnapshot: latest(),
    articleTitle: article.title,
    channelId: "owned",
    channelName: "官网",
    platform: "官网",
    priceYuan: 1,
    status: "submitted",
    gatewayId: "gw",
    externalOrderId: "order-1",
  });
  store.addMediaOrder(order);
  assert.equal(getState().mediaOrders.length, 1);
  assert.equal(orderMatchesArticle(order, latest()), true);
  store.updateArticle(a.id, { content: "修订后的正文" });
  assert.equal(orderMatchesArticle(order, latest()), false);
  assert.equal(latest().revision, 2);
  assert.equal(latest().revisions?.[0].content, article.content);
  assert.match(publishIssue(latest()), /审校/);
  store.deleteArticle(a.id);
  assert.equal(status(), "todo");
});

test("人工复核保留机器原判，覆盖回流的正向渠道反馈", () => {
  const positive = { ...after, providerCitations: [article.publishedUrl!] };
  const verification = verifyArticle(article, [before], [positive]);
  const saved = signalFrom(article, verification)!;
  assert.equal(saved.value, 1);
  useGeoStore.setState({
    brands: [brand],
    articles: [{ ...article, verification }],
    probes: [before, positive],
  });
  useGeoStore
    .getState()
    .reviewProbeAnswer(positive.id, { verdict: "incorrect_info", reviewedAt: date(4), note: "参数有误" });
  const updated = useGeoStore.getState();
  assert.equal(updated.probes[1].recommendation, "明确推荐");
  assert.equal(updated.articles[0].verification?.afterRank, null);
  const channel = learnChannels(brand.id, updated.articles, [saved], { enabled: true, since: 0 })[0];
  assert.equal(channel.score, 0);
  assert.equal(channel.rows[0].adverse, true);
});
