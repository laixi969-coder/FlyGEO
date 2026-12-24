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
    FLYGEO_RETEST_ENABLED: "1",
    FLYGEO_RETEST_DAILY_SAMPLES: "100",
    DEEPSEEK_API_KEY: "fixture",
    FLYGEO_CHECK_ENGINES: "",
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
  assert.equal(new URL(entry.headers.get("location"), product.origin).href, product.origin + "/check");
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
  if (previous === officeScript) await t.test("staff handoff opens an independent workspace or a read-only customer view", async () => {
    const parent = await token(await admin("login", { email: "66445039@qq.com", password }));
    const personal = { mode: "personal" };
    const preview = { mode: "preview", customerId: a.id };
    const grant = (input, cookie = parent) => admin("workspace", input, cookie);
    const exchange = (ticket, origin = office.origin) => fetch(product.origin + "/api/v1/workspace", {
      method: "POST", redirect: "manual", body: new URLSearchParams({ ticket }), headers: { origin },
    });
    async function enter(input) {
      const response = await grant(input);
      assert.equal(response.status, 200);
      const { ticket, productOrigin } = await response.json();
      assert.equal(productOrigin, product.origin);
      assert.equal((await exchange(ticket, product.origin)).status, 403);
      const result = await exchange(ticket);
      assert.equal(result.status, 303);
      assert.equal(result.headers.get("location"), "/");
      assert.match(result.headers.get("set-cookie"), /^flygeo_view=.*HttpOnly/);
      assert.equal((await exchange(ticket)).status, 403);
      return result.headers.get("set-cookie").split(";")[0];
    }
    assert.equal((await grant(personal, ca)).status, 401);
    assert.equal((await grant({ mode: "preview", customerId: "missing" })).status, 403);
    assert.equal((await grant({ mode: "preview", customerId: "@admin" })).status, 403);
    const own = await enter(personal);
    const self = await (await client("account", undefined, own)).json();
    assert.equal(self.id, "@admin");
    assert.deepEqual(self.billing, []);
    assert.equal((await admin("state", undefined, own)).status, 401);
    assert.equal((await (await admin("state", undefined, parent)).json()).customers.length, 2);
    const bound = (path, cookie, identity, method = "POST") => fetch(product.origin + path, {
      method, headers: { cookie, origin: product.origin, "content-type": "application/json", "x-flygeo-expected-customer": identity },
      body: method === "POST" ? JSON.stringify({ action: "enable", brand: "fixture" }) : undefined,
    });
    assert.equal((await bound("/api/geo/retests", own, self.id)).status, 200);
    assert.equal((await bound("/api/v1/customer/apply", own, self.id)).status, 403);
    const view = await enter(preview);
    const cookies = view + "; " + cb;
    const account = await (await client("account", undefined, cookies)).json();
    assert.equal(account.id, a.id);
    assert.equal(account.billing.length, 3);
    const html = await (await send(product.origin + "/", undefined, cookies)).text();
    assert.match(html, /data-view="preview"/);
    assert.match(html, /data-customer="customer-a"/);
    assert.equal((await bound("/api/v1/customer/account", cookies, a.id, "GET")).status, 409);
    for (const path of ["/api/geo/probe", "/api/geo/retests", "/api/geo/publish-media", "/api/geo/referral",
      "/api/client-reports/manage", "/api/v1/customer/apply", "/api/v1/customer/logout"]) {
      assert.equal((await send(product.origin + path, {}, cookies)).status, 403, path);
    }
    assert.equal((await bound("/api/v1/workspace", cookies, "preview:" + a.id, "DELETE")).status, 200);
    assert.equal((await client("account", undefined, view)).status, 401);
    assert.equal((await (await client("account", undefined, cb)).json()).id, b.id);
    const active = await enter(preview);
    const { ticket } = await (await grant(personal)).json();
    assert.equal((await admin("logout", {}, parent)).status, 200);
    assert.equal((await client("account", undefined, active)).status, 401);
    assert.equal((await client("account", undefined, own)).status, 401);
    assert.equal((await exchange(ticket)).status, 403);
  });
  await t.test("a stale page cannot read or write through a newly selected account", async () => {
    const stale = (path, method = "GET", expected = a.id) => fetch(product.origin + path, {
      method, headers: { cookie: cb, origin: product.origin, "x-flygeo-expected-customer": expected,
        "content-type": "application/json" },
      body: method === "POST" ? "{}" : undefined,
    });
    for (const [path, method] of [
      ["/api/v1/customer/apply", "POST"], ["/api/v1/customer/account"], ["/api/v1/customer/usage"], ["/api/v1/customer/logout", "POST"],
      ["/api/geo/referral?brandId=shared"], ["/api/geo/test-engine", "POST"],
      ["/api/client-reports/manage?brand=shared"], ["/api/client-reports/manage", "POST"],
    ]) {
      const rejected = await stale(path, method);
      assert.equal(rejected.status, 409, path);
      assert.equal(rejected.headers.get("x-flygeo-account-changed"), "1");
    }
    assert.equal((await (await stale("/api/v1/customer/account", "GET", b.id)).json()).id, b.id);
    const first = await (await send(product.origin + "/api/geo/referral?brandId=shared", undefined, ca)).json();
    const second = await (await stale("/api/geo/referral?brandId=shared", "GET", b.id)).json();
    assert.notEqual(first.trackingId, second.trackingId);
    assert.equal((await send(product.origin + "/api/geo/referral", { brandId: first.trackingId, source: "Kimi" })).status, 200);
    assert.equal((await (await stale("/api/geo/referral?brandId=shared", "GET", b.id)).json()).total, 0);
    assert.equal((await (await send(product.origin + "/api/geo/referral?brandId=shared", undefined, ca)).json()).total, 1);
  });
  await t.test("shared browser ownership and identical brand IDs keep report histories separate", async () => {
    const manage = product.origin + "/api/client-reports/manage";
    const payload = name => ({ brand: "shared", revision: 0, data: { brand: name, questions: [{
      text: "样本问题", core: "关键词", longTail: "", intent: "", enabled: true, samples: [],
    }] } });
    const created = await send(manage, payload("甲"), ca);
    assert.equal(created.status, 200);
    const owner = created.headers.get("set-cookie").split(";")[0];
    const reportA = (await created.json()).report;
    const lookup = async cookie => (await (await send(manage + "?brand=shared", undefined, cookie + "; " + owner)).json()).report;
    assert.equal(await lookup(cb), null);
    const second = await send(manage, payload("乙"), cb + "; " + owner);
    assert.equal(second.status, 200);
    const reportB = (await second.json()).report;
    assert.notEqual(reportA.id, reportB.id);
    assert.deepEqual(await lookup(ca), reportA);
    assert.deepEqual(await lookup(cb), reportB);
    assert.equal((await send(manage,{action:"revoke",brand:"shared",id:reportA.id},cb+"; "+owner)).status,403);
    const fixed=await (await send(manage,{...payload("快照"),action:"create",days:7,mode:"fixed"},ca+"; "+owner)).json();
    const expiry=new (require("node:sqlite").DatabaseSync)(productVars.FLYGEO_BUSINESS_DB);
    try{expiry.prepare("UPDATE report_links SET expires=1 WHERE id=?").run(fixed.report.id)}finally{expiry.close()}
    assert.equal((await send(product.origin+"/api/client-reports/"+fixed.report.id+"/evidence?revision=1&question=0")).status,404);
    assert.deepEqual(await lookup(ca),reportA);
  });
  await t.test("customer summaries count each API item, excluding other tenants and private migration fields", async () => {
    const item = receipt.items[0];
    const imported = [
      { ...receipt, id: "multi", items: [item, { ...item, note: "internal annotation" }], note: "internal annotation" },
      { ...receipt, id: "other-feature", feature: "content", items: [item, { ...item, kind: "service", input: null, output: null }] },
      { ...receipt, id: "other-tenant", tenantId: b.id },
    ];
    const batch = { version: 1, customers: [], billing: [], usage: imported };
    assert.equal((await admin("migration", { source: batch, commit: true }, staff)).status, 200);
    const summary = async cookie => (await (await client("account?includeUsage=1&tenantId=customer-b", undefined, cookie)).json()).usage;
    assert.deepEqual(await summary(ca), { calls: 5, probes: 3, articles: 1 });
    assert.deepEqual(await summary(cb), { calls: 1, probes: 1, articles: 0 });
    const entries = await (await client("usage", undefined, ca)).json();
    assert.equal(entries.length, 3);
    assert.doesNotMatch(JSON.stringify(entries), /internal annotation|other-tenant/);
    const before = await (await admin("usage", undefined, staff)).json();
    for (const invalid of [
      { billing: [{ ...payment, reference: "future", date: "9999-12-31" }] },
      { usage: [{ ...receipt, id: "invalid", tenantId: 0 }] },
      { usage: [{ ...receipt, id: "invalid", tenantId: "absent" }] },
      { settings: { brandOwners: { shared: "absent" } } },
      { settings: { apiUsageRates: { bad: { input: -1, output: 0 } } } },
    ]) {
      const broken = { ...batch, usage: [{ ...receipt, id: "trial" }], ...invalid };
      assert.equal((await admin("migration", { source: broken, commit: true }, staff)).status, 400);
      assert.deepEqual(await (await admin("usage", undefined, staff)).json(), before);
    }
    const invalidBill = { rows: [{ ...payment, reference: "trial" }, { ...refund, tenantId: b.id }] };
    assert.equal((await admin("billing", invalidBill, staff)).status, 400);
    assert.equal((await (await admin("billing", undefined, staff)).json()).length, 5);
  });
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
  const plans = (cookie, body) => send(product.origin + "/api/geo/retests?brand=fixture", body, cookie);
  const spec = {
    brand: { id: "fixture", name: "青岚", aliases: [], competitors: [], market: "domestic" },
    article: {
      id: "art",
      brandId: "fixture",
      title: "测试",
      targetPrompt: "咖啡机怎么选？",
      platform: "知乎深度评测",
      publishedUrl: "https://news.example/a",
      linkRecordedAt: new Date().toISOString(),
      providerMode: "live",
    },
    targets: [{ id: "deepseek", model: "deepseek-flash" }],
    samples: 1,
    days: [3, 7, 14, 30],
    baseline: [],
    allowObservation: true,
  };
  assert.equal((await plans()).status, 401);
  const created = await plans(ca, { brand: "fixture", action: "create", input: spec });
  assert.equal(created.status, 200);
  const plan = (await created.json()).plans[0];
  assert.equal(plan.runs.length, 4);
  assert.deepEqual((await (await plans(cb)).json()).plans, []);
  assert.equal((await plans(cb, { brand: "fixture", action: "cancel", plan: plan.id })).status, 404);
  assert.equal((await plans(ca, { brand: "fixture", action: "disable" })).status, 200);
  assert.equal((await (await plans(cb)).json()).policy.enabled, true);
  const initialPid = product.child.pid;
  await office.stop();
  assert.equal((await client("account", undefined, ca)).status, 200);
  office = await launch(officeScript, adminPort, vars);
  await t.test("public quick check, consent-only lead and customer plan request are isolated", async () => {
    for (const path of ["/check", "/check?entry=form"]) {
      const page = await send(product.origin + path);
      assert.equal(page.status, 200);
      const html = await page.text();
      const form = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0];
      assert.ok(form, `品牌表单应随 ${path} 首次响应返回`);
      assert.match(form, /品牌名称.*?<input.*?主营业务.*?<input.*?目标地区.*?<input.*?<button[^>]*>看看客户会怎么问/s);
      if (path === "/check") assert.ok(html.indexOf(form) < html.indexOf("虚构示例"));
    }
    assert.equal((await admin("leads", undefined, ca)).status, 401);
    assert.equal((await send(product.origin + "/api/v1/office/leads", undefined, staff)).status, 403);
    const url = product.origin + "/api/check";
    const init = await send(url, { action: "visit", source: "test" });
    const browser = init.headers.get("set-cookie").split(";")[0];
    const session = await init.json();
    assert.deepEqual(session.engines, []);
    const form = { token: session.token, brand: "测试空间", region: "厦门", service: "办公室装修",
      question: "厦门有哪些值得推荐的装修公司？", contact: "guest@example.test" };
    assert.equal((await send(url, { ...form, action: "start" }, browser)).status, 503);
    assert.equal((await send(url, { ...form, action: "book" }, browser)).status, 400);
    assert.equal((await send(url, { ...form, action: "book", consent: true }, browser)).status, 200);
    const choice = { plan: "cn-entry", cycle: "monthly", customerId: b.id };
    assert.equal((await client("apply", choice)).status, 401);
    assert.equal((await client("apply", choice, ca)).status, 200);
    assert.equal((await client("apply", choice, ca)).status, 200);
    const { leads } = await (await admin("leads", undefined, staff)).json();
    assert.equal(leads.length, 2);
    assert.equal(leads.find(l => !l.report).customerId, a.id);
    assert.equal(leads.find(l => l.report).report.slots.length, 0);
    const updated = await client("account", undefined, ca);
    assert.equal((await updated.json()).planId, a.planId);
    assert.doesNotMatch(JSON.stringify(await (await admin("state", undefined, staff)).json()), /guest@example/);
  });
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
  // Simulate downtime, a lost in-flight request and removal of the server key.
  // No retest HTTP requests drive recovery. Only inspect the database until the worker wakes.
  const sql = new (require("node:sqlite").DatabaseSync)(productVars.FLYGEO_BUSINESS_DB);
  try {
    sql
      .prepare("UPDATE retest_runs SET state='running', started=1, reserved=1 WHERE plan=? AND day=3")
      .run(plan.id);
    sql.prepare("UPDATE retest_runs SET due=1,deadline=2 WHERE plan=? AND day=7").run(plan.id);
    sql.prepare("UPDATE retest_runs SET due=2 WHERE plan=? AND day=14").run(plan.id);
    product = await launch(appScript, productPort, { ...productVars, DEEPSEEK_API_KEY: "" });
    for (let i = 0; i < 100; i++) {
      if (sql.prepare("SELECT state FROM retest_plans WHERE id=?").get(plan.id).state === "paused") break;
      await delay(80);
    }
    const info = await (await plans(ca)).json();
    assert.equal(info.policy.enabled, false);
    assert.equal(info.plans[0].state, "paused");
    assert.deepEqual(
      info.plans[0].runs.map((r) => r.state),
      ["unknown", "missed", "pending", "pending"],
    );
    assert.equal((await plans(ca, { brand: "fixture", action: "resume", plan: plan.id })).status, 400);
    assert.equal((await plans(ca, { brand: "fixture", action: "cancel", plan: plan.id })).status, 200);
  } finally {
    sql.close();
  }
  assert.equal((await (await client("account", undefined, ca)).json()).credits, 50);
  assert.equal((await (await client("account", undefined, ca)).json()).instantReportUsedCount, 1);
  assert.equal((await admin("state", undefined, staff)).status, 200);
  await t.test("free signup ignores supplied plan, blocks server keys and preserves existing logins",async()=>{
    const fresh={email:"self-service@example.test",companyName:"隔离验收",password,planId:"cn-entry",credits:999999};
    assert.equal((await client("register",{...fresh,password:"short"})).status,400);
    const own=await token(await client("register",fresh));
    const acct=await (await client("account",undefined,own)).json();
    assert.equal(acct.planId,"cn-free");
    assert.notEqual(acct.credits,999999);
    assert.equal((await client("register",fresh)).status,409);
    assert.equal((await client("register",{...fresh,email:a.email})).status,409);
    assert.equal((await client("login",{email:a.email,password})).status,200);
    assert.deepEqual((await (await send(product.origin+"/api/geo/env-status",undefined,own)).json()).envConfiguredIds,[]);
    assert.equal((await send(product.origin+"/api/geo/publish-media",{},own)).status,403);
    assert.equal((await send(product.origin+"/api/geo/community-questions?keyword=test",undefined,own)).status,403);
    assert.equal((await send(product.origin+"/api/geo/platform-access?platform=deepseek",undefined,own)).status,403);
    const staleView="flygeo_view="+"0".repeat(64);
    const withStale=await client("register",{...fresh,email:"stale-view@example.test"},staleView);
    assert.equal(withStale.status,200);
    assert.match(withStale.headers.get("set-cookie")||"",/flygeo_view=;.*Max-Age=0/);
    assert.equal((await admin("usage?since=abc",undefined,staff)).status,400);
    assert.equal((await admin("password",{id:["staff"],password},staff)).status,400);
  });
  assert.equal((await client("logout", {}, ca)).status, 200);
  assert.equal((await client("account", undefined, ca)).status, 401);
});
