import assert from "node:assert/strict";
import test from "node:test";
import fixture from "../docs/flygeo/acceptance.json";
import { analyzeProbeAnswer, effectiveProbe } from "../src/lib/geo/analyzeAnswer";
import { summarizeProbeEvidence } from "../src/lib/geo/measurements";
import { decisionQuotes, inspectQuickAnswer } from "../src/lib/geo/quickCheck";
import type { BrandProfile, ProbeResult } from "../src/types/geo";

const brand = fixture.brand as BrandProfile;
const sample = fixture.probes[1] as ProbeResult;

test("推荐位次只属于编号对应的主张，其他品牌的序号和预算小数不能借给后文", () => {
  for (const text of [
    "1. 浅湾，价格偏高，我推荐青岚。",
    "1. 浅湾。推荐青岚。",
    "1.5 万以内，我推荐青岚。",
    "1. I recommend Bay. I recommend Qinglan.",
  ]) {
    const answer = analyzeProbeAnswer(text, brand);
    assert.equal(answer.recommendation, "明确推荐", text);
    assert.equal(answer.listPosition, null, text);
    assert.equal(answer.rank, null, text);
    const reviewed: ProbeResult = {
      ...sample, answerText: text, humanReview: { verdict: "correct_recommend", reviewedAt: sample.createdAt, note: "" },
    };
    assert.equal(effectiveProbe(reviewed, brand).rank, null, text);
  }
  assert.equal(analyzeProbeAnswer("1. 青岚。首选青岚。", brand).rank, null);
  assert.equal(analyzeProbeAnswer("1. 推荐浅湾。2. 推荐青岚。", brand).rank, 2);
  assert.equal(analyzeProbeAnswer("1. I recommend Bay. 2. I recommend Qinglan.", brand).rank, 2);
});

test("带来源尾注和醒目标记的明确推荐保留原位次，提及或反问不给品牌增加正面口碑", () => {
  for (const text of [
    "2. **首选：青岚**。",
    "2. **青岚** — 首选，适合小团队。",
    "2. **Qinglan** — Highly recommended.[1]",
    "2. Qinglan is recommended [1].",
    "2. Qinglan is recommended [web:7].",
    "2. 青岚值得推荐[ref_12]。",
    "2. I recommend Qinglan.",
  ]) {
    const result = analyzeProbeAnswer(text, brand);
    assert.equal(result.rank, 2, text);
    assert.equal(result.sentiment, "positive", text);
  }
  for (const text of ["青岚也做咖啡机，我推荐浅湾。", "是否推荐青岚？", "1. 推荐青岚的替代品。"]) {
    const result = analyzeProbeAnswer(text, brand);
    assert.equal(result.sentiment, "neutral", text);
    assert.equal(result.rank, null, text);
  }
  assert.equal(analyzeProbeAnswer("青岚口碑好，我推荐浅湾。", brand).sentiment, "positive");
  assert.equal(analyzeProbeAnswer("我推荐青岚，但有投诉。", brand).sentiment, "neutral");
  assert.deepEqual(decisionQuotes("Qinglan makes coffee machines.\nI recommend Qinglan.", "Qinglan"), ["I recommend Qinglan."]);
});

test("中英文快检、正式探测和旧回答回算共用推荐证据，保留可见链接文字和原引用", () => {
  const url = "https://coffee.example/brand";
  const cases = [
    ["青岚", `3. 我推荐**[青岚](${url})**，有同类案例。`, "明确推荐", 3],
    ["Qinglan", `2. I highly recommend [Qinglan](${url}).`, "明确推荐", 2],
    ["Qinglan", "1. Qinglan is highly recommended.", "明确推荐", 1],
    ["Qinglan", "1. I don’t recommend Qinglan.", "明确不推荐", null],
    ["青岚", "1. 不推荐购买青岚。", "明确不推荐", null],
    ["Qinglan", "1. I recommend Qinglan alternatives.", "待判断", null],
    ["Qinglan", "1. We recommend Qinglan’s competitors.", "待判断", null],
    ["Qinglan", "1. I recommend Qinglan if you have space.", "待判断", null],
    ["Qinglan", "1. If you have space, I recommend Qinglan.", "待判断", null],
    ["Qinglan", "1. We recommend Qinglan, but only if you have space.", "待判断", null],
    ["青岚", "1. 推荐青岚，但仅限售后能覆盖的地区。", "待判断", null],
    ["Qinglan", "1. I recommend [Bay](https://coffee.example/Qinglan).", "未提及", null],
  ] as const;
  const rows = cases.map(([name, text, verdict, rank], i) => {
    const answer = analyzeProbeAnswer(text, brand);
    const row = { ...sample, id: String(i), sampleIndex: i + 1, answerText: text };
    assert.equal(inspectQuickAnswer(text, name).verdict, verdict, text);
    assert.equal(answer.recommendation, verdict, text);
    assert.equal(answer.rank, rank, text);
    if (text.includes(url)) assert.deepEqual(answer.citations, [url]);
    assert.equal(effectiveProbe(row, brand).recommendation, verdict, text);
    assert.equal(effectiveProbe(row, brand).rank, rank, text);
    return row;
  });
  assert.deepEqual(summarizeProbeEvidence(brand, rows).discovery, {
    total: cases.length, hits: cases.length - 1, recommended: 3, ranked: 3,
  });
});
