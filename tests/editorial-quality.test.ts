import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { brand, jsonPost, localWorkspace } from "./fixtures";
import { reviewDraft } from "../src/lib/geo/publication";
import type { BrandProfile } from "../src/types/geo";

const dir = mkdtempSync(join(tmpdir(), "flygeo-editorial-"));
process.env.FLYGEO_BUSINESS_DB = join(dir, "test.sqlite");
localWorkspace();
after(() => rmSync(dir, { recursive: true, force: true }));

const date = "2026-12-01T00:00:00Z";
const profile: BrandProfile = {
  ...brand, market: "domestic", identity: "service_provider", createdAt: date, updatedAt: date,
  summary: "门店可以到店看样。不支持免费试用。不承诺无条件退款。",
  factCard: {
    definition: "", advantages: "", suitableFor: "", notSuitableFor: "", updatedAt: date,
    keyNumbers: [{ id: "1", label: "起步价", value: "180元", source: "上海价目表第2行", asOf: "2026-12" }],
    forbiddenWords: ["超时必赔"],
  },
  archive: {
    products: [], people: [], credentials: [], cases: [],
    faqs: [{ id: "q", question: "刻字费是30元吗？", answer: "请向门店询问当期收费。" }],
  },
};

async function generate(t: TestContext, output: string, extraNotes = "") {
  const { POST } = await import("../src/app/api/geo/content/route");
  const undici: typeof import("undici") = require("undici");
  const request = t.mock.method(undici, "fetch", async () =>
    new undici.Response(JSON.stringify({ choices: [{ message: { content: output } }] })));
  const response = await POST(jsonPost("/api/geo/content", {
    brand: profile, targetPrompt: "上海门店如何收费？", platform: "知乎深度评测", extraNotes,
    primaryEngine: { id: "fixture", model: "sample", name: "sample", enabled: true, apiKey: "fixture",
      protocol: "openai-compat", baseUrl: "https://model.example/v1" },
  }));
  assert.equal(request.mock.callCount(), 1);
  assert.equal(response.status, 200);
  return response.json();
}

test("起步价不能用作押金，档案提问中的金额不构成报价", async t => {
  const draft = await generate(t,
    "# 押金180元\n起步价为 180 元（来源：上海价目表第2行，2026-12）。押金180元。刻字费是30元。请先看样。");
  assert.doesNotMatch(draft.title + draft.content, /押金180元|刻字费是30元/);
  assert.match(draft.content, /起步价为 180 元（来源：上海价目表第2行，2026-12）。请先看样。/);
  assert.deepEqual(draft.factCardHits, ["起步价：180元"]);
  assert.match(draft.complianceIssues.join(" "), /价格|报价/);
});

test("否定条款、禁用词和档案问题不能反向授权生成服务承诺", async t => {
  const draft = await generate(t,
    "# 超时必赔\n支持免费试用。无条件退款。可刻字。门店可以到店看样。");
  assert.doesNotMatch(draft.title + draft.content, /试用|退款|必赔|可刻字/);
  assert.match(draft.content, /到店看样/);
  assert.match(draft.complianceIssues.join(" "), /已移除/);
});

test("保留编辑提供的有效服务条款、费用和询问建议", async t => {
  const draft = await generate(t,
    "# 条款说明\n支持免费试用。白色款支持免费试用。配送费20元。请先向门店确认是否支持刻字。",
    "白色款支持免费试用。配送费20元。来源：门店服务细则，2026-12");
  assert.equal(draft.content, "白色款支持免费试用。配送费20元。请先向门店确认是否支持刻字。");
});

test("同句多个价格逐项核对，新增计价单位在撰稿和改稿时均不算匹配", async t => {
  const draft = await generate(t, "# 费用说明\n起步价180元，另收押金180元。起步价180元/人。请先确认计费单位。");
  assert.equal(draft.content, "请先确认计费单位。");
  assert.deepEqual(draft.factCardHits, []);
  const edited = reviewDraft("费用说明", "起步价180元/人。", profile);
  assert.deepEqual(edited.factCardHits, []);
  assert.match(edited.complianceIssues.join(" "), /起步价.*单位/);
});

test("同价也不能替换事实卡标注的出处或月份", async t => {
  const draft = await generate(t, "# 费用说明\n起步价180元（来源：虚构报道，2026-12）。起步价180元（来源：上海价目表第2行，2027-02）。起步价180元（来源：上海价目表第2行，2026-12）。");
  assert.equal(draft.content, "起步价180元（来源：上海价目表第2行，2026-12）。");
  assert.match(draft.complianceIssues.join(" "), /出处|月份/);
  const edited = reviewDraft("费用说明", "起步价180元（来源：上海价目表第2行，2027-02）。", profile);
  assert.deepEqual(edited.factCardHits, []);
  assert.match(edited.complianceIssues.join(" "), /出处/);
});
