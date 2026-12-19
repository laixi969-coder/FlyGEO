import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { AdminTenantRecord } from "@/types/geo";
import { ADMIN_WORKSPACE_ID, DEFAULT_CREDIT_COSTS, SUPER_ADMIN_EMAIL } from "@/data/pricing";
import { billingKey, calendarDate, prepareBillingChange, type BillingEntry } from "@/lib/geo/customerBilling";
import { validUsageRate, type UsageReceipt } from "@/lib/geo/apiUsage";

export class BusinessError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
let connection: DatabaseSync | undefined;
export function db() {
  if (connection) return connection;
  const file = resolve(process.env.FLYGEO_BUSINESS_DB || ".flygeo-business/workspace.sqlite");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(file);
  sql.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS credentials (subject TEXT PRIMARY KEY, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, subject TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_subject ON sessions(subject);
    CREATE TABLE IF NOT EXISTS workspace_views (
      digest TEXT PRIMARY KEY, parent TEXT NOT NULL, target TEXT NOT NULL, office TEXT NOT NULL,
      pending INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS views_parent ON workspace_views(parent);
    CREATE TABLE IF NOT EXISTS billing (id TEXT PRIMARY KEY, customer TEXT NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS billing_customer ON billing(customer);
    CREATE TABLE IF NOT EXISTS usage (id TEXT PRIMARY KEY, customer TEXT, at INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS usage_date ON usage(at);
    CREATE INDEX IF NOT EXISTS usage_customer_date ON usage(customer,at);
    CREATE TABLE IF NOT EXISTS instant_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, customer TEXT NOT NULL, reserved_until INTEGER);
    CREATE INDEX IF NOT EXISTS instant_reports_customer ON instant_reports(customer,reserved_until);
    CREATE TABLE IF NOT EXISTS retest_plans (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, brand TEXT NOT NULL, article TEXT NOT NULL,
      state TEXT NOT NULL, snapshot TEXT NOT NULL, created INTEGER NOT NULL, message TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS retest_account ON retest_plans(owner,brand,article);
    CREATE TABLE IF NOT EXISTS retest_runs (
      plan TEXT NOT NULL, day INTEGER NOT NULL, due INTEGER NOT NULL, deadline INTEGER,
      state TEXT NOT NULL, started INTEGER, finished INTEGER, reserved INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '', round_id TEXT, result TEXT, signal TEXT, PRIMARY KEY(plan,day)
    );
    CREATE INDEX IF NOT EXISTS retest_due ON retest_runs(state,due);
    CREATE TABLE IF NOT EXISTS strategy_settings (
      owner TEXT NOT NULL, brand TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      since INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,brand)
    );
    CREATE TABLE IF NOT EXISTS report_links (
      id TEXT PRIMARY KEY, manager TEXT NOT NULL, ownerHash TEXT NOT NULL, mode TEXT NOT NULL,
      expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, options TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS current_report ON report_links(manager) WHERE mode='live' AND revoked=0;
    CREATE TABLE IF NOT EXISTS report_views (
      link TEXT NOT NULL, visitor TEXT NOT NULL, event TEXT NOT NULL, PRIMARY KEY(link,visitor,event)
    );
    CREATE TABLE IF NOT EXISTS signups (customer TEXT PRIMARY KEY, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS quick_segments (visit TEXT PRIMARY KEY, entry TEXT NOT NULL, device TEXT NOT NULL, available INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS quick_events (visit TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(visit,action));
    CREATE TABLE IF NOT EXISTS quick_visits (
      id TEXT PRIMARY KEY, visitor TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL,
      data TEXT, viewed INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0,
      booked INTEGER NOT NULL DEFAULT 0, started INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS quick_recent ON quick_visits(created);
    CREATE TABLE IF NOT EXISTS quick_calls (visit TEXT NOT NULL, visitor TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS quick_budget ON quick_calls(at);
    CREATE INDEX IF NOT EXISTS quick_calls_visit ON quick_calls(visit);
    CREATE TABLE IF NOT EXISTS sales_leads (id TEXT PRIMARY KEY, created INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS leads_recent ON sales_leads(created);
    CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts (account TEXT PRIMARY KEY, failures INTEGER NOT NULL, until INTEGER NOT NULL);`);
  connection = sql;
  return sql;
}
export function atomic<T>(fn: () => T, commit = true) {
  db().exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db().exec(commit ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (e) {
    db().exec("ROLLBACK");
    throw e;
  }
}
export function rows<T>(query: string, ...args: (string | number)[]): T[] {
  return db()
    .prepare(query)
    .all(...args)
    .map((r) => JSON.parse(String(r.data)));
}
export function customers() {
  return rows<AdminTenantRecord>("SELECT data FROM customers ORDER BY rowid DESC");
}
export function customer(id: string) {
  return rows<AdminTenantRecord>("SELECT data FROM customers WHERE id=?", id)[0];
}
export function bills(id?: string) {
  return id === undefined
    ? rows<BillingEntry>("SELECT data FROM billing")
    : rows<BillingEntry>("SELECT data FROM billing WHERE customer=?", id);
}
export function usageSince(since: number, id?: string) {
  return id === undefined
    ? rows<UsageReceipt>("SELECT data FROM usage WHERE at>=? ORDER BY at", since)
    : rows<UsageReceipt>("SELECT data FROM usage WHERE at>=? AND customer=? ORDER BY at", since, id);
}
export function customerUsageCounts(id: string) {
  // A single probe request can contain many model calls. Count individual receipt items.
  const counts = db().prepare(`
    SELECT count(*) AS calls,
      count(*) FILTER (WHERE json_extract(u.data, '$.feature')='probe' AND i.value->>'kind'='model') AS probes,
      count(*) FILTER (WHERE json_extract(u.data, '$.feature')='content' AND i.value->>'kind'='model') AS articles
    FROM usage u, json_each(u.data, '$.items') i
    WHERE u.customer=? AND u.at BETWEEN 0 AND ?`).get(id, Date.now())!;
  return { calls: Number(counts.calls), probes: Number(counts.probes), articles: Number(counts.articles) };
}
export function settings() {
  return Object.fromEntries(
    db()
      .prepare("SELECT id,data FROM settings")
      .all()
      .map((r) => [r.id, JSON.parse(String(r.data))]),
  );
}
export function readSetting<T>(key: string): T | undefined {
  const row = db().prepare("SELECT data FROM settings WHERE id=?").get(key);
  return row ? JSON.parse(String(row.data)) : undefined;
}
export function writeSetting(key: string, value: unknown) {
  if (key === "creditCosts") {
    const costs = value as Record<string, number>;
    if (!costs || Object.keys(DEFAULT_CREDIT_COSTS).some(k => !Number.isFinite(costs[k]) || costs[k] < 0))
      throw new BusinessError("功能点数须为非负数。");
  }
  if (key === "apiUsageRates" && (!value || typeof value !== "object" || Array.isArray(value) ||
    !Object.values(value).every(validUsageRate))) throw new BusinessError("API 参考单价须为非负数。");
  if (key === "brandOwners") {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new BusinessError("品牌归属格式无效。");
    const known = new Set(customers().map(t => t.id));
    for (const owner of Object.values(value)) {
      if (typeof owner !== "string" || !known.has(owner)) throw new BusinessError("品牌关联的客户不存在。");
    }
  }
  db()
    .prepare("INSERT INTO settings VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data")
    .run(key, JSON.stringify(value));
}
export function storeCustomer(t: AdminTenantRecord) {
  if (
    !t ||
    typeof t.id !== "string" ||
    !/^[\w-]{1,180}$/.test(t.id) ||
    t.id === "staff" ||
    typeof t.email !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.email) ||
    t.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() ||
    !t.companyName?.trim() ||
    !Number.isSafeInteger(t.credits) ||
    t.credits < 0 ||
    !["active", "suspended"].includes(t.status) ||
    !t.planId ||
    !Number.isFinite(Date.parse(t.createdAt)) ||
    (t.followUps &&
      (!Array.isArray(t.followUps) ||
        t.followUps.some((f) => !f?.note?.trim() || !Number.isFinite(Date.parse(f.at)))))
  )
    throw new BusinessError("客户资料无效。");
  const owner = db().prepare("SELECT id FROM customers WHERE email=? COLLATE NOCASE").get(t.email);
  if (owner && owner.id !== t.id) throw new BusinessError("该客户邮箱已被使用。", 409);
  db()
    .prepare(
      "INSERT INTO customers VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email,data=excluded.data",
    )
    .run(t.id, t.email, JSON.stringify(t));
  if (t.status === "suspended") revoke(t.id);
}
export function writeBills(incoming: BillingEntry[], original?: BillingEntry) {
  if (!Array.isArray(incoming) || !incoming.length) throw new BusinessError("请选择账务记录。");
  const known = new Set(customers().map((t) => t.id));
  const change = prepareBillingChange(bills(), incoming, known, calendarDate(), original);
  if (original && change.changes.length && billingKey(original) !== billingKey(incoming[0]))
    db().prepare("DELETE FROM billing WHERE id=?").run(billingKey(original));
  const put = db().prepare("INSERT OR REPLACE INTO billing VALUES(?,?,?)");
  for (const r of change.changes) put.run(billingKey(r), r.tenantId, JSON.stringify(r));
  return { saved: change.changes.length, skipped: change.skipped };
}
export function recordReceipt(r: UsageReceipt) {
  if (
    typeof r?.id !== "string" || !r.id.trim() ||
    !Number.isSafeInteger(r.at) ||
    r.at < 0 || !Number.isFinite(new Date(r.at).getTime()) ||
    typeof r.feature !== "string" || !r.feature.trim() ||
    !Array.isArray(r.items) ||
    !r.items.length ||
    r.items.some(
      (i) =>
        !i ||
        !["model", "service"].includes(i.kind) ||
        typeof i.provider !== "string" ||
        typeof i.model !== "string" ||
        [i.input, i.output].some((n) => n !== null && (!Number.isSafeInteger(n) || n < 0)),
    )
  )
    throw new BusinessError("用量回执格式无效。");
  if (r.tenantId != null && typeof r.tenantId !== "string") throw new BusinessError("回执客户编号格式无效。");
  // Old ledgers also used an empty string for unassigned calls.
  const owner = r.tenantId || null;
  const written = db().prepare(`
    INSERT INTO usage (id, customer, at, data)
    SELECT ?, ?, ?, ? WHERE ? IS NULL OR ?=? OR EXISTS (SELECT 1 FROM customers WHERE id=?)
  `).run(r.id, owner, r.at, JSON.stringify(r), owner, ADMIN_WORKSPACE_ID, owner, owner);
  if (!written.changes) throw new BusinessError("回执关联的客户不存在：" + r.id);
}
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function secretEqual(a: string, b: string) {
  return timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
}
function revoke(id: string) {
  db().prepare("DELETE FROM workspace_views WHERE target=?").run(id);
  db().prepare("DELETE FROM sessions WHERE subject=?").run(id);
}
export function changePassword(id: string, password: string) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256)
    throw new BusinessError("密码需为 12 至 256 位。");
  const salt = randomBytes(16).toString("hex");
  const hash = salt + ":" + scryptSync(password, salt, 32).toString("hex");
  db().prepare("INSERT OR REPLACE INTO credentials VALUES(?,?)").run(id, hash);
  revoke(id);
}
export function validPassword(id: string, password: string) {
  const record = db().prepare("SELECT hash FROM credentials WHERE subject=?").get(id);
  if (id === "staff" && !record)
    return Boolean(
      process.env.FLYGEO_ADMIN_PASSWORD && secretEqual(password, process.env.FLYGEO_ADMIN_PASSWORD),
    );
  const [salt, hash] = String(record?.hash || "anonymous:invalid").split(":");
  return secretEqual(scryptSync(password, salt, 32).toString("hex"), hash);
}
export function login(role: "staff" | "customer", email: string, password: string) {
  if (typeof email !== "string" || typeof password !== "string" || password.length > 256)
    throw new BusinessError("登录信息无效。", 401);
  const account = email.trim().toLowerCase();
  const t = db().prepare("SELECT id FROM customers WHERE email=?").get(account);
  const id =
    role === "staff" && account === SUPER_ADMIN_EMAIL.toLowerCase()
      ? "staff"
      : role === "customer" && t
        ? String(t.id)
        : "";
  const key = digest(role + "/" + (id || "unknown"));
  const now = Date.now();
  const prior = db().prepare("SELECT * FROM attempts WHERE account=?").get(key);
  if (prior && Number(prior.until) > now && Number(prior.failures) >= 15)
    throw new BusinessError("请稍后再试。", 429);
  const valid = validPassword(id, password);
  if (!id || !valid || (role === "customer" && customer(id)?.status !== "active")) {
    const failures = prior && Number(prior.until) > now ? Number(prior.failures) + 1 : 1;
    db()
      .prepare("INSERT OR REPLACE INTO attempts VALUES(?,?,?)")
      .run(key, failures, failures === 1 ? now + 600000 : Number(prior!.until));
    throw new BusinessError("账号或密码无效。", 401);
  }
  db().prepare("DELETE FROM attempts WHERE account=?").run(key);
  db().prepare("DELETE FROM sessions WHERE expires<=?").run(now);
  const token = randomBytes(32).toString("hex");
  db()
    .prepare("INSERT INTO sessions VALUES(?,?,?)")
    .run(digest(token), id, now + 12 * 3600000);
  return token;
}
export function cookieToken(req: Request, role: "staff" | "customer") {
  return (req.headers.get("cookie") || "").match(
    new RegExp("(?:^|;\\s*)flygeo_" + role + "=([a-f0-9]{64})(?:;|$)"),
  )?.[1];
}
export function subject(req: Request, role: "staff" | "customer") {
  const token = cookieToken(req, role);
  if (!token) return null;
  const s = db()
    .prepare("SELECT subject FROM sessions WHERE digest=? AND expires>?")
    .get(digest(token), Date.now());
  const id = String(s?.subject || "");
  if (role === "staff") return id === "staff" ? id : null;
  return id && id !== "staff" && customer(id)?.status === "active" ? id : null;
}
export function logout(req: Request, role: "staff" | "customer") {
  db()
    .prepare("DELETE FROM sessions WHERE digest=?")
    .run(digest(cookieToken(req, role) || ""));
}
