import assert from "node:assert/strict";
import { test } from "node:test";
import fixture from "../docs/flygeo/acceptance.json";
import { analyzeProbeAnswer, effectiveProbe, rivalRecommendations } from "../src/lib/geo/analyzeAnswer";
import {
  consensus,
  parseBallots,
  reviewEntry,
  reviewLanguage,
  reviewSamples,
  scoreReviews,
  type Ballots,
} from "../src/lib/geo/answerReview";
import { diagnoseQuestions } from "../src/lib/geo/opportunities";
import { inspectQuickAnswer } from "../src/lib/geo/quickCheck";
import type { BrandProfile, MonitorPrompt, ProbeResult } from "../src/types/geo";

const brand: BrandProfile = {
  ...(fixture.brand as BrandProfile),
  website: "https://www.qinglan.example",
  competitors: ["浅湾", "青岚科技", "Bay"],
};
const prompt = fixture.prompts[0] as MonitorPrompt;
const row = fixture.probes[1] as ProbeResult;

test("同名片段和同句转折不会把竞品的推荐归到本品，矛盾或附条件的结论留待核验", () => {
  for (const [text, verdict, rival] of [
    ["1. 推荐青岚科技，售后清楚。", "未提及", "青岚科技"],
    ["推荐浅湾但不推荐青岚。", "明确不推荐", "浅湾"],
    ["1. 不推荐浅湾但推荐青岚。", "明确推荐", undefined],
    ["推荐青岚但不推荐浅湾。", "明确推荐", undefined],
    ["我推荐青岚但我不推荐青岚。", "待判断", undefined],
    ["我并非不推荐青岚。", "待判断", undefined],
    ["推荐青岚，前提是能确认安装。", "待判断", undefined],
    ["I recommend Bay but I do not recommend Qinglan.", "明确不推荐", "Bay"],
    ["I recommend Qinglan, provided that local support is available.", "待判断", undefined],
    ["I recommend Qinglan but I would not buy it.", "待判断", undefined],
    ["I would recommend Qinglan if the plan included repairs.", "待判断", undefined],
  ] as const) {
    const actual = effectiveProbe({ ...row, answerText: text }, brand);
    assert.equal(actual.recommendation, verdict, text);
    assert.equal(actual.rank, null, text);
    assert.deepEqual(
      rivalRecommendations(actual, brand).map((r) => r.name),
      rival ? [rival] : [],
      text,
    );
  }
  assert.deepEqual(
    analyzeProbeAnswer("推荐青岚科技。", { ...brand, name: "青岚科技", aliases: [], competitors: ["青岚"] })
      .competitorsMentioned,
    [],
  );
});

test("多语种明确推荐、否定和条件句在快检与正式探测一致", () => {
  for (const [language, yes, no, conditional] of [
    ["西班牙语", "Recomiendo Qinglan.", "No recomiendo Qinglan.", "Recomiendo Qinglan si ofrecen servicio."],
    ["葡萄牙语", "Recomendo Qinglan.", "Não recomendo Qinglan.", "Recomendo Qinglan desde que haja suporte."],
    ["法语", "Je recommande Qinglan.", "Je ne recommande pas Qinglan.", "Je recommande Qinglan si le prix baisse."],
    ["德语", "Ich empfehle Qinglan.", "Ich empfehle Qinglan nicht.", "Ich empfehle Qinglan, wenn es passt."],
    ["日语", "Qinglanをおすすめします。", "Qinglanをおすすめしません。", "Qinglanならおすすめします。"],
    ["韩语", "Qinglan을 추천합니다.", "Qinglan을 추천하지 않습니다.", "Qinglan은 조건이 맞을 경우 추천합니다."],
  ]) {
    assert.equal(reviewLanguage(yes), language);
    for (const [text, verdict] of [
      [yes, "明确推荐"],
      [no, "明确不推荐"],
      [conditional, "待判断"],
    ]) {
      assert.equal(inspectQuickAnswer(text, "Qinglan").verdict, verdict, text);
      assert.equal(analyzeProbeAnswer(text, brand).recommendation, verdict, text);
    }
  }
});

test("双人盲标保留分歧。不同入口、语言、品牌和正式核验互不污染", () => {
  const web: ProbeResult = {
    ...row,
    id: "web",
    engineId: "web/openai",
    consumerPlatform: "openai",
    observationUrl: "https://chatgpt.com/c/fixture-review",
    observationChannel: "official_web",
    domesticPlatform: undefined,
    answerText: "I recommend Qinglan.",
  };
  const samples = reviewSamples(brand, [
    row,
    { ...row, id: "absent", sampleIndex: 2, answerText: "仅推荐浅湾。" },
    web,
    { ...row, id: "wrong", sampleIndex: 3, humanReview: { verdict: "absent", note: "正式意见", reviewedAt: row.createdAt } },
    { ...row, id: "pending", sampleIndex: 4 },
    { ...row, id: "unknown", observationChannel: undefined },
    { ...row, id: "demo", providerMode: "demo" },
    { ...row, id: "foreign", brandId: "other" },
    row,
  ]);
  assert.equal(samples.length, 5);
  assert.equal(samples[3].prediction, "明确推荐");
  assert.match(reviewEntry(web), /官网/);
  assert.match(reviewEntry({ ...web, observationChannel: "official_app", consumerPlatform: "openai", engineId: "app/openai" }), /应用/);
  assert.equal(reviewEntry({ ...web, observationChannel: undefined }), "渠道未知");
  const v: Ballots = {
    [samples[0].key]: { first: "未提及", second: "未提及" },
    [samples[1].key]: { first: "明确推荐", second: "明确推荐" },
    [samples[2].key]: { first: "未提及", second: "明确推荐" },
    [samples[3].key]: { first: "待判断", second: "待判断" },
    [samples[4].key]: { first: "提及" },
  };
  assert.equal(consensus(v[samples[2].key]), undefined);
  assert.throws(() => parseBallots('{"x":{"first":"bad"}}'));
  assert.throws(() => parseBallots('{"x":{"decision":"提及"}}'));
  assert.deepEqual(parseBallots(JSON.stringify(v)), v);
  const [api, site] = scoreReviews(samples, v);
  assert.deepEqual([api.language, api.total, api.pending, api.skipped, api.scored], ["中文", 4, 1, 1, 2]);
  assert.deepEqual([api.mentionFP, api.mentionFN, api.recommendationFP, api.recommendationFN], [1, 1, 1, 1]);
  assert.deepEqual([site.language, site.scored, site.disputes], ["英语", 0, 1]);
  v[samples[2].key].decision = "明确推荐";
  assert.equal(scoreReviews(samples, v)[1].scored, 1);
});

test("竞品建议能回到原句、对应页面和待核的服务条款，未获推荐或无法识别入口时不夸大", () => {
  const link = "https://rival.example/services",
    own = "https://support.qinglan.example/claims";
  const input = {
    ...row,
    answerText: "推荐浅湾，因为售后上门覆盖本地。",
    providerCitations: [link],
    citations: [link, own],
  };
  const [result] = diagnoseQuestions(brand, [prompt], [input]);
  const [lead] = result.rivalGaps;
  assert.equal(lead.name, "浅湾");
  assert.equal(lead.quote, "推荐浅湾,因为售后上门覆盖本地");
  assert.equal(lead.source?.url, link);
  assert.equal(lead.source?.provider, true);
  assert.equal(lead.own?.provider, false);
  assert.equal(lead.topic, "服务与保障");
  assert.match(result.action.reason, /核对服务地区.*按原入口复测/);
  const cited = diagnoseQuestions(brand, [prompt], [{ ...input, providerCitations: [own] }])[0];
  assert.equal(cited.rivalGaps[0].evidence, "已引用官网");
  assert.match(cited.action.reason, /查已引用页/);
  for (const answerText of ["浅湾可了解。", "不推荐浅湾。", "如果支持上门，推荐浅湾。", "推荐青岚。推荐浅湾。"]) {
    assert.equal(diagnoseQuestions(brand, [prompt], [{ ...input, answerText }])[0].rivalGaps.length, 0, answerText);
  }
  assert.equal(
    diagnoseQuestions(brand, [prompt], [{ ...input, observationChannel: undefined }])[0].samples.length,
    0,
  );
});
