import assert from "node:assert/strict";
import { test } from "node:test";
import fixture from "../docs/flygeo/acceptance.json";
import { analyzeProbeAnswer, competitorCandidates, effectiveProbe, toolEvidence } from "../src/lib/geo/analyzeAnswer";
import { decisionQuotes, inspectQuickAnswer } from "../src/lib/geo/quickCheck";
import { diagnoseQuestions, editorialEvidence } from "../src/lib/geo/opportunities";
import type { BrandProfile, MonitorPrompt, ProbeResult } from "../src/types/geo";

const brand = { ...fixture.brand, competitors: ["浅湾", "西舟"] } as BrandProfile;
const prompt = fixture.prompts[0] as MonitorPrompt;
const sample = (answerText: string) => ({ ...fixture.probes[1], answerText }) as ProbeResult;

test("撤回推荐只影响相邻主张，不让别的品牌或第三方意见改写当前品牌的态度", () => {
  for (const [text, verdict] of [
    ["我推荐青岚，不过暂不建议购买。", "待判断"],
    ["我推荐青岚，不过我不会买它。", "待判断"],
    ["推荐青岚，但不建议现在入手。", "待判断"],
    ["推荐青岚，不过不适合新手。", "待判断"],
    ["推荐青岚，不过不推荐购买。", "待判断"],
    ["我推荐青岚。浅湾原本不错，但不建议买。", "明确推荐"],
    ["我推荐青岚，但不要买浅湾。", "明确推荐"],
    ["青岚不推荐浅湾。", "待判断"],
    ["青岚：强烈不推荐。", "明确不推荐"],
    ["不推荐浅湾而是推荐青岚。", "明确推荐"],
    ["首选浅湾，不过推荐青岚。", "明确推荐"],
  ] as const) {
    assert.equal(inspectQuickAnswer(text, brand.name).verdict, verdict, text);
    assert.equal(analyzeProbeAnswer(text, brand).recommendation, verdict, text);
    assert.equal(effectiveProbe(sample(text), brand).recommendation, verdict, text);
  }
  for (const text of ["青岚没有明显优势。", "青岚未必可靠。", "青岚口碑好吗？"]) {
    assert.equal(analyzeProbeAnswer(text, brand).sentiment, "neutral", text);
  }
  assert.equal(analyzeProbeAnswer("青岚口碑好吗？青岚非常可靠。", brand).sentiment, "positive");
});

test("引用列表中的推荐标题不能造成提及、候选或证据原话，原始链接与正文内明确推荐保留", () => {
  const url = "https://example.test/guide";
  for (const heading of ["## **参考资料**：", "来源：", "Sources:", "参考来源：推荐青岚。"]) {
    const text = "推荐浅湾。\n" + heading + (heading.endsWith("。") ? " " + url : "\n1. 推荐[青岚](" + url + ")。\n推荐云溪。");
    const result = analyzeProbeAnswer(text, brand);
    assert.equal(result.recommendation, "未提及", text);
    assert.deepEqual(result.competitorsMentioned, ["浅湾"]);
    assert.deepEqual(result.citations, [url]);
    assert.deepEqual(inspectQuickAnswer(text, brand.name), { verdict: "未提及", others: ["浅湾"] });
    assert.deepEqual(decisionQuotes(text, brand.name), []);
    assert.deepEqual(competitorCandidates(brand, [sample(text)]), []);
  }
  assert.equal(analyzeProbeAnswer("推荐[青岚](" + url + ")。", brand).recommendation, "明确推荐");
  const inline = "1. 推荐浅湾。\n来源：" + url + "\n2. 推荐青岚。";
  assert.equal(analyzeProbeAnswer(inline, brand).rank, 2);
  assert.equal(inspectQuickAnswer(inline, brand.name).verdict, "明确推荐");
});

test("转折前的本品功能不能归给转折后的竞品，有明确理由才生成对应补证维度", () => {
  for (const [ending, expected] of [["。", undefined], ["，因为它支持批量套图。", "批量制作"]] as const) {
    const row = sample("青岚适合做字幕，但我推荐浅湾" + ending);
    const [entry] = editorialEvidence(brand, prompt.text, [row]);
    assert.equal(entry.name, "浅湾");
    assert.equal(entry.attitude, "明确推荐");
    assert.equal(entry.check?.split(" · ")[0], expected ?? "适用条件");
    const [gap] = diagnoseQuestions(brand, [prompt], [row])[0].rivalGaps;
    assert.equal(gap.topic, expected);
    assert.match(gap.quote, /青岚.*推荐浅湾/);
  }
});

test("分行表格里的否定理由不能升级为推荐，下一行的有效选择仍可提取", () => {
  const table = "制作环节\n推荐工具\n用途\n创意剪辑\n浅湾\n不推荐使用\n脚本\n西舟\n整理分镜";
  assert.deepEqual(toolEvidence(table, brand).map(e => [e.name, e.attitude]), [
    ["浅湾", "仅提及"], ["西舟", "条件推荐"],
  ]);
  assert.deepEqual(inspectQuickAnswer(table, brand.name).others, []);
  const row = sample("推荐先核对授权。\n1.先试做样片。\n2.再核对交付清单。\n推荐新手先试用。推荐云溪。");
  assert.deepEqual(competitorCandidates(brand, [row]).map(e => e.name), ["云溪"]);
});
