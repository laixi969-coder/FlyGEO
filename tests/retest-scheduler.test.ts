import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db, customer, creditStatement, customerUsageCounts, storeCustomer } from "../src/lib/business/database";
import {
  createPlan,
  controlPlan,
  DAY,
  listRetests,
  ownerKey,
  readResult,
  setLearning,
} from "../src/lib/business/retests";
import { runNext } from "../src/lib/server/retestWorker";
import { scheduleInput, type RetestSnapshot } from "../src/lib/geo/retests";
import { computeProtocolHash } from "../src/lib/geo/diagnostics";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import type { BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "../src/types/geo";
import fixture from "../docs/flygeo/acceptance.json";

const dir = mkdtempSync(join(tmpdir(), "flygeo-retests-"));
process.env.FLYGEO_BUSINESS_DB = join(dir, "test.sqlite");
after(() => {
  db().close();
  rmSync(dir, { recursive: true, force: true });
});
const account = {
  id: "buyer",
  email: "buyer@example.test",
  companyName: "buyer",
  status: "active" as const,
  planId: "cn-free",
  credits: 10,
  createdAt: new Date().toISOString(),
};
const owner = ownerKey(account.id),
  other = ownerKey("second");
const brand = fixture.brand as BrandProfile;
const question = fixture.prompts[0] as MonitorPrompt;
const target = DEFAULT_TEXT_ENGINES.find((e) => e.id === "deepseek")!;
const now = Date.now();
const article = {
  id: "art",
  brandId: brand.id,
  title: "测试",
  targetPrompt: question.text,
  content: "secret-body",
  publishedUrl: "https://news.example/a",
  linkRecordedAt: new Date(now - 4 * DAY).toISOString(),
  platform: "知乎深度评测",
  providerMode: "live",
} as GeoArticle;
const baseline = {
  ...fixture.probes[0],
  model: target.model,
  plannedPerPrompt: 1,
  createdAt: new Date(now - 6 * DAY).toISOString(),
  promptProtocol: computeProtocolHash({ brand, prompts: [question], engines: [target], samplesPerPrompt: 1 }),
  retrievalMode: "web",
  searchEvidence: "confirmed",
  answerText: "secret-baseline",
} as ProbeResult;
const spec = (): RetestSnapshot =>
  scheduleInput(brand, article, [{ ...target, apiKey: "secret-key" }], 1, [question], [baseline], now);
const info = () => listRetests(owner, brand.id, now);
const undici: typeof import("undici") = require("undici");
beforeEach((t) => {
  Object.assign(process.env, {
    FLYGEO_ACCESS_MODE: "customers",
    FLYGEO_RETEST_ENABLED: "1",
    FLYGEO_RETEST_DAILY_SAMPLES: "100",
    DEEPSEEK_API_KEY: "fixture",
  });
  db().exec(
    "DELETE FROM retest_plans; DELETE FROM retest_runs; DELETE FROM strategy_settings; DELETE FROM usage; DELETE FROM credit_receipts;",
  );
  storeCustomer(account);
  assert.ok("mock" in t);
  t.mock.method(undici, "fetch", async () => {
    throw Error("unexpected upstream");
  });
});
const answer = () =>
  new undici.Response(
    JSON.stringify({
      model: target.model,
      choices: [{ message: { content: "1. 青岚：推荐。" } }],
      citations: [article.publishedUrl],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  );

test("same link is idempotent, concurrent ticks reserve once and retain a comparable result with one receipt", async (t) => {
  const input = spec();
  assert.doesNotMatch(JSON.stringify(input), /secret-|baseUrl|apiKey/);
  Object.assign(input.targets[0], { apiKey: "secret-key", baseUrl: "https://custom.example" });
  let calls = 0;
  t.mock.method(undici, "fetch", async (url: URL) => {
    calls++;
    assert.match(String(url), /^https:\/\/api\.deepseek\.com\//);
    return answer();
  });
  const id = createPlan(owner, input, now);
  assert.equal(createPlan(owner, input, now), id);
  assert.doesNotMatch(
    String(db().prepare("SELECT snapshot FROM retest_plans").get()!.snapshot),
    /secret-|custom.example/,
  );
  assert.throws(() => createPlan(owner, { ...input, samples: 3 }, now), /已有计划/);
  assert.deepEqual(await Promise.all([runNext(now), runNext(now)]), [true, false]);
  assert.equal(calls, 1);
  assert.equal(info().consumed, 1);
  assert.equal(customer(account.id)?.credits, account.credits);
  assert.equal(creditStatement(account.id).rows[0]?.feature, "auto-retest");
  assert.equal(creditStatement(account.id).net, 0);
  assert.equal(info().plans[0].runs[0].state, "success");
  assert.equal(customerUsageCounts(account.id).probes, 1);
  const result = readResult(owner, id, 3);
  assert.equal(result.verification.evidence?.kind, "provider");
  assert.equal(result.verification.evidence?.beforeRate, 0);
  assert.equal(info().signals[0].delta, 100);
  assert.throws(() => readResult(other, id, 3));
  assert.throws(() => controlPlan(other, id, "cancel"));
  assert.equal(listRetests(other, brand.id).plans.length, 0);
  setLearning(owner, brand.id, "disable");
  assert.deepEqual(info().signals, []);
  assert.equal(listRetests(other, brand.id).policy.enabled, true);
  setLearning(owner, brand.id, "enable");
  assert.equal(info().signals.length, 1);
  setLearning(owner, brand.id, "reset", Date.now() + 1);
  assert.equal(info().signals.length, 0);
  assert.equal(readResult(owner, id, 3).results.length, 1);
});

test("pause, daily cap, disabled runner, suspension and cancellation do not dispatch", async () => {
  const id = createPlan(owner, spec(), now);
  controlPlan(owner, id, "pause");
  assert.equal(await runNext(now), false);
  controlPlan(owner, id, "resume");
  process.env.FLYGEO_RETEST_DAILY_SAMPLES = "0";
  assert.equal(await runNext(now), false);
  assert.match(info().plans[0].message, /日样本/);
  process.env.FLYGEO_RETEST_DAILY_SAMPLES = "100";
  process.env.FLYGEO_RETEST_ENABLED = "0";
  assert.equal(await runNext(now), false);
  process.env.FLYGEO_RETEST_ENABLED = "1";
  storeCustomer({ ...account, status: "suspended" });
  assert.equal(await runNext(now), false);
  assert.equal(info().plans[0].state, "paused");
  controlPlan(owner, id, "cancel");
  assert.ok(info().plans[0].runs.every((r) => r.state === "cancelled"));
  assert.equal(info().consumed, 0);
  assert.throws(() => controlPlan(owner, id, "resume"));
});

test("partial result is viewable but never used as feedback or retried, daily budget resets at UTC midnight", async (t) => {
  let n = 0;
  t.mock.method(undici, "fetch", async () => {
    if (++n === 2) throw Error("fixture");
    return answer();
  });
  process.env.FLYGEO_RETEST_DAILY_SAMPLES = "3";
  const input = { ...spec(), samples: 3, days: [3], allowObservation: true };
  assert.throws(() => createPlan(owner, {...input, allowObservation: false}, now), /抽样数/);
  assert.equal(info().plans.length, 0);
  const id = createPlan(owner, input, now);
  createPlan(owner, { ...input, article: { ...article, id: "second" } }, now);
  assert.equal(await runNext(now), true);
  assert.equal(info().plans.find((p) => p.id === id)?.runs[0].state, "partial");
  assert.equal(readResult(owner, id, 3).results.length, 2);
  assert.equal(info().signals.length, 0);
  assert.equal(await runNext(now), false);
  assert.equal(n, 3);
  assert.equal(await runNext(now + DAY), true);
  assert.equal(n, 6);
});
test("in-flight crash is terminal, older windows are missed and total failures never learn", async () => {
  const id = createPlan(owner, spec(), now);
  db()
    .prepare("UPDATE retest_runs SET state='running',started=?,reserved=1 WHERE plan=? AND day=3")
    .run(now - 13 * 60000, id);
  assert.equal(await runNext(now + 11 * DAY), true);
  assert.deepEqual(
    info().plans[0].runs.map((r) => r.state),
    ["unknown", "missed", "failed", "pending"],
  );
  assert.equal(await runNext(now + 11 * DAY), false);
  assert.deepEqual(info().signals, []);
});
test("reject demo, browser-only, unknown model and out-of-plan targets", () => {
  const input = spec();
  assert.throws(() => createPlan(owner, { ...input, article: { ...article, providerMode: "demo" } }));
  assert.throws(() => createPlan(owner, { ...input, targets: [...input.targets, ...input.targets] }), /套餐/);
  assert.throws(() => createPlan(owner, { ...input, targets: [{ id: target.id, model: "unknown" }] }), /预设/);
  delete process.env.DEEPSEEK_API_KEY;
  assert.throws(() => createPlan(owner, input), /预设/);
});

test("customer worker leaves independent workspace reservations and deadlines alone", async () => {
  const id = createPlan(ownerKey(), spec(), now);
  db().prepare("UPDATE retest_runs SET state='running', started=1 WHERE plan=? AND day=3").run(id);
  assert.equal(await runNext(now + 12 * DAY), false);
  assert.deepEqual(
    listRetests(ownerKey(), brand.id).plans[0].runs.map((r) => r.state),
    ["running", "pending", "pending", "pending"],
  );
});

test("self-signup customer downgraded to cn-free cannot run or resume hosted retests", async () => {
  storeCustomer({ ...account, planId: "cn-entry" });
  db().prepare("INSERT OR REPLACE INTO signups VALUES(?,?)").run(account.id, now);
  const id = createPlan(owner, spec(), now);
  storeCustomer({ ...account, planId: "cn-free" });
  assert.equal(await runNext(now + 3 * DAY), false);
  assert.equal(info().plans[0].state, "paused");
  assert.throws(() => controlPlan(owner, id, "resume"), /托管复测需开通服务/);
  db().prepare("DELETE FROM signups WHERE customer=?").run(account.id);
});
