import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POST } from "../src/app/api/check/route";
import { cases } from "../src/app/check/examples";
import { db, digest } from "../src/lib/business/database";
import { getLeads, updateLead } from "../src/lib/business/leads";
import { budgetUsed, runSlot } from "../src/lib/business/quickChecks";
import {
  decisionQuotes,
  inspectQuickAnswer,
  namesBrand,
  suggestQuestion,
  summarizeCheck,
} from "../src/lib/geo/quickCheck";

test("虚构示例覆盖三种初测结果，初测与复测的标注都能从回答原文得到", () => {
  assert.deepEqual(cases.map((c) => c.label), ["未提及", "提及未推荐", "明确推荐"]);
  for (const c of cases) {
    for (const [verdict, text] of [...c.before, ...c.after]) {
      assert.equal(inspectQuickAnswer(text, c.brand).verdict, verdict, text);
    }
    const initial = c.before.map(([verdict]) => verdict);
    assert.equal(
      c.label,
      initial.includes("明确推荐") ? "明确推荐" : initial.includes("提及") ? "提及未推荐" : "未提及",
    );
  }
});

test("自然提问：原文判读不把链接、排名或其他品牌的推荐算作本品牌推荐", () => {
  const parse = (text: string) => inspectQuickAnswer(text, "青岚");
  assert.equal(parse("https://example.test/青岚").verdict, "未提及");
  assert.equal(parse("1. **青岚**：服务商").verdict, "提及");
  assert.equal(parse("建议了解青岚，推荐森屿。").verdict, "提及");
  for (const text of ["推荐青岚。", "青岚是我的首选。", "青岚值得推荐。", "第一选择是青岚。"])
    assert.equal(parse(text).verdict, "明确推荐");
  for (const text of ["青岚不推荐。", "不推荐选择青岚。"]) assert.equal(parse(text).verdict, "明确不推荐");
  assert.equal(parse("如果有现成案例，推荐青岚。").verdict, "待判断");
  assert.deepEqual(decisionQuotes("青岚有案例。首选青岚。", "青岚"), ["首选青岚"]);
  assert.equal(parse("青岚不是我的首选。").verdict, "待判断");
  assert.equal(parse("青岚和森屿值得推荐。").verdict, "提及");
  assert.equal(parse("暂时无法推荐青岚。").verdict, "待判断");
  assert.equal(parse("不推荐青岚。").verdict, "明确不推荐");
  assert.deepEqual(parse("可以了解屿川和森屿。\n1. **青岚**\n2. 禾谷：服务").others, [
    "屿川",
    "森屿",
    "禾谷",
  ]);
  assert.equal(namesBrand("推荐办公室装修公司", ""), false);
  assert.equal(namesBrand("推荐办公室装修公司", "---"), false);
  assert.equal(namesBrand("青 岚怎么样", "青岚"), true);
  assert.equal(summarizeCheck([]).answers.length, 0);
});

test("访客快检：服务端选型、并发去重、失败重试、会话隔离、授权快照与额度", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "fg-quick-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.FLYGEO_BUSINESS_DB = join(dir, "db.sqlite");
  process.env.FLYGEO_CHECK_ENGINES = "";
  process.env.FLYGEO_CHECK_DAILY_CALLS = "3";
  process.env.DEEPSEEK_API_KEY = "mock-only";
  process.env.DOUBAO_ARK_API_KEY = "mock-only";
  const send = (body: object, cookie = "", origin = "http://localhost") =>
    POST(
      new Request("http://localhost/api/check", {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const init = await send({ action: "visit", source: "wechat" });
  const cookie = init.headers.get("set-cookie")!.split(";")[0];
  const { token, engines } = await init.json();
  const visitor = digest(cookie.split("=")[1]);
  const id = digest(token);
  const form = {
    action: "start",
    token,
    brand: "青岚",
    service: "办公室装修",
    region: "厦门",
    question: suggestQuestion("办公室装修", "厦门"),
  };
  assert.deepEqual(engines, []);
  assert.equal((await send(form, cookie)).status, 503);
  assert.equal((await send(form, cookie, "https://other.example")).status, 403);
  process.env.FLYGEO_CHECK_ENGINES = "deepseek,doubao,deepseek,ollama";
  assert.equal((await send({ ...form, question: "青 岚的服务怎么样？" }, cookie)).status, 400);
  assert.equal((await send(form)).status, 410);
  const report = await (await send({ ...form, engines: [{ id: "unknown" }] }, cookie)).json();
  assert.deepEqual(
    report.slots.map((s: { id: string }) => s.id),
    ["deepseek", "doubao"],
  );
  assert.equal((await send({ ...form, brand: "不同品牌" }, cookie)).status, 409);
  assert.equal((await send({ action: "answer", token, target: "other" }, cookie)).status, 400);
  let calls = 0;
  const mock = async ({ userPrompt }: { userPrompt: string }) => {
    assert.equal(userPrompt, form.question);
    calls++;
    return {
      text: "可以了解屿川和森屿。",
      model: "fake",
      citations: ["javascript:void(0)", "https://example.test/"],
      latencyMs: 1,
    };
  };
  const running = runSlot(id, visitor, "deepseek", false, mock);
  await assert.rejects(runSlot(id, visitor, "deepseek", false, mock), /仍在回答/);
  const second = runSlot(id, visitor, "doubao", false, async () => {
    throw Error("PRIVATE");
  });
  const [one, two] = await Promise.all([running, second]);
  assert.deepEqual(one.answer?.sources, ["https://example.test/"]);
  assert.equal(two.failed, true);
  assert.equal(summarizeCheck([one, two]).answers.length, 1);
  assert.doesNotMatch(JSON.stringify(two), /PRIVATE/);
  await runSlot(id, visitor, "deepseek", true, mock);
  assert.equal(calls, 1);
  await assert.rejects(runSlot(id, visitor, "doubao", false, mock), /已经处理/);
  await runSlot(id, visitor, "doubao", true, mock);
  assert.equal(budgetUsed(), 3);
  const other = await (await send({ action: "visit" }, cookie)).json();
  await send({ ...form, token: other.token }, cookie);
  await assert.rejects(runSlot(digest(other.token), visitor, "deepseek", false, mock), /额度已用完/);
  assert.equal(calls, 2);
  const read = await (await send({ action: "read", token }, cookie)).json();
  assert.equal(read.report.slots.filter((s: { answer: unknown }) => s.answer).length, 2);
  assert.equal(getLeads(0).total, 0);
  const contact = { action: "book", token, contact: "test@example.test", brand: "篡改", slots: [] };
  assert.equal((await send(contact, cookie)).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await send({ ...contact, consent: true }, cookie)).status, 200);
  assert.equal((await send({ action: "view", token }, cookie)).status, 200);
  for (const action of ["sample", "monitor", "imported", "share", "evidence", "evidence"])
    assert.equal((await send({ action, token }, cookie)).status, 200);
  const data = getLeads(0);
  const segment = data.segments.find((s) => s.source === "wechat")!;
  assert.equal(segment.entry, "首屏诊断");
  assert.equal(segment.available, 0); // no engine was available at entry
  assert.equal(data.channels.find((c) => c.source === "wechat")?.evidence, 1);
  assert.equal(data.channels.find((c) => c.source === "wechat")?.imported, 1);
  assert.equal(data.total, 1);
  const lead = data.leads[0];
  assert.equal(lead.report?.brand, "青岚");
  assert.equal(lead.report?.slots.length, 2);
  assert.equal(lead.source, "wechat");
  assert.equal(data.channels.find((c) => c.source === "wechat")?.viewed, 1);
  const saved = updateLead({ ...lead, status: "已成交", owner: "测试", note: "跟进" });
  assert.equal(saved.history.length, 1);
  assert.throws(() => updateLead(lead), /已更新/);
  assert.equal(getLeads(0, "已成交").channels.find((c) => c.source === "wechat")?.won, 1);
  assert.equal(getLeads(0, "新咨询").total, 0);
  assert.equal(db().prepare("SELECT COUNT(*) n FROM instant_reports").get()!.n, 0);
  assert.doesNotMatch(
    JSON.stringify(await (await send({ action: "read", token }, cookie)).json()),
    /test@example|mock-only/,
  );
});
