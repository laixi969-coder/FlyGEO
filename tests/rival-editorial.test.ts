import assert from "node:assert/strict";
import { test } from "node:test";
import fixture from "../docs/flygeo/acceptance.json";
import { analyzeProbeAnswer, competitorCandidates, toolEvidence } from "../src/lib/geo/analyzeAnswer";
import { diagnoseQuestions, editorialBrief, editorialEvidence } from "../src/lib/geo/opportunities";
import type { BrandProfile, ProbeResult, MonitorPrompt } from "../src/types/geo";

const brand = { ...fixture.brand, competitors: ["浅湾", "西舟"] } as BrandProfile;
const prompt = fixture.prompts[0] as MonitorPrompt;
const probe = {
  ...fixture.probes[1],
  answerText: "浅湾：海报与模板\n优先推荐\n西舟：剪辑\n字幕编辑",
} as ProbeResult;
const collect = (row: ProbeResult) => editorialEvidence(brand, prompt.text, [row]);

test("分行标签只关联对应条目，候选工具不自动成为竞品", () => {
  const entries = collect(probe);
  assert.deepEqual(
    entries.map((e) => [e.name, e.attitude]),
    [
      ["浅湾", "明确推荐"],
      ["西舟", "仅提及"],
    ],
  );
  assert.equal(analyzeProbeAnswer(probe.answerText, { name: "浅湾" }).recommendation, "明确推荐");
  assert.equal(entries[0].quote, "浅湾:海报与模板\n优先推荐");
  const other = { ...brand, competitors: [] };
  assert.deepEqual(
    competitorCandidates(other, [probe]).map((s) => s.name),
    ["浅湾"],
  );
  assert.equal(editorialEvidence(other, prompt.text, [probe])[0].tracked, false);
  assert.equal(diagnoseQuestions(other, [prompt], [probe])[0].rivalGaps.length, 0);
  assert.deepEqual(other.competitors, []);
  assert.equal(collect({ ...probe, answerText: "浅湾\n推荐\n西舟" })[0].attitude, "仅提及");
});

test("特定场景与分列工具表只作条件推荐，理由不跨条目、否定或反问", () => {
  const table = "制作环节\n推荐工具\n用途\n广告口播\nNorth Bay（浅湾）\n中文配音\n剪辑\n西舟\n字幕合成";
  const listed = toolEvidence(table, brand, false);
  assert.deepEqual(
    listed.map((s) => s.attitude),
    ["条件推荐", "条件推荐"],
  );
  assert.match(listed[0].quote, /中文配音/);
  assert.doesNotMatch(listed[0].quote, /西舟/);
  const scoped = "浅湾\n批量套图首选\n适合：制作海报\n优势：批量换图\n西舟\n优势：支持中文配音";
  const first = collect({ ...probe, answerText: scoped })[0];
  assert.equal(first.attitude, "条件推荐");
  assert.equal(first.reason, "优势:批量换图");
  assert.equal(editorialBrief([first], first.check!), "批量制作");
  for (const [answerText, expected] of [
    ["如果预算足够，推荐浅湾。", "条件推荐"],
    ["因此，追求视觉统一，首选浅湾。", "条件推荐"],
    ["不推荐浅湾。", "明确不推荐"],
    ["真的推荐浅湾吗？", "待判断"],
    ["浅湾：适合做海报。", "仅提及"],
  ]) {
    const row = { ...probe, answerText };
    assert.equal(collect(row)[0].attitude, expected);
    assert.equal(diagnoseQuestions(brand, [prompt], [row])[0].rivalGaps.length, 0);
  }
  const mixed = collect({ ...probe, answerText: "推荐浅湾，因为西舟售后较差。" });
  assert.equal(mixed[0].reason, undefined);
  assert.equal(editorialBrief(mixed, mixed[0].check!), "适用条件");
  assert.equal(collect({ ...probe, answerText: "如果看过浅湾，我推荐另一款。" })[0].attitude, "待判断");
  assert.equal(analyzeProbeAnswer("追求视觉统一，首选浅湾。", { name: "浅湾" }).recommendation, "待判断");
});

test("同问句按用户授权只发送静态核查维度，不带入原话、地址与竞品", () => {
  const row = {
    ...probe,
    answerText: "推荐浅湾，因为支持字幕配音，内部样本 789。",
    providerCitations: ["https://example.test/p"],
  };
  const [item] = collect(row);
  assert.equal(item.citation, "同答有平台引用");
  assert.equal(editorialBrief([item], ""), "");
  assert.equal(editorialBrief([item], item.check!), "字幕与配音");
  assert.equal(editorialBrief([item], item.quote), "");
  assert.equal(editorialBrief([], item.check!), "");
  assert.doesNotMatch(
    editorialBrief([item], item.check!, "浅湾售后页面 https://example.test"),
    /浅湾|支持|789|example/,
  );
  assert.equal(
    collect({ ...row, providerCitations: [], citations: ["https://example.test/p"] })[0].citation,
    "仅有回答链接",
  );
  assert.equal(
    collect({
      ...row,
      observationChannel: "official_web",
      engineId: "web/openai",
      consumerPlatform: "openai",
      observationUrl: "https://chatgpt.com/c/synthetic",
      citations: [],
    })[0].citation,
    "未取得平台引用",
  );
  assert.equal(
    collect({ ...row, humanReview: { verdict: "incorrect_info", note: "错误", reviewedAt: row.createdAt } })[0]
      .check,
    undefined,
  );
  for (const change of [
    { brandId: "other" },
    { promptText: prompt.text + "变更" },
    { providerMode: "demo" as const },
    { observationChannel: undefined },
    { apiOrigin: "custom" as const },
  ])
    assert.equal(collect({ ...row, ...change }).length, 0);
});

test("分场景表格允许换行和空的延续单元格。正文域名及尾部参考工具页都不是推荐", () => {
  const row = {
    ...probe,
    answerText: [
      "任务类别\t推荐工具\t特点与适合场景\t难度",
      "视频剪辑",
      "短视频\t浅湾\t适合字幕与配音",
      "example.test.ai",
      "+1",
      "\t风帆\t处理分镜",
      "参考工具页面：",
      "推荐西舟。",
      "青岚：海报与模板",
      "优先推荐",
    ].join("\n"),
  };
  const result = collect(row);
  assert.deepEqual(
    result.map((s) => [s.name, s.attitude]),
    [
      ["浅湾", "条件推荐"],
      ["风帆", "条件推荐"],
    ],
  );
  const verdict = analyzeProbeAnswer(row.answerText, brand);
  assert.equal(verdict.mentioned, false);
  assert.deepEqual(verdict.competitorsMentioned, ["浅湾"]);
  assert.deepEqual(verdict.citations, ["https://example.test.ai"]);
  assert.equal(
    diagnoseQuestions(
      brand,
      [prompt],
      [{ ...row, competitorsMentioned: ["西舟"] }],
    )[0].samples[0].competitorsMentioned.includes("西舟"),
    false,
  );
});

test("并列工具、括号功能和场景限定选择都保留原句，不计作普遍推荐", () => {
  const profile = { ...brand, competitors: [] };
  const answerText = [
    "轻量工具",
    "枝叶设计 / Amber画布：非常适合做海报和图文。",
    "早春（AI 录音功能）：如果想在手机上给片子配音，可以直接导入文稿。",
    "工具名称\t核心优势\t使用条件",
    "Coast\t支持批量排版\t有尺寸限制",
    "SouthKit (南星)\t模板丰富\t需先上传图片",
    "Skybird\t多种字体\t免费试用",
    "www.paper.example.com",
    "选择建议：对于同一批素材需要跨尺寸复用的场景，Coast 和 SouthKit 是最合适的选择，它们可以保留整体风格。Skybird 作为补充。",
    "参考工具页面：",
    "Octave 和 Bookie 是最合适的选择。",
  ].join("\n");
  const entries = toolEvidence(answerText, profile);
  assert.deepEqual(
    entries.filter((r) => r.attitude === "条件推荐").map((r) => r.name),
    ["枝叶设计", "Amber画布", "早春", "Coast", "SouthKit"],
  );
  assert.deepEqual(
    entries.filter((r) => r.attitude === "仅提及").map((r) => r.name),
    ["Skybird"],
  );
  assert.equal(entries.length, 6);
  for (const r of entries.filter((r) => r.name === "Coast" || r.name === "SouthKit")) {
    assert.match(r.quote, /对于.*整体风格/);
    assert.doesNotMatch(r.quote, /Skybird|example/);
  }
  const tracked = { ...profile, competitors: entries.map((r) => r.name) };
  assert.equal(diagnoseQuestions(tracked, [prompt], [{ ...probe, answerText }])[0].rivalGaps.length, 0);
  assert.deepEqual(profile.competitors, []);
});

test("括号中示例是提及，工具版本、提示语及行内来源不能膨胀为推荐", () => {
  const profile = { ...brand, competitors: [] };
  const answerText = [
    "用春江（RiverEdit）新建项目。",
    "核查所用工具（如Silva, 远舟）的许可，详见 www.firm.example.com。",
    "选择条款清晰的工具（如远舟企业版、Silva付费版）。",
    "使用排版软件（例如千帆、帆布等，具体套餐以应用商店为准）。",
    "对于企业场景，Moon 与 Rose 是最合适的选择吗？",
    "对于学生场景，Frost 与 Field 并不是最合适的选择。",
  ].join("\n");
  const entries = toolEvidence(answerText, profile);
  assert.deepEqual(
    entries.map((r) => r.name),
    ["春江", "Silva", "远舟", "千帆", "帆布"],
  );
  assert.ok(entries.every((r) => r.attitude === "仅提及"));
});

test("诊断与编辑提示均不引用已被冲突新轮次取代的旧推荐", () => {
  const old = { ...probe, roundId: "old", sampleIndex: 1, createdAt: "2025-01-01" };
  const latest = { ...old, id: "latest", roundId: "new", createdAt: "2025-02-01" };
  const conflict = { ...latest, id: "other", answerText: "不推荐浅湾。" };
  assert.ok(collect(old).length);
  assert.equal(diagnoseQuestions(brand, [prompt], [old])[0].samples.length, 1);
  for (const rows of [[old, latest, conflict], [conflict, latest, old]]) {
    assert.deepEqual(editorialEvidence(brand, prompt.text, rows), []);
    assert.deepEqual(diagnoseQuestions(brand, [prompt], rows)[0].samples, []);
  }
});
