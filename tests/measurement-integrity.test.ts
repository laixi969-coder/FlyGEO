import assert from "node:assert/strict";
import { test } from "node:test";
import fixture from "../docs/flygeo/acceptance.json";
import { authorizedReport, forDelivery, makeClientReport, reportIndex, type DeliveryOptions } from "../src/lib/geo/clientReport";
import { consumerStability } from "../src/lib/geo/consumerStability";
import { latestModelBatches, liveAnswers, summarizeProbeEvidence } from "../src/lib/geo/measurements";
import { questionStability } from "../src/lib/geo/questionStability";
import type { ProbeRun } from "../src/lib/geo/probeRuns";
import type { BrandProfile, MonitorPrompt, ProbeResult } from "../src/types/geo";

const brand = fixture.brand as BrandProfile;
const prompts = fixture.prompts as MonitorPrompt[];
const first: ProbeResult = {
  ...(fixture.probes[1] as ProbeResult), connectionId: "deepseek", createdAt: "2025-01-01T10:00:00+08:00",
  sampleIndex: 1, promptProtocol: "q1", plannedPerPrompt: 1, protocolHash: "configured", retrievalMode: "web",
};
const second: ProbeResult = {
  ...first, id: "next", roundId: "r3", createdAt: "2025-01-01T03:00:00Z",
  answerText: "没有适合的选择。", recommendation: "未提及", mentioned: false,
};
const web: ProbeResult = {
  ...first, id: "web", observationChannel: "official_web", consumerPlatform: "openai",
  observationUrl: "https://chatgpt.com/c/privateSample", engineId: "web/openai", model: "示例模型",
  observationDevice: "desktop", observationContext: { session: "guest", region: "杭州", mode: "常规" },
};
const review = { verdict: "absent" as const, note: "", reviewedAt: "2025-01-01T04:00:00Z" };
const report = (rows: ProbeResult[]) => makeClientReport(brand, prompts, rows, [], [], ["deepseek", "openai"]);

test("按实际时刻选择最新 API 轮次，拒绝日历无效的备份日期，保留旧版纯日期", () => {
  const invalid = { ...first, id: "bad", roundId: "r4", createdAt: "2025-02-31" };
  const legacy = { ...first, id: "old", roundId: "r1", createdAt: "2024-12-31" };
  assert.deepEqual(latestModelBatches([first, second, invalid, legacy]).map(p => p.id), ["next"]);
  const data = report([first, second, invalid, legacy]);
  assert.equal(reportIndex(data).platforms[0].recommended, 0);
  assert.deepEqual(data.activity?.map(d => [d.day, d.total]), [["2024-12-31", 1], ["2025-01-01", 2]]);
});

test("相同 API 槽位只计一次，冲突原文剔除，不以更早的推荐补最新轮次", () => {
  const replay = { ...first, id: "copy" };
  assert.equal(summarizeProbeEvidence(brand, [first, replay]).discovery.total, 1);
  assert.equal(report([first, replay]).activity?.[0].total, 1);
  assert.equal(reportIndex(report([first, { ...replay, humanReview: review }])).platforms[0].recommended, 0);
  assert.equal(liveAnswers([first, { ...replay, sampleIndex: 2 }], brand.id).length, 2);
  const conflict = { ...second, id: "conflict", answerText: first.answerText };
  for (const rows of [[second, conflict], [conflict, second]]) {
    assert.deepEqual(liveAnswers(rows, brand.id), []);
    const data = report([first, ...rows]);
    assert.equal(reportIndex(data).platforms[0].natural, 0);
    assert.equal(data.activity?.[0].total, 1);
    const [trend] = questionStability(brand.id, [first, ...rows], [], []);
    assert.equal(trend.last.rate, null);
    assert.equal(trend.trend, null);
  }
});

test("同一会话跨设备和渠道重放只计一次，最新人工判定优先，同刻冲突留待核对", () => {
  const reviewed = { ...web, id: "reviewed", humanReview: review };
  const independent = { ...web, id: "other", observationUrl: "https://chatgpt.com/c/newSample" };
  const app: ProbeResult = { ...web, id: "app", observationChannel: "official_app", observationDevice: "mobile" };
  for (const rows of [[web, reviewed, app, independent], [independent, app, reviewed, web]]) {
    const platform = reportIndex(report(rows)).platforms[1];
    assert.deepEqual([platform.natural, platform.recommended], [2, 1]);
    const trend = consumerStability(brand.id, rows);
    assert.equal(trend.duplicates, 2);
    assert.equal(trend.groups[0].rate, 50);
  }
  const disputed = { ...web, id: "disputed", humanReview: { ...review, verdict: "correct_recommend" as const } };
  assert.equal(liveAnswers([reviewed, disputed], brand.id).length, 0);
  const later = { ...reviewed, id: "last", humanReview: { ...review, reviewedAt: "2025-01-01T04:01:00Z" } };
  assert.deepEqual(liveAnswers([reviewed, disputed, later], brand.id).map(p => p.id), ["last"]);
});

test("未授权会话时，正文、来源、备注和历史版本索引也不泄露会话，公开来源保留", () => {
  const secret = web.observationUrl + "?utm_source=privateTracking";
  const publicUrl = "https://news.example/article";
  const raw = report([first, { ...web, answerText: "参考 " + secret + "。", citations: [secret, publicUrl],
    humanReview: { ...review, verdict: "incorrect_info", note: "核查 chatgpt.com/c/privateSample" } }]);
  const options: DeliveryOptions = { issuer: "", consumer: true, originals: true, notes: true,
    conversations: false, platformIds: ["openai"] };
  const hidden = forDelivery(raw, options);
  assert.doesNotMatch(JSON.stringify(hidden), /privateSample|privateTracking|deepseek/);
  assert.deepEqual(hidden.questions[0].samples[0].links, [publicUrl]);
  const old = { ...raw, delivery: { ...options, mode: "fixed" as const, expires: 2000000000000 } };
  assert.doesNotMatch(JSON.stringify(authorizedReport(old)), /privateSample|privateTracking|deepseek/);
  assert.doesNotMatch(JSON.stringify(reportIndex(old)), /privateSample|privateTracking|deepseek/);
  const withConsent = forDelivery(raw, { ...options, conversations: true });
  assert.equal(withConsent.questions[0].samples[0].conversation, web.observationUrl);
  assert.doesNotMatch(JSON.stringify(withConsent), /privateTracking/);
  assert.doesNotMatch(JSON.stringify(forDelivery(raw, { ...options, originals: false, conversations: true })), /privateSample/);
});

test("不同连接、未知判定和错误计划不产生虚假下降，可比对照仍可计算", () => {
  const plan: ProbeRun = {
    brandId: brand.id, id: first.roundId!, protocol: "configured", at: first.createdAt, repeats: 1,
    prompts: [{ id: first.promptId, text: first.promptText }], targets: [{ id: "openai", model: "wrong" }],
    failed: [], attempts: [],
  };
  const compare = (change: Partial<ProbeResult>, plans: ProbeRun[] = []) =>
    questionStability(brand.id, [first, { ...second, ...change }], plans, [])[0];
  assert.equal(compare({}).trend, -100);
  assert.equal(compare({ connectionId: "openrouter" }).trend, null);
  assert.equal(compare({ recommendation: "待判断" }).last.rate, null);
  assert.equal(compare({ createdAt: "2025-01-01T02:00:00Z" }).trend, null);
  assert.equal(compare({}, [plan]).trend, null);
  assert.equal(compare({}, [{ ...plan, targets: [{ id: "deepseek", model: first.model }] }]).trend, -100);
  assert.equal(compare({ humanReview: { ...review, verdict: "correct_recommend" } }).trend, 0);
});

test("授权查看 ChatGPT 会话不开放其他平台，正文和来源中的显式端口与退出跳转均不可绕过", () => {
  const cross = "https://www.doubao.com/chat/otherSecret";
  const logout = cross + "?from_logout=1";
  const port = "https://chatgpt.com:443/c/ownSecret?utm_source=privateTracking";
  const links = [cross, logout, port, "https://www.doubao.com./%63hat/otherSecret"];
  const raw = report([{ ...web, answerText: links.join(" "), citations: links }]);
  const options: DeliveryOptions = { issuer: "", consumer: true, originals: true, conversations: false,
    notes: false, platformIds: ["openai"] };
  assert.doesNotMatch(JSON.stringify(forDelivery(raw, options)), /otherSecret|ownSecret|privateTracking/);
  const granted = forDelivery(raw, { ...options, conversations: true });
  assert.doesNotMatch(JSON.stringify(granted), /otherSecret|privateTracking/);
  assert.match(granted.questions[0].samples[0].answer, /https:\/\/chatgpt\.com\/c\/ownSecret/);
});
