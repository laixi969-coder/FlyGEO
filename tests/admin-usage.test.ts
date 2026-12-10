import { atomic, changePassword, login, storeCustomer, usageSince } from "../src/lib/business/database";
import { DEFAULT_ADMIN_TENANTS } from "../src/data/pricing";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { after } from "node:test";
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareUsage, rateKey, shiftCalendarDays, summarizeUsage, type UsageItem } from "../src/lib/geo/apiUsage";
import { recordModelUsage, recordServiceUsage, withUsageReceipt } from "../src/lib/server/usageReceipt";
import { buildAdminOverview } from "../src/lib/geo/adminOverview";
import { useGeoStore } from "../src/store/useGeoStore";
import { POST as testEngine } from "../src/app/api/geo/test-engine/route";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { jsonPost, localWorkspace } from "./fixtures";

const dataDir = mkdtempSync(join(tmpdir(),"flygeo-usage-"));
process.env.FLYGEO_BUSINESS_DB = join(dataDir,"test.sqlite");
after(() => rmSync(dataDir,{recursive:true,force:true}));

test("only real upstream responses generate receipts, including charged answers rejected downstream", async t => {
  localWorkspace();
  const undici: typeof import("undici") = require("undici");
  const mock = new undici.MockAgent();
  mock.disableNetConnect();
  const fetch = undici.fetch;
  t.mock.method(undici, "fetch", (url: URL, init: import("undici").RequestInit) => fetch(url, { ...init, dispatcher: mock }));
  t.after(() => mock.close());
  const engine = { ...DEFAULT_TEXT_ENGINES[0], apiKey: "fixture", model: "sample", baseUrl: "https://model.example/v1" };
  const call = () => testEngine(jsonPost("/api/geo/test-engine", { engine }));
  const provider = mock.get("https://model.example");
  for (const text of ["OK", ""]) {
    provider.intercept({ path: "/v1/chat/completions", method: "POST" }).reply(200, {
      model: "served-model", usage: { prompt_tokens: 120, completion_tokens: 40 }, choices: [{ message: { content: text } }],
    });
    const body = await (await call()).json();
    assert.equal(body.ok, Boolean(text));
    assert.deepEqual(body.usageReceipt.items, [{ kind: "model", provider: engine.id, model: "served-model", input: 120, output: 40 }]);
    assert.equal(body.usageReceipt.feature, "test-engine");
  }
  const noProvider = await testEngine(jsonPost("/api/geo/test-engine", {}));
  assert.equal((await noProvider.json()).usageReceipt, undefined);
  mock.assertNoPendingInterceptors();
});

test("parallel workspace requests have isolated receipts and Claude cache tokens count once", async () => {
  const response = (service: boolean) => withUsageReceipt(new Request("http://localhost/api/geo/probe"), async () => {
    await Promise.resolve();
    if (service) recordServiceUsage("Tavily", "网页搜索");
    else {
      recordModelUsage("claude", "a", { input_tokens: 20, cache_read_input_tokens: 7, cache_creation_input_tokens: 3, output_tokens: 1 }, true);
      recordModelUsage("claude", "b", undefined, true);
    }
    return Response.json({ ok: true });
  });
  const [a, b] = await Promise.all([response(false), response(true)]);
  const [models, services] = await Promise.all([a.json(), b.json()]);
  assert.equal(models.usageReceipt.items.length, 2);
  assert.equal(models.usageReceipt.items[0].input, 30);
  assert.equal(models.usageReceipt.items[1].output, null);
  assert.equal(services.usageReceipt.items.length, 1);
  assert.notEqual(models.usageReceipt.id, services.usageReceipt.id);
});

test("costs separate missing usage, missing pricing, genuinely free calls and periods", () => {
  const today = new Date(2026, 10, 1).getTime();
  const a: UsageItem = { kind: "model", provider: "p", model: "a", input: 1_000_000, output: 250_000 };
  const b = { ...a, model: "b" };
  const service: UsageItem = { kind: "service", provider: "s", model: "search", input: null, output: null };
  const free = { ...service, model: "free" };
  const rates = { [rateKey(a)]: { input: 2, output: 4 }, [rateKey(service)]: { input: 0.1, output: 0 },
    [rateKey(free)]: { input: 0, output: 0 } };
  const receipt = { id: "today", at: today, feature: "probe", items: [a, b, { ...a, output: null }, service, free] };
  const result = summarizeUsage([receipt, { ...receipt, id: "older", at: today - 1 }], rates, [today]);
  assert.equal(result.total.calls, 5);
  assert.equal(result.total.priced, 3);
  assert.equal(result.total.cost, 3.1);
  assert.equal(result.total.missingTokens, 1);
  assert.equal(result.total.input, 3_000_000);
  assert.equal(result.rows.find(row => row.model === "b")?.priced, 0);
  assert.equal(result.rows.find(row => row.model === "free")?.priced, 1);
  assert.equal(result.daily[0].cost, result.total.cost);
});

test("overview excludes the admin from customers and separates live and demo across calendar boundaries", () => {
  const source = { ...useGeoStore.getInitialState(),adminTenants:DEFAULT_ADMIN_TENANTS };
  const now = new Date(2026, 10, 5, 12);
  const start = new Date(2026, 9, 30);
  const probe = source.probes[0];
  const data = buildAdminOverview({ ...source, probes: [
    { ...probe, providerMode: "live", createdAt: start.toISOString() },
    { ...probe, createdAt: now.toISOString() },
    { ...probe, createdAt: new Date(start.getTime() - 1).toISOString() },
    { ...probe, createdAt: new Date(now.getTime() + 1).toISOString() },
  ] }, 7, now);
  assert.equal(data.customers, 1);
  assert.equal(data.days.length, 7);
  assert.equal(data.days[0].live, 1);
  assert.equal(data.days[6].demo, 1);
  assert.equal(data.live + data.demo, 2);
});

test("client totals reconcile to workspace totals while legacy receipts stay unassigned", () => {
  const day = new Date(2026, 11, 2).getTime();
  const item: UsageItem = { kind: "model", provider: "p", model: "m", input: 1000, output: 100 };
  const initial = { id: "old", at: day, feature: "probe", items: [item] };
  const rates = { [rateKey(item)]: { input: 2, output: 4 } };
  const data = summarizeUsage([initial, { ...initial, id: "a", tenantId: "A" },
    { ...initial, id: "b", tenantId: "B", items: [{ ...item, input: null }] }], rates, [day]);
  assert.equal(data.customers.get("")?.calls, 1);
  assert.equal(data.customers.get("A")?.cost, 0.0024);
  assert.equal(data.customers.get("B")?.priced, 0);
  assert.equal([...data.customers.values()].reduce((sum, c) => sum + c.cost, 0), data.total.cost);
});

test("equal elapsed periods exclude later receipts, distinguish a zero baseline and capture discontinued spend", () => {
  const now = new Date(2026, 0, 3, 12).getTime();
  const previous = shiftCalendarDays(now, -7);
  const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  const a: UsageItem = { kind: "service", provider: "search", model: "a", input: null, output: null };
  const b = { ...a, model: "b" };
  const rates = { [rateKey(a)]: { input: 5, output: 0 }, [rateKey(b)]: { input: 2, output: 0 } };
  const receipt = { id: "r", feature: "probe", at: now, items: [b] };
  const list = [receipt, { ...receipt, at: previous, items: [a] }, { ...receipt, at: previous + 1 }];
  const current = summarizeUsage(list, rates, [dayOf(now)], now);
  const prior = summarizeUsage(list, rates, [dayOf(previous)], previous);
  const difference = compareUsage(current, prior);
  assert.equal(prior.total.calls, 1);
  assert.equal(difference?.delta, -3);
  assert.equal(difference?.percent, -60);
  assert.equal(difference?.driver.model, "a");
  assert.equal(compareUsage(current, summarizeUsage(list, {}, [dayOf(previous)], previous)), null);
  assert.equal(compareUsage(current, summarizeUsage([], rates, [dayOf(previous)])), null);
  const free = summarizeUsage(list, { [rateKey(a)]: { input: 0, output: 0 } }, [dayOf(previous)], previous);
  assert.equal(compareUsage(current, free)?.percent, null);
  assert.equal(compareUsage(current, free)?.delta, 2);
});


test("authenticated provider responses go straight into the session customer's durable usage ledger", async t => {
  localWorkspace();
  process.env.FLYGEO_ACCESS_MODE = "customers";
  t.after(() => { process.env.FLYGEO_ACCESS_MODE = "workspace"; });
  const id = "receipt-customer", email = "usage@example.test", password = "fixture-password";
  atomic(() => {
    storeCustomer({id,email,companyName:id,status:"active",planId:"free",createdAt:new Date().toISOString(),credits:0});
    changePassword(id,password);
  });
  const token = login("customer",email,password);
  const undici: typeof import("undici") = require("undici");
  const mock = new undici.MockAgent();
  mock.disableNetConnect();
  const fetch = undici.fetch;
  t.mock.method(undici,"fetch",(url:URL,init:import("undici").RequestInit)=>fetch(url,{...init,dispatcher:mock}));
  t.after(()=>mock.close());
  mock.get("https://model.example").intercept({path:"/v1/chat/completions",method:"POST"}).reply(200,{
    model:"actual-model",usage:{prompt_tokens:10,completion_tokens:3},choices:[{message:{content:"OK"}}]});
  const engine = {...DEFAULT_TEXT_ENGINES[0],apiKey:"fixture",model:"sample",baseUrl:"https://model.example/v1"};
  const response = await testEngine(jsonPost("/api/geo/test-engine",{engine,tenantId:"another"},{cookie:"flygeo_customer="+token,"x-flygeo-brand":"another"}));
  assert.equal(response.status,200);
  const written=usageSince(0,id);
  assert.equal(written.length,1);
  assert.deepEqual(written[0].items.map(r=>[r.model,r.input,r.output]),[["actual-model",10,3]]);
  assert.equal(usageSince(0,"another").length,0);
});
