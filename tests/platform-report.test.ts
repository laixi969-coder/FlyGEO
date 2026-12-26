import assert from "node:assert/strict";
import { test } from "node:test";
import fixture from "../docs/flygeo/acceptance.json";
import type { BrandProfile, MonitorPrompt, ProbeResult } from "../src/types/geo";
import { coverageTotals, forDelivery, makeClientReport, reportIndex, type ReportPlatformId } from "../src/lib/geo/clientReport";
import { coverageTasksCsv, domesticCoverage, enabledQuestions } from "../src/lib/geo/domesticCoverage";

const brand = fixture.brand as BrandProfile;
const prompts = fixture.prompts as MonitorPrompt[];
const first = fixture.probes[1] as ProbeResult;
const other = fixture.probes[2] as ProbeResult;
const api = (id: string, model: string): ProbeResult => ({
  ...first, id, connectionId: id, engineId: id + "/" + model, model,
});
const unknown = { ...first, id: "old", observationChannel: undefined };
const masked = { issuer: "", originals: false, notes: false, conversations: false };

test("题库中重复启用的同题仅派一次，清单按目标份数移除达标入口且防止公式执行", () => {
  const original = prompts[0];
  const bank = [original, { ...original, id: "copy", text: " " + original.text }, { ...prompts[1], enabled: false }];
  assert.deepEqual(enabledQuestions(bank), [original]);
  const tasks = (n: number) => coverageTasksCsv(domesticCoverage(brand.id, bank, [first], n), n);
  assert.equal(tasks(1).split("\r\n").length, 7);
  assert.doesNotMatch(tasks(1), /DeepSeek/);
  assert.equal(tasks(3).split("\r\n").length, 8);
  assert.match(tasks(3), /DeepSeek,.*?,3,https:\/\/chat.deepseek.com/);
  const formula = domesticCoverage(brand.id, [{ text: "=42", enabled: true }], []);
  assert.match(coverageTasksCsv(formula, 1), /,'=42,1,/);
});

test("渠道未知的历史记录仍可查，不能填满待测任务或算作自然推荐", () => {
  const raw = makeClientReport(brand, prompts, [unknown, other]);
  assert.equal(raw.questions[0].samples[0].channel, "unknown");
  const counts = coverageTotals(raw.questions);
  const known = domesticCoverage(brand.id, prompts, [unknown, other]);
  assert.equal(counts.answered, known.reduce((sum, p) => sum + p.answeredQuestions, 0));
  assert.deepEqual(counts, { answered: 1, target: 14 });
  const index = reportIndex(raw);
  const ds = index.questions[0].platforms.find(p => p.id === "deepseek")!;
  assert.equal(ds.samples, 0);
  assert.equal(index.questions[0].observations.length, 1);
});

test("跨平台报表按选定范围计算，区分聚合路由、模型 API 与未知入口", () => {
  const platformIds: ReportPlatformId[] = ["deepseek", "openai", "gemini", "claude", "perplexity", "grok", "openrouter"];
  const probes = [first, other, unknown, api("openai", "gpt-4o"), api("gemini", "gemini-pro"),
    api("claude", "claude-sonnet"), api("perplexity", "sonar"), api("grok", "grok-4"),
    api("openrouter", "openai/gpt-4o"), api("ollama", "gpt-4o"), api("custom", "gpt-4o")];
  const raw = makeClientReport(brand, prompts, probes, [], [], platformIds);
  assert.deepEqual(coverageTotals(raw.questions, platformIds), { answered: 7, target: 14 });
  const data = forDelivery(raw, { ...masked, platformIds });
  assert.deepEqual([...new Set(data.questions[0].samples.map(s => s.platform))].sort(), [...platformIds].sort());
  assert.equal(data.questions[1].samples.length, 0);
  assert.doesNotMatch(JSON.stringify(data), /news\.example|推荐青岚|qwen-plus/);
  const index = reportIndex(data);
  assert.equal(index.questions[0].platforms.length, 7);
  assert.equal(index.questions[0].platforms.find(p => p.id === "deepseek")?.samples, 1);
  const legacy = forDelivery(raw, masked);
  assert.doesNotMatch(JSON.stringify(legacy), /openai|gemini|claude|perplexity|grok|openrouter/);
  assert.equal(legacy.questions[0].samples.length, 2);
  assert.equal(legacy.activity?.length, 1);
});

test("混合平台验收不因缩小分享范围而泄露原文或错误归功", () => {
  const raw = makeClientReport(brand, prompts, [first, api("openai", "gpt-4o")], [], [], ["deepseek", "openai"]);
  const [one, two] = raw.questions[0].samples;
  raw.questions[0].retests = [{ title:"示例稿", page:"https://news.example/a", date:first.createdAt,
    linked:true, reason:"", citation:"同页引用", before:[one,two],after:[one,two] }];
  const restricted = forDelivery(raw, { ...masked, retests:true, originals:true, platformIds:["deepseek"] });
  assert.doesNotMatch(JSON.stringify(restricted), /gpt-4o|openai|同页引用/);
  assert.equal(restricted.questions[0].retests?.length ?? 0, 0);
});

test("报表首屏排除点名、停用、未知渠道，计算自然提及与明确推荐时采用人工核验", () => {
  const candidate = { ...prompts[0], id: "off", text: "门店咖啡机选哪种？", enabled: false };
  const probes: ProbeResult[] = [
    first, unknown, { ...first, id: "q2", promptText: prompts[1].text },
    { ...first, id: "off", promptText: candidate.text },
    { ...first, id: "review", sampleIndex: 2, humanReview: {
      verdict: "mentioned_not_recommended", reviewedAt: first.createdAt, note: "internal" } },
    { ...first, id: "failed", answerText: "" },
    { ...first, id: "demo", providerMode: "demo" },
  ];
  const data = reportIndex(makeClientReport(brand, [...prompts, candidate], probes, [], [], ["deepseek"]));
  const [platform] = data.platforms;
  assert.deepEqual(data.coverage, { answered: 2, target: 2 });
  assert.deepEqual([platform.api, platform.natural, platform.mentions, platform.recommended], [3, 2, 2, 1]);
  assert.equal(data.questions[2].observations.length, 1);
});

test("营销报告不合并直连与聚合路由的同名模型，未知渠道不进入推荐分母", async () => {
  const { summarizeProbeEvidence } = await import("../src/lib/geo/measurements");
  const evidence = summarizeProbeEvidence(brand, [unknown, api("openai", "gpt-4o"), api("openrouter", "gpt-4o")]);
  assert.equal(evidence.discovery.total, 2);
  assert.deepEqual(evidence.models.map(m => m.connection).sort(), ["openai", "openrouter"]);
  assert.equal(evidence.unknownChannels, 1);
});

test("海外入口调用国内模型时，补测、覆盖与交付按同一入口归类", async () => {
  const { DEFAULT_TEXT_ENGINES } = await import("../src/data/engines");
  const { domesticRoutes } = await import("../src/lib/geo/domesticCoverage");
  const engines = DEFAULT_TEXT_ENGINES.filter(e => e.id === "perplexity" || e.id === "openrouter")
    .map(e => ({ ...e, enabledForProbe:true, apiKey:"fixture", model: e.id === "perplexity" ? "perplexity/glm-5.3-flash" : "deepseek/deepseek-chat" }));
  const probes = engines.map(e => api(e.id, e.model));
  assert.equal(domesticRoutes(engines, [], { openrouter:{ ids:["qwen/qwen-plus"] } }).size, 0);
  assert.equal(domesticCoverage(brand.id, prompts, probes).some(p => p.answeredQuestions), false);
  const index = reportIndex(makeClientReport(brand, prompts, probes, [], [], ["perplexity", "openrouter", "glm", "deepseek"]));
  assert.deepEqual(index.platforms.filter(p => p.answered).map(p => p.id), ["perplexity","openrouter"]);
});

test("自定义域名不会冒充槽位厂商，改连接后不沿用相同条件", async t => {
  const { DEFAULT_TEXT_ENGINES } = await import("../src/data/engines");
  const { handleProbe } = await import("../src/lib/server/probe");
  const { jsonPost } = await import("./fixtures");
  const { computeProtocolHash } = await import("../src/lib/geo/diagnostics");
  const preset = DEFAULT_TEXT_ENGINES.find(e => e.id === "openai")!;
  const engine = { ...preset, baseUrl:"https://proxy.example/v1", apiKey:"fixture", model:"gpt-4o" };
  t.mock.method(require("undici"), "fetch", async () => Response.json({
    model: "gpt-4o", choices: [{ message: { content: "推荐青岚。" }, finish_reason: "stop" }],
  }));
  const response = await handleProbe(jsonPost("/api/geo/probe", {
    brand, prompts:[prompts[0]], mode:"live", engines:[engine],
  }));
  const { results } = await response.json();
  assert.equal(results.length, 1);
  const report = makeClientReport(brand, prompts, results, [], [], ["openai"]);
  assert.equal(reportIndex(report).coverage.answered, 0);
  assert.doesNotMatch(JSON.stringify(results), /proxy\.example|apiKey/);
  assert.notEqual(results[0].protocolHash, computeProtocolHash({
    brand, prompts:[prompts[0]], engines:[{ ...preset, model:"gpt-4o" }], samplesPerPrompt:1,
  }));
});

test("只对已授权的启用问句分配纠错顺序，不泄露跟踪名单、隐藏原文或核验备注", () => {
  const profile = {...brand, website: "https://www.brand.test"};
  const linked = {...first, answerText:"青岚可提供资料。", providerCitations:["https://brand.test/faq"],citations:["https://brand.test/faq"]};
  const rival = {...api("openai","gpt-example"),answerText:"建议先核对预算。推荐浅湾，适合办公室。"};
  const wrong = {...api("gemini","gem-example"),answerText:"敏感的错误答案", humanReview:{verdict:"incorrect_info" as const,reviewedAt:first.createdAt,note:"私下核实"}};
  const ids:ReportPlatformId[] = ["deepseek","openai","gemini"];
  const raw = makeClientReport(profile,prompts,[linked,rival,wrong],[],[],ids);
  const view = (platformIds:ReportPlatformId[], originals=true) => reportIndex(forDelivery(raw,{...masked,platformIds,originals}));
  assert.equal(view(ids).priority?.kind, "error");
  assert.equal(view(["openai","deepseek"]).priority?.kind,"rival");
  assert.equal(view(["deepseek"]).priority?.kind,"official");
  assert.equal(view(ids,false).priority?.excerpt,"");
  assert.doesNotMatch(JSON.stringify(view(ids,false)),/浅湾|私下核实|敏感的错误答案/);
  assert.equal(view(["openai"],false).priority,undefined);
  raw.questions[0].enabled=false;
  assert.equal(view(ids).priority,undefined);
});
