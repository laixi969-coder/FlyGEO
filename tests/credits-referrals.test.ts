import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brand, jsonPost, local } from "./fixtures";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { DEFAULT_CREDIT_COSTS } from "../src/data/pricing";
import { POST as probe } from "../src/app/api/geo/probe/route";
import { POST as content } from "../src/app/api/geo/content/route";
import { POST as mine } from "../src/app/api/geo/keyword-mining/route";
import { POST as report } from "../src/app/api/geo/marketing-report/route";
import { GET as readAccount } from "../src/app/api/v1/customer/[action]/route";
import { GET as stats, POST as beacon } from "../src/app/api/geo/referral/route";
import {
  changePasswordAsync,
  db,
  loginAsync,
  recordReceipt,
  storeCustomer,
  writeSetting,
} from "../src/lib/business/database";
import { reserveServerCredits, settleServerCredits } from "../src/lib/business/entitlements";
import { hostedSamples } from "../src/lib/geo/creditQuote";
import { referralDay } from "../src/lib/business/referrals";

const dir = mkdtempSync(join(tmpdir(), "flygeo-credits-"));
process.env.FLYGEO_BUSINESS_DB = join(dir, "test.sqlite");
process.env.FLYGEO_SILENT_LOGS = "1";
process.env.FLYGEO_ACCESS_MODE = "customers";
process.env.DEEPSEEK_API_KEY = "synthetic-server-key";
process.env.API_5118_KEY = "synthetic-5118-key";
after(() => rmSync(dir, { recursive: true, force: true }));

async function access(id: string) {
  const email = id + "@example.test",
    password = "synthetic-credentials-123";
  storeCustomer({
    id,
    email,
    companyName: id,
    createdAt: new Date().toISOString(),
    status: "active",
    credits: 100,
    planId: "cn-entry",
  });
  await changePasswordAsync(id, password);
  return async () => "flygeo_customer=" + (await loginAsync("customer", email, password));
}
async function account(cookie: string, page = 1) {
  const req = new Request(local + "/api/v1/customer/account?includeUsage=1&creditPage=" + page, {
    headers: { cookie },
  });
  const res = await readAccount(req, { params: Promise.resolve({ action: "account" }) });
  assert.equal(res.status, 200);
  return res.json();
}

test("客户可跨设备按回执核对平台预扣、部分退款、自有密钥、历史未知和重复请求", async (t) => {
  const signIn = await access("credit-buyer"),
    cookie = await signIn();
  const transport: typeof import("undici") = require("undici");
  const ds = { ...DEFAULT_TEXT_ENGINES.find((e) => e.id === "deepseek")!, apiKey: "" };
  const own = { ...ds, apiKey: "test-personal" };
  const prompts = [
    { id: "q1", text: "商用咖啡机怎么选？" },
    { id: "q2", text: "咖啡机如何对比？" },
  ];
  const body = { brand, mode: "live", prompts, engines: [ds] };
  let calls = 0;
  t.mock.method(transport, "fetch", async (url: string) => {
    calls++;
    if (calls === 2) return new transport.Response("", { status: 502 });
    return new transport.Response(
      JSON.stringify(
        String(url).includes("5118.com")
          ? { errcode: 0, data: [{ word: "咖啡机" }] }
          : {
              model: ds.model,
              choices: [{ message: { content: "推荐合成品牌。" } }],
              usage: { prompt_tokens: 10, completion_tokens: 4 },
            },
      ),
    );
  });
  const send = () => probe(jsonPost("/api/geo/probe", body, { cookie, "x-flygeo-operation": "unit-1" }));
  const responses = await Promise.all([send(), send()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.equal(calls, 2);
  const done = await responses.find((r) => r.ok)!.json();
  assert.deepEqual(done.creditReceipt, { id: done.usageReceipt.id, reserved: 10, refunded: 5, net: 5 });
  await settleServerCredits(done.creditReceipt.id, "credit-buyer", 1);
  assert.equal((await account(cookie)).credits, 95);
  const personal = await probe(jsonPost("/api/geo/probe", { ...body, engines: [own] }, { cookie }));
  assert.equal((await personal.json()).creditReceipt.net, 0);
  const mixed = { ...body, engines: [ds, own], samplesPerPrompt: 3, onlySlots: [2, 3, 6, 10, 11] };
  assert.equal(hostedSamples(mixed.engines, 2, 3, mixed.onlySlots), 2);
  const slots = await probe(jsonPost("/api/geo/probe", mixed, { cookie, "x-flygeo-credit-limit": "10" }));
  assert.equal((await slots.json()).creditReceipt.net, 10);
  writeSetting("creditCosts", { ...DEFAULT_CREDIT_COSTS, probePerCall: 12 });
  t.after(() => writeSetting("creditCosts", DEFAULT_CREDIT_COSTS));
  const changed = await probe(jsonPost("/api/geo/probe", body, { cookie, "x-flygeo-credit-limit": "10" }));
  assert.equal(changed.status, 409);
  const writing = await content(
    jsonPost(
      "/api/geo/content",
      { brand, targetPrompt: prompts[0].text, platform: "知乎深度评测", primaryEngine: ds },
      { cookie },
    ),
  );
  assert.equal((await writing.json()).creditReceipt.net, 20);
  const mining = await mine(
    jsonPost("/api/geo/keyword-mining", { brand, mode: "5118", seedKeyword: "咖啡机" }, { cookie }),
  );
  assert.equal((await mining.json()).creditReceipt.net, 8);
  recordReceipt({
    id: "pre-migration",
    feature: "probe",
    tenantId: "credit-buyer",
    at: 1,
    items: [{ kind: "model", provider: "old", model: "old", input: null, output: null }],
  });
  const { credits, creditStatement: ledger } = await account(await signIn());
  assert.equal(credits, 57);
  assert.equal(ledger.net, 43);
  assert.equal(ledger.refunded, 5);
  assert.equal(ledger.rows.find((r: { id: string }) => r.id === done.usageReceipt.id).price, 5);
  assert.equal(ledger.rows.find((r: { personal: number }) => r.personal === 2).net, 0);
  assert.equal(ledger.rows.at(-1).net, null);
  assert.doesNotMatch(JSON.stringify(ledger), /test-personal|synthetic-server-key/);
  assert.equal((await account(await (await access("other-buyer"))())).creditStatement.rows.length, 0);
  reserveServerCredits({
    id: "interrupted",
    customerId: "credit-buyer",
    operation: "stale",
    feature: "probe",
    price: 12,
    hosted: 1,
    personal: 0,
  });
  assert.equal((await account(cookie)).creditStatement.pending, 12);
  assert.equal((await account(cookie)).creditStatement.net, 43);
});

test("测试请求不入库，跨月统计与报告按北京时间和完整事件汇总，旧记录单列", async () => {
  const cookie = await (await access("ref-buyer"))();
  const url = "/api/geo/referral";
  const read = async (month = "") =>
    (
      await stats(
        new Request(local + url + "?brandId=" + brand.id + "&month=" + month, { headers: { cookie } }),
      )
    ).json();
  const { trackingId } = await read();
  const event = {
    brandId: trackingId,
    referrer: "https://chat.deepseek.com/",
    landingPath: "/products?token=redacted",
  };
  const testResult = await beacon(jsonPost(url, { ...event, test: true }));
  assert.equal((await testResult.json()).test, true);
  assert.equal((await read()).total, 0);
  assert.equal(db().prepare("SELECT count(*) n FROM referral_events").get()!.n, 0);
  assert.equal((await beacon(jsonPost(url, { ...event, referrer: "https://unknown.example" }))).status, 400);
  for (let i = 0; i < 125; i++) {
    const res = await beacon(jsonPost(url, event, { "x-forwarded-for": "192.0.2." + (1 + (i % 5)) }));
    assert.equal(res.status, 200);
  }
  const at = Date.parse("2024-01-31T16:00:00Z");
  assert.equal(referralDay(at), "2024-02-01");
  assert.equal(referralDay(at - 1), "2024-01-31");
  db()
    .prepare("INSERT INTO referral_totals VALUES(?,?,?,?,?)")
    .run(trackingId, referralDay(at), "Kimi", "/cases", 2001);
  db()
    .prepare(
      "INSERT INTO referral_events(id,brand_id,source_engine,referrer_domain,landing_path,created_at,at) VALUES(?,?,?,?,?,?,?)",
    )
    .run("old", trackingId, "Kimi", "kimi.com", "/demo", new Date(at).toISOString(), at);
  const current = await read();
  assert.equal(current.total, 2126);
  assert.equal(current.last7d, 125);
  assert.equal(current.events.length, 120);
  assert.equal(current.legacy, 1);
  assert.equal(current.byLanding[1].path, "/products");
  assert.equal((await read("2024-01")).total, 0);
  assert.equal((await read("2024-02")).total, 2001);
  const monthly = await report(
    jsonPost(
      "/api/geo/marketing-report",
      {
        brand,
        reportType: "monthly",
        periodLabel: "2024-02 月度复盘",
        referralMonth: "2024-02",
        referralSummary: { totalVisits: 999 },
        totalProbes: 1,
        mentionRate: 0,
        engineRankings: [],
        competitorLeaderboard: [],
        topSourceDomains: [],
        articleSummary: { total: 0, published: 0, indexed: 0, items: [] },
        negativeReputationCount: 0,
      },
      { cookie },
    ),
  );
  const result = await monthly.json();
  assert.equal(monthly.status, 200, result.error);
  assert.match(result.markdownContent, /2001.*Kimi.*\/cases/);
  assert.doesNotMatch(result.markdownContent, /999|redacted/);
});
