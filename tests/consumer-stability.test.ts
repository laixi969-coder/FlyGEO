import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConsumerStability } from "../src/components/effect/ConsumerStability";
import { consumerStability } from "../src/lib/geo/consumerStability";
import type { ProbeResult } from "../src/types/geo";

const context = { session: "guest" as const, region: "北京", mode: "联网" };
function sample(id: string, patch: Partial<ProbeResult> = {}): ProbeResult {
  return {
    id, brandId: "brand", promptId: "q", promptText: "如何选择办公咖啡机？",
    engineId: "web/openai", engineName: "ChatGPT", model: "合成模型", providerMode: "live",
    observationChannel: "official_web", consumerPlatform: "openai", observationDevice: "desktop",
    observationContext: context, observationUrl: "https://chatgpt.com/c/" + id,
    answerText: "推荐示例咖啡机", mentioned: true, recommendation: "明确推荐", rank: null,
    sentiment: "neutral", competitorsMentioned: [], citations: [], latencyMs: 0,
    createdAt: "2025-10-01T12:00:00Z", ...patch,
  };
}

test("相同条件累计推荐占比，人工复核优先，重放、API、模拟与其他品牌排除", () => {
  const first = sample("one1");
  const data = consumerStability("brand", [first, first,
    sample("copy", { observationUrl: first.observationUrl + "?utm_source=test" }),
    sample("api", { observationChannel: "api" }), sample("demo", { providerMode: "demo" }),
    sample("other", { brandId: "anonymous" }),
    sample("two2", { humanReview: { verdict: "incorrect_info", note: "", reviewedAt: first.createdAt } }),
    sample("three3", { recommendation: "提及" })]);
  assert.equal(data.duplicates, 2);
  assert.equal(data.groups.length, 1);
  assert.equal(data.repeated, 1);
  assert.equal(data.mixed, 1);
  const g = data.groups[0];
  assert.equal(g.status, "mixed");
  assert.equal(g.rate, 33.3);
  assert.equal(g.recommended, 1);
  assert.deepEqual(g.ids, ["one1", "two2", "three3"]);
  assert.doesNotMatch(JSON.stringify(data), /chatgpt.com/);
});

test("任一条件不同均单列，不以一次命中或一次未提及计算推荐占比", () => {
  const rows = [sample("base"), sample("other", { promptText: "另一原题" }),
    sample("gemi", { consumerPlatform: "gemini", observationUrl: "https://gemini.google.com/app/fixture" }),
    sample("app1", { observationChannel: "official_app" }),
    sample("user", { observationContext: { ...context, session: "signed_in" } }),
    sample("region", { observationContext: { ...context, region: "上海" } }),
    sample("mode", { observationContext: { ...context, mode: "深度思考" } }),
    sample("mobile", { observationDevice: "mobile" }),
    sample("model", { model: "不同模型", recommendation: "未提及" })];
  const data = consumerStability("brand", rows);
  assert.equal(data.singles, rows.length);
  assert.ok(data.groups.every(g => g.status === "single" && g.rate === null));
  assert.equal(data.groups.at(-1)?.recommended, 0);
});

test("相同未知条件不合并，登录拦截、缺凭据与有效单次分开", () => {
  const data = consumerStability("brand", [
    sample("valid"), sample("bad1", { observationUrl: undefined }),
    sample("bad2", { answerText: "请登录后重试。" }),
    sample("bad3", { observationUrl: "https://example.com/c/abcd" }),
    sample("none", { observationContext: undefined, observationDevice: undefined }),
    sample("auto", { model: "ChatGPT · 官网对话" }), sample("auto2", { model: "ChatGPT · 官网对话" }),
    sample("mode", { observationContext: { ...context, mode: "未记录" } }),
    sample("anonymous", { observationContext: { ...context, region: "未核实" } }),
    sample("pending", { recommendation: "待判断" }),
  ]);
  assert.equal(data.noEvidence, 3);
  assert.equal(data.unverified, 6);
  assert.equal(data.singles, 1);
  assert.equal(data.repeated, 0);
  assert.ok(data.groups.every(g => g.rate === null));
  assert.deepEqual(data.groups.find(g => g.ids.includes("none"))?.missing, ["登录状态", "地区", "模式", "设备"]);
});

test("应用截图去重，全部推荐与全部未明确推荐分开呈现，摘要不外传", () => {
  const app = (id: string, char: string) => sample(id, {
    observationChannel: "official_app", observationDevice: "mobile", observationUrl: undefined,
    observationContext: { ...context, proof: "sha256:" + char.repeat(64) },
  });
  const data = consumerStability("brand", [app("one1", "a"), app("copy", "a"), app("two2", "b"),
    sample("web1", { recommendation: "提及" }), sample("web2", { recommendation: "明确不推荐" })]);
  assert.equal(data.duplicates, 1);
  assert.equal(data.repeated, 2);
  assert.equal(data.mixed, 0);
  assert.deepEqual(data.groups.map(g => [g.channel, g.status, g.rate]),
    [["official_app", "consistent", 100], ["official_web", "consistent", 0]]);
  assert.doesNotMatch(JSON.stringify(data), /sha256/);
});

test("效果页显示人工结论及原文入口，保留缺证记录，隐藏会话链接和复核备注", () => {
  const time = "2025-10-01T12:00:00Z";
  const html = renderToStaticMarkup(createElement(ConsumerStability, {
    brand: {
      id: "brand", name: "示例", aliases: [], market: "domestic", identity: "brand_owner",
      region: "北京", categories: [], website: "", summary: "", competitors: [], sources: [],
      createdAt: time, updatedAt: time,
    },
    samples: [
      sample("one1", { humanReview: { verdict: "correct_recommend", reviewedAt: time, note: "内部复核" } }),
      sample("two2", { humanReview: { verdict: "incorrect_info", reviewedAt: time, note: "" } }),
      sample("none", { observationUrl: undefined }),
    ],
  }));
  assert.match(html, /明确推荐 1\/2（50%）/);
  assert.match(html, /href="\/probes#answer-two2"[^>]*>样本 2 · 信息有误/);
  assert.match(html, /证据不足 1 条/);
  assert.doesNotMatch(html, /chatgpt.com|内部复核/);
});
