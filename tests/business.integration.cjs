const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createServer } = require("node:net");
const { mkdtemp, rm } = require("node:fs/promises");
const { join, resolve } = require("node:path");
const { tmpdir } = require("node:os");
const { randomBytes } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

async function port() {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const number = s.address().port;
  await new Promise((resolve) => s.close(resolve));
  return number;
}
async function launch(script, port, vars) {
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, ...vars, PORT: String(port), HOSTNAME: "127.0.0.1", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stderr.on("data", (b) => {
    log = (log + b).slice(-3000);
  });
  child.stdout.resume();
  const done = once(child, "exit");
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await done;
  };
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw Error(log);
    try {
      await (await fetch(origin + "/login")).arrayBuffer();
      return { origin, stop, child };
    } catch {
      await delay(50);
    }
  }
  await stop();
  throw Error("Application startup failed: " + log);
}
const send = (url, body, cookie) =>
  fetch(url, {
    method: body === undefined ? "GET" : "POST",
    redirect: "manual",
    headers: { ...(cookie && { cookie }), "content-type": "application/json", origin: new URL(url).origin },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const token = async (res) => {
  assert.equal(res.status, 200, await res.text());
  assert.match(res.headers.get("set-cookie"), /HttpOnly/);
  return res.headers.get("set-cookie").split(";")[0];
};

test("independent product and staff artifacts preserve tenant isolation, reconciliation, sessions and data on rollback", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "flygeo-split-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bridge = randomBytes(32).toString("hex"),
    password = randomBytes(20).toString("hex");
  const appScript = resolve(".next/standalone/server.js"),
    officeScript = resolve("apps/admin/.next/standalone/apps/admin/server.js");
  const previous = process.env.FLYGEO_PREVIOUS_ADMIN_ARTIFACT
    ? join(process.env.FLYGEO_PREVIOUS_ADMIN_ARTIFACT, "apps/admin/server.js")
    : officeScript;
  const productPort = await port(),
    adminPort = await port();
  const productVars = {
    FLYGEO_BUSINESS_DB: join(dir, "business.sqlite"),
    FLYGEO_ACCESS_MODE: "customers",
    FLYGEO_ADMIN_BRIDGE_KEY: bridge,
    FLYGEO_ADMIN_PASSWORD: password,
    FLYGEO_REPORT_DIR: join(dir, "reports"),
    FLYGEO_REFERRAL_FILE: join(dir, "referrals.json"),
  };
  let product = await launch(appScript, productPort, productVars);
  t.after(() => product.stop());
  const vars = { FLYGEO_BUSINESS_ORIGIN: product.origin, FLYGEO_ADMIN_BRIDGE_KEY: bridge };
  let office = await launch(previous, adminPort, vars);
  t.after(() => office.stop());
  const admin = (action, body, c) => send(office.origin + "/api/office/" + action, body, c);
  const client = (action, body, c) => send(product.origin + "/api/v1/customer/" + action, body, c);
  const entry = await send(product.origin + "/");
  assert.equal(entry.status, 307);
  assert.equal(new URL(entry.headers.get("location"), product.origin).href, product.origin + "/login");
  assert.equal((await send(product.origin + "/admin")).status, 404);
  assert.equal((await send(office.origin + "/account")).status, 404);
  assert.equal((await send(product.origin + "/api/v1/office/state")).status, 403);
  assert.equal((await admin("state")).status, 401);
  const staff = await token(await admin("login", { email: "66445039@qq.com", password }));
  const who = (id) => ({
    id,
    email: id + "@example.test",
    companyName: id,
    createdAt: "2026-01-01T00:00:00Z",
    credits: 40,
    status: "active",
    planId: "cn-free",
  });
  const a = who("customer-a"),
    b = { ...who("customer-b"), planId: "cn-pro" };
  const payment = {
    tenantId: a.id,
    kind: "payment",
    date: "2026-02-01",
    reference: "paid",
    cents: 10000,
    paymentRef: "",
    note: "private reconciliation note",
  };
  const cost = { ...payment, kind: "expense", reference: "cost", cents: 500 };
  const refund = { ...payment, kind: "refund", reference: "refund", cents: 2000, paymentRef: "paid" };
  const renewal = { ...payment, kind: "renewal", reference: "renewal", cents: 0, paymentRef: "paid" };
  const receipt = {
    id: "legacy-usage",
    at: 1769904000000,
    tenantId: a.id,
    feature: "probe",
    items: [{ kind: "model", provider: "demo", model: "fixture", input: 42, output: 3 }],
  };
  const source = {
    version: 1,
    customers: [a, b],
    billing: [payment, refund, cost, renewal, { ...payment, tenantId: b.id, reference: "b-only" }],
    usage: [receipt, { ...receipt, id: "unassigned", tenantId: undefined }],
  };
  const check = await (await admin("migration", { source, commit: false }, staff)).json();
  assert.deepEqual(
    [check.customers, check.receipts, check.calls, check.paymentsCents, check.refundsCents, check.renewals],
    [2, 2, 2, 20000, 2000, 1],
  );
  assert.equal((await (await admin("state", undefined, staff)).json()).customers.length, 0);
  assert.equal((await admin("migration", { source, commit: true }, staff)).status, 200);
  const retry = await (await admin("migration", { source, commit: true }, staff)).json();
  assert.deepEqual([retry.added, retry.matched], [0, 9]);
  const conflict = {
    ...source,
    customers: [who("new-customer"), a, b],
    usage: [{ ...receipt, feature: "changed" }],
  };
  assert.equal((await admin("migration", { source: conflict, commit: true }, staff)).status, 409);
  assert.equal((await (await admin("state", undefined, staff)).json()).customers.length, 2);
  for (const tenant of [a, b])
    assert.equal((await admin("password", { id: tenant.id, password }, staff)).status, 200);
  const ca = await token(await client("login", { email: a.email, password })),
    cb = await token(await client("login", { email: b.email, password }));
  assert.equal((await admin("billing", undefined, ca)).status, 401);
  assert.equal((await client("account", undefined, staff)).status, 401);
  const account = await (await client("account?customer=customer-b", undefined, ca)).json();
  assert.equal(account.id, a.id);
  assert.deepEqual(account.billing.map((r) => r.kind).sort(), ["payment", "refund", "renewal"]);
  assert.ok(
    !JSON.stringify(account).includes("private reconciliation") && !JSON.stringify(account).includes("b-only"),
  );
  assert.deepEqual(await (await client("usage?tenantId=customer-a", undefined, cb)).json(), []);
  assert.equal((await (await client("usage", undefined, ca)).json()).length, 1);
  assert.equal((await (await client("account", undefined, cb)).json()).billing[0].reference, "b-only");
  await t.test("report and analysis allowances follow the signed-in customer across sessions", async () => {
    const geo = (action, body, cookie) => send(product.origin + "/api/geo/" + action, body, cookie);
    const brand = { name: "样本", categories: ["测试"], sources: [], competitors: [], region: "上海" };
    const report = {
      brand, reportType: "instant", periodLabel: "测试期间", totalProbes: 1, mentionRate: 0,
      engineRankings: [], competitorLeaderboard: [], topSourceDomains: [], negativeReputationCount: 0,
      articleSummary: { total: 0, published: 0, indexed: 0, items: [] }, referralSummary: { totalVisits: 0 },
    };
    const empty = { total: 0, hits: 0, ranked: 0 };
    const counts = { discovery: { ...empty, total: 1 }, branded: empty, product: empty };
    const monthly = { ...report, reportType: "monthly", evidence: { ...counts, reviews: [],
      models: [{ ...counts, model: "fixture", linkedAnswers: 0, citedAnswers: 0, confirmedSearches: 0 }],
      questions: [{ question: "合成问句", ...counts.discovery, branded: false, product: false }] } };
    assert.equal((await geo("marketing-report", monthly, ca)).status, 403);
    const allowedMonthly = await geo("marketing-report", monthly, cb);
    assert.equal(allowedMonthly.status, 200);
    assert.match((await allowedMonthly.json()).markdownContent, /合成问句/);
    assert.equal((await geo("marketing-report", { ...report, articleSummary: null }, ca)).status, 400);
    const otherSession = await token(await client("login", { email: a.email, password }));
    const attempts = await Promise.all([ca, otherSession].map(cookie => geo("marketing-report", report, cookie)));
    assert.equal(attempts.filter(r => r.status === 200).length, 1);
    assert.ok(attempts.every(r => [200, 403, 409].includes(r.status)));
    assert.equal((await attempts.find(r => r.ok).json()).instantReportUsedCount, 1);
    assert.equal((await geo("marketing-report", report, otherSession)).status, 403);
    assert.equal((await (await client("account", undefined, cb)).json()).instantReportUsedCount, 0);
    assert.equal((await (await geo("marketing-report", report, cb)).json()).instantReportUsedCount, 1);

    const comments = { brand, quotaLimit: 15, reputationItem: { id: "sample", topicTag: "讨论" },
      rawComments: Array.from({ length: 15 }, (_, i) => "评论 " + i) };
    for (const [cookie, limit, pairs] of [[ca, 5, 2], [cb, 15, 8]]) {
      const audit = await (await geo("comment-audit", comments, cookie)).json();
      assert.equal(audit.round.comments.length, limit);
      const identity = await (await geo("competitor-identity", { brand, candidates: [], maxPairs: 8 }, cookie)).json();
      assert.equal(identity.maxPairs, pairs);
    }
  });
  const initialPid = product.child.pid;
  await office.stop();
  assert.equal((await client("account", undefined, ca)).status, 200);
  office = await launch(officeScript, adminPort, vars);
  const revision = { ...refund, reference: "after-upgrade", cents: 500 };
  assert.equal((await admin("billing", { rows: [revision] }, staff)).status, 200);
  await office.stop();
  office = await launch(previous, adminPort, vars);
  assert.equal(product.child.pid, initialPid);
  assert.equal((await (await admin("billing", undefined, staff)).json()).length, 6);
  assert.equal((await (await client("account", undefined, ca)).json()).billing.length, 4);
  const changed = { ...a, credits: 50 };
  assert.equal((await admin("changes", { customers: [{ before: a, after: changed }] }, staff)).status, 200);
  assert.equal((await admin("changes", { customers: [{ before: a, after: changed }] }, staff)).status, 409);
  assert.equal((await (await client("account", undefined, ca)).json()).credits, 50);
  assert.equal(
    (await admin("changes", { customers: [{ before: b, after: { ...b, status: "suspended" } }] }, staff))
      .status,
    200,
  );
  assert.equal((await client("account", undefined, cb)).status, 401);
  await product.stop();
  product = await launch(appScript, productPort, productVars);
  assert.equal((await (await client("account", undefined, ca)).json()).credits, 50);
  assert.equal((await (await client("account", undefined, ca)).json()).instantReportUsedCount, 1);
  assert.equal((await admin("state", undefined, staff)).status, 200);
  assert.equal((await client("logout", {}, ca)).status, 200);
  assert.equal((await client("account", undefined, ca)).status, 401);
});
