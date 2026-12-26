import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { comparisonIssue, verifyArticle } from "../src/lib/geo/verification";
import { handleProbe } from "../src/lib/server/probe";
import type { ProbeResult } from "../src/types/geo";
import { brand, jsonPost } from "./fixtures";

const question = "如何选择办公咖啡机？";
const page = "https://news.example/article";
const other = "https://guide.example/checklist";
const article = { brandId: brand.id, targetPrompt: question, publishedUrl: page, linkRecordedAt: "2025-01-01T00:00:00Z" };

async function probe(id: "claude" | "perplexity") {
  const engine = { ...DEFAULT_TEXT_ENGINES.find(e => e.id === id)!, apiKey: "fixture" };
  const response = await handleProbe(jsonPost("/api/geo/probe", {
    brand, mode: "live", engines: [engine], prompts: [{ id: "q1", text: question }],
  }));
  assert.equal(response.status, 200);
  return await response.json() as { results: ProbeResult[]; errors: { message: string }[] };
}

test("Claude 保留请求配置和实际响应模型，版本漂移时复测不可比", async t => {
  let model = "claude-fixture-a";
  t.mock.method(require("undici"), "fetch", async () => Response.json({
    model, stop_reason: "end_turn", content: [{ type: "text", text: "已完成的回答。" }],
  }));
  const before = await probe("claude");
  model = "claude-fixture-b";
  const after = await probe("claude");
  assert.equal(before.results[0].probeConfig?.model, after.results[0].probeConfig?.model);
  assert.equal(before.results[0].model, "claude-fixture-a");
  assert.equal(after.results[0].model, "claude-fixture-b");
  assert.match(comparisonIssue(before.results, after.results, true), /模型版本/);
});

test("截断或尚未完成的回答只计失败，不作为未提及或推荐样本", async t => {
  let reply: unknown;
  t.mock.method(require("undici"), "fetch", async () => Response.json(reply));
  for (const stop_reason of ["max_tokens", "model_context_window_exceeded", "pause_turn", "refusal"]) {
    reply = { stop_reason, content: [{ type: "text", text: "1. 推荐合成品牌" }] };
    const result = await probe("claude");
    assert.equal(result.results.length, 0, stop_reason);
    assert.equal(result.errors.length, 1);
  }
  reply = { status: "incomplete", output_text: "1. 推荐合成品牌 [1]", incomplete_details: { reason: "max_output_tokens" } };
  const result = await probe("perplexity");
  assert.equal(result.results.length, 0);
  assert.equal(result.errors.length, 1);
});

test("Perplexity 多轮检索按结果 ID 匹配两种标注，未引用结果和正文网址不授予引用", async t => {
  const printed = "https://plain.example/review";
  t.mock.method(require("undici"), "fetch", async () => Response.json({
    status: "completed", output: [
      { type: "search_results", results: [{ id: 3, url: "https://unused.example/" }, { id: 8, url: page }] },
      { type: "search_results", results: [{ id: 1, url: other }, { id: 2, url: "javascript:bad" }] },
      { type: "message", content: [{ type: "output_text", text: "参考 [web:8][1][1][2][99]。另见 " + printed, annotations: [] }] },
    ],
  }));
  const { results } = await probe("perplexity");
  assert.equal(results[0].searchEvidence, "confirmed");
  assert.deepEqual(new Set(results[0].providerCitations), new Set([page, other]));
  assert.deepEqual(new Set(results[0].citations), new Set([page, other, printed]));
  assert.equal(verifyArticle(article, [], results).evidence?.kind, "provider");
  assert.equal(verifyArticle({ ...article, publishedUrl: printed }, [], results).evidence?.kind, "link");
});

test("Perplexity 独立判定检索和引用，未实际检索、没有选中、编号冲突均不产生同页引用", async t => {
  let reply: unknown = { output_text: "参考 " + page };
  t.mock.method(require("undici"), "fetch", async () => Response.json(reply));
  const unsearched = await probe("perplexity");
  assert.equal(unsearched.results[0].searchEvidence, "not_observed");
  assert.equal(verifyArticle(article, [], unsearched.results).evidence?.kind, "link");
  for (const details of [
    { usage: { tool_calls_details: { search_web: { invocation: 1 } } } },
    { output: [{ type: "search_results", results: [{ id: 7, url: page }] }] },
    { output: [{ type: "search_results", results: [{ id: 1, url: page }, { id: 1, url: other }] }] },
  ]) {
    reply = { output_text: "参考 [1]", ...details };
    const { results } = await probe("perplexity");
    assert.equal(results[0].searchEvidence, "confirmed");
    assert.equal(verifyArticle(article, [], results).evidence?.kind, "none");
  }
});
