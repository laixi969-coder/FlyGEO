import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import fixture from "../docs/flygeo/acceptance.json";
import { analyzeProbeAnswer, competitorCandidates, effectiveProbe } from "../src/lib/geo/analyzeAnswer";
import { classifyQuestion, diagnoseCrossModel } from "../src/lib/geo/diagnostics";
import { inspectQuickAnswer } from "../src/lib/geo/quickCheck";
import { explicitRecommendation } from "../src/lib/geo/questionProgress";
import { getBrandMeasurements, summarizeProbeEvidence } from "../src/lib/geo/measurements";
import { decisionSignals, diagnoseQuestions, tracePages } from "../src/lib/geo/opportunities";
import { importWebObservations } from "../src/lib/geo/webObservations";
import { savedLocally } from "../src/store/workspaceStorage";
import type { BrandProfile, MonitorPrompt, ProbeResult, UserQuestionSource } from "../src/types/geo";

const brand: BrandProfile = {
  ...(fixture.brand as BrandProfile),
  archive: {
    products: [{ id: "1", name: "雪峰XS", targetCustomer: "办公室", description: "咖啡机" }],
    faqs: [],
    people: [],
    credentials: [],
    cases: [],
  },
};
const prompt: MonitorPrompt = { ...(fixture.prompts[0] as MonitorPrompt), text: "有哪些咖啡机推荐？" };
const legacy: ProbeResult = {
  ...(fixture.probes[1] as ProbeResult),
  promptText: prompt.text,
  answerText: "1. 青岚：明确不推荐。",
  recommendation: undefined,
  rank: 1,
  listPosition: undefined,
  competitorsMentioned: [],
  sentiment: "positive",
};

test("列表序号、推荐态度、推荐位次分别判断，快检与历史实测一致", () => {
  const cases = [
    ["推荐青岚吗？不推荐。", "待判断", null],
    ["推荐青岚，但是不建议购买。", "待判断", null],
    ["推荐青岚，不过除非预算充足。", "待判断", null],
    ["1. 推荐青岚的替代品。", "待判断", null],
    ["青岚值得推荐。后续我不推荐青岚。", "待判断", null],
    ["1. 青岚：明确不推荐。", "明确不推荐", null],
    ["1. 不推荐青岚，返修率高。", "明确不推荐", null],
    ["1. 青岚：可以了解。", "提及", null],
    ["1. 青岚。\n首选青岚。", "明确推荐", null],
    ["1. 我推荐青岚。", "明确推荐", 1],
    ["3. **推荐青岚**：有同类案例。", "明确推荐", 3],
    ["推荐青岚。", "明确推荐", null],
  ] as const;
  for (const [text, verdict, rank] of cases) {
    const row = { ...legacy, answerText: text };
    assert.equal(inspectQuickAnswer(text, brand.name).verdict, verdict, text);
    assert.equal(analyzeProbeAnswer(text, brand).rank, rank, text);
    assert.equal(explicitRecommendation(row, brand), verdict === "明确推荐", text);
    assert.equal(effectiveProbe(row, brand).rank, rank, text);
  }
  assert.equal(effectiveProbe(legacy, brand).listPosition, 1);
  assert.equal(
    effectiveProbe({ ...legacy, answerText: "推荐青岚。不推荐Qinglan。" }, brand).recommendation,
    "待判断",
  );
  assert.equal(summarizeProbeEvidence(brand, [legacy]).discovery.ranked, 0);
  assert.equal(legacy.rank, 1);
});

test("人工纠正优先用于提及、推荐、诊断，保留原始机器记录", () => {
  const row: ProbeResult = {
    ...legacy,
    answerText: "1. 推荐青岚。",
    recommendation: "明确推荐",
    humanReview: { verdict: "absent", note: "同名", reviewedAt: legacy.createdAt },
  };
  const [measured] = getBrandMeasurements([row], brand.id, brand);
  assert.equal(measured.mentioned, false);
  assert.equal(measured.rank, null);
  assert.equal(summarizeProbeEvidence(brand, [row]).discovery.recommended, 0);
  assert.deepEqual(diagnoseQuestions(brand, [prompt], [row])[0].labels, ["未提及"]);
  assert.equal(row.recommendation, "明确推荐");
  assert.equal(row.mentioned, true);
  assert.equal(row.humanReview?.note, "同名");
});

test("产品档案与明确归属问法独立于层级，题库修订可回算并恢复自动识别", async () => {
  const product = { ...prompt, text: "雪峰XS 是哪家公司的产品？" };
  const { items } = importWebObservations(
    [
      {
        platform: "doubao",
        question: product.text,
        answer: "雪峰XS 是青岚的产品。",
        sourceUrl: "https://www.doubao.com/chat/example",
        observedAt: "2025-11-04",
      },
    ],
    brand,
    [product],
    [],
  );
  assert.equal(items[0].productPrompt, true);
  assert.equal(summarizeProbeEvidence(brand, items).discovery.total, 0);
  assert.equal(classifyQuestion(brand, { text: "雪峰XS 多少钱？" }).productPrompt, true);
  assert.equal(classifyQuestion(brand, { text: "X30 是哪个品牌生产的？" }).productPrompt, true);
  assert.equal(classifyQuestion(brand, { text: "哪个品牌的咖啡机更适合办公室？" }).productPrompt, false);
  assert.equal(diagnoseQuestions(brand, [{ ...prompt, tier: "品牌词" }], [legacy])[0].natural, true);
  assert.equal(classifyQuestion(brand, { text: "Qinglan 口碑如何？" }).brandedPrompt, true);
  const other = { ...items[0], id: "other", brandId: "other" };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
  const { useGeoStore } = await import("../src/store/useGeoStore");
  await useGeoStore.persist.rehydrate();
  useGeoStore.setState({ brands: [brand], prompts: [product], probes: [...items, other] });
  const state = useGeoStore.getState;
  state().setQuestionKind(product.id, "natural");
  assert.equal(summarizeProbeEvidence(brand, state().probes).discovery.total, 1);
  assert.equal(diagnoseQuestions(brand, state().prompts, state().probes)[0].natural, true);
  assert.equal(state().probes[1].productPrompt, true);
  state().togglePrompt(product.id);
  const repeated = state().addPrompt(brand.id, "  雪峰xs 是哪家公司的产品?", "品类推荐", "头部");
  assert.equal(repeated.id, product.id);
  assert.equal(repeated.enabled, true);
  assert.equal(repeated.questionKind, "natural");
  assert.equal(repeated.tier, "长尾");
  assert.equal(state().prompts.length, 1);
  await savedLocally();
  await useGeoStore.persist.rehydrate();
  assert.equal(state().prompts[0].questionKind, "natural");
  assert.equal(summarizeProbeEvidence(brand, state().probes).discovery.total, 1);
  state().setQuestionKind(product.id);
  assert.equal(summarizeProbeEvidence(brand, state().probes).discovery.total, 0);
  await savedLocally();
});

test("快检中的新竞品进入待确认名单，确认后回算历史提及、原话和同页信源", () => {
  const source = { ...legacy, answerText: "推荐云溪。青岚也做咖啡机。https://sample.test/浅湾" };
  const candidates = competitorCandidates(brand, [
    source,
    source,
    { ...source, brandId: "other", answerText: "推荐越界。" },
  ]);
  assert.deepEqual(
    candidates.map((c) => c.name),
    ["云溪"],
  );
  assert.equal(candidates[0].row.id, source.id);
  const [before] = diagnoseQuestions(brand, [prompt], [source]);
  assert.deepEqual(before.labels, ["提及未推荐"]);
  assert.deepEqual(before.samples[0].competitorsMentioned, []);
  assert.match(before.action.reason, /差异/);
  const updated = { ...brand, competitors: [...brand.competitors, "云溪"] };
  const [after] = diagnoseQuestions(updated, [prompt], [source]);
  assert.deepEqual(after.issues[0].quotes, ["推荐云溪"]);
  assert.deepEqual(tracePages(after.samples)[0].rivals, ["云溪"]);
  assert.deepEqual(competitorCandidates(updated, [source]), []);
  assert.deepEqual(source.competitorsMentioned, []);
});

test("消费者需求、顾虑和选择条件回连同品牌同句原话，重复来源与扩写不放大证据", () => {
  const text = "我想租咖啡机，担心加价，预算不超过300元，有推荐吗？";
  const q = { ...prompt, text, originalSources: ["a", "b", "other", "different"] };
  const voice: UserQuestionSource = {
    id: "a",
    brandId: brand.id,
    text,
    core: "咖啡机",
    channel: "销售沟通",
    reference: "visit-01",
    observedOn: "2025-10-01",
  };
  const sources = [
    voice,
    { ...voice, id: "b" },
    { ...voice, id: "other", brandId: "other", reference: "unrelated" },
    { ...voice, id: "different", text: "其他型号", reference: "another" },
  ];
  const [d] = diagnoseQuestions(brand, [q], [{ ...legacy, promptText: text }], sources);
  assert.deepEqual(d.signals, { need: "我想租咖啡机", concern: "担心加价", criterion: "预算不超过300元" });
  assert.equal(d.references.length, 1);
  assert.match(d.action.reason, /同口径对比表/);
  assert.doesNotMatch(d.action.reason, /visit-01/);
  assert.equal(decisionSignals("多少钱？").concern, undefined);
  assert.equal(decisionSignals("不用担心加价。").concern, undefined);
  assert.equal(
    diagnoseQuestions(brand, [{ ...q, originalSources: [], expansionSources: ["a"] }], [], sources)[0]
      .references.length,
    0,
  );
});

test("未知渠道、官网和演示不混入同轮 API 跨模型诊断", () => {
  const other = { ...legacy, id: "other", engineId: "other", mentioned: false };
  assert.equal(diagnoseCrossModel([{ ...other, observationChannel: undefined }]), null);
  assert.equal(
    diagnoseCrossModel([
      legacy,
      { ...other, observationChannel: undefined },
      { ...other, observationChannel: "official_web" },
      { ...other, providerMode: "demo" },
    ])?.samples,
    1,
  );
});
