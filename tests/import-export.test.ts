import assert from "node:assert/strict";
import { test } from "node:test";
import { wordDocument, spreadsheet } from "./office-fixtures.cjs";
import { POST as intake } from "../src/app/api/geo/brand-intake/route";
import { POST as keywords } from "../src/app/api/geo/keyword-decompose/route";
import { generateBrandIntakeCsv } from "../src/lib/geo/brandIntakeTemplate";
import { csvCell, scriptSafeJson } from "../src/lib/geo/exportText";
import { classifyReferral, referralSnippet } from "../src/lib/geo/referrals";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { host, jsonPost, local, localWorkspace } from "./fixtures";

function upload(name: string, contents: Buffer) {
  const form = new FormData();
  form.set("file", new File([Uint8Array.from(contents)], name));
  form.set("useAi", "false");
  return new Request(local, { method: "POST", headers: { host, origin: local }, body: form });
}
test("both import APIs accept ordinary spreadsheets and reject oversized sheet bounds", async () => {
  localWorkspace();
  const sheet = spreadsheet('<row r="1"><c r="A1" t="inlineStr"><is><t>品牌名称</t></is></c><c r="B1" t="inlineStr"><is><t>合成品牌</t></is></c></row>');
  const response = await intake(upload("资料.xlsx", sheet));
  const result = await response.json();
  assert.equal(response.status, 200, result.error);
  assert.equal(result.intake.profile.name, "合成品牌");
  assert.equal((await keywords(upload("词表.xlsx", sheet))).status, 200);
  const outOfRange = spreadsheet('<row r="100001"/>');
  for (const handler of [intake, keywords]) assert.equal((await handler(upload("资料.xlsx", outOfRange))).status, 413);
});

test("Word import accepts native paragraphs and rejects unsupported document declarations", async () => {
  localWorkspace();
  const response = await intake(upload("资料.docx", wordDocument()));
  const result = await response.json();
  assert.equal(response.status, 200, result.error);
  assert.equal(result.intake.profile.name, "合成品牌");
  assert.equal((await intake(upload("资料.docx", wordDocument("<!DOCTYPE document>")))).status, 400);
  assert.equal((await keywords(upload("资料.xlsx", Buffer.from("not a workbook")))).status, 400);
});

test("opting out of AI keeps sparse intake text local even when an engine is supplied", async t => {
  localWorkspace();
  const transport = t.mock.method(require("undici"), "fetch", () => { throw new Error("unexpected outbound request"); });
  const response = await intake(jsonPost("/api/geo/brand-intake", {
    rawText: "这是一段用于测试的合成企业资料，内容没有使用标准字段。", useAi: false,
    primaryEngine: { ...DEFAULT_TEXT_ENGINES[0], apiKey: "fixture" },
  }));
  assert.equal((await response.json()).processorMode, "template");
  assert.equal(transport.mock.callCount(), 0);
});

test("exported cells stay literal and embedded metadata round-trips as data", () => {
  assert.equal(csvCell("普通名称"), "普通名称");
  assert.equal(csvCell('含,引"号'), '"含,引""号"');
  assert.equal(csvCell("   =1+2"), "'   =1+2");
  assert.equal(csvCell(-2), "-2");
  assert.ok(generateBrandIntakeCsv().startsWith("\uFEFF所属模块,字段名称"));
  const value = '品牌 </script> "A"';
  assert.deepEqual(JSON.parse(scriptSafeJson(JSON.stringify({ value }))), { value });
  const snippet = referralSnippet(value, "https://sample.example");
  assert.equal(snippet.match(/<\/script>/gi)?.length, 1);
  assert.ok(snippet.includes(scriptSafeJson(JSON.stringify(value))));
  assert.equal(classifyReferral("https://chat.deepseek.com/landing").sourceEngine, "DeepSeek");
  assert.equal(classifyReferral("https://site.example/about/deepseek.com").sourceEngine, "其他 AI");
});
