import assert from "node:assert/strict";
import { test } from "node:test";
import { rateKey, summarizeUsage, type UsageItem } from "../src/lib/geo/apiUsage";
import { recordModelUsage, recordServiceUsage, withUsageReceipt } from "../src/lib/server/usageReceipt";
import { buildAdminOverview } from "../src/lib/geo/adminOverview";
import { useGeoStore } from "../src/store/useGeoStore";
import { POST as testEngine } from "../src/app/api/geo/test-engine/route";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { jsonPost, localWorkspace } from "./fixtures";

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
  const source = useGeoStore.getInitialState();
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
