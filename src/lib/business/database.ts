import { clearUnusedPreset } from "@/data/gatewayTemplates";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { AdminTenantRecord, DistributionGateway } from "@/types/geo";
import { ADMIN_WORKSPACE_ID, DEFAULT_CREDIT_COSTS } from "@/data/pricing";
import { billingKey, calendarDate, prepareBillingChange, type BillingEntry } from "@/lib/geo/customerBilling";
import { validUsageRate, type UsageReceipt } from "@/lib/geo/apiUsage";
import { isStaffEmail, staffEmail } from "./adminIdentity";
import { applyMigrations } from "./schemaMigrations";
import { decryptSecret, encryptSecret, MASKED_SECRET } from "./secrets";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  totpUri,
  verifyTotp,
} from "./mfa";

const scryptAsync = promisify(scrypt);

export class BusinessError extends Error {
  constructor(
    message: string,
    public status = 400,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

let connection: DatabaseSync | undefined;
let connectionFile: string | undefined;

export function dbFilePath() {
  return resolve(process.env.FLYGEO_BUSINESS_DB || ".flygeo-business/workspace.sqlite");
}

export function db() {
  const file = dbFilePath();
  if (connection && connectionFile === file) return connection;
  if (connection && connectionFile !== file) {
    try {
      connection.close();
    } catch {
      /* Ignore close error during path switch in tests */
    }
    connection = undefined;
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(file);
  sql.exec("PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
  applyMigrations(sql);
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Non-POSIX or read-only metadata filesystem */
  }
  connection = sql;
  connectionFile = file;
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
  const counts = db()
    .prepare(
      `SELECT count(*) AS calls,
        count(*) FILTER (WHERE json_extract(u.data, '$.feature')='probe' AND i.value->>'kind'='model') AS probes,
        count(*) FILTER (WHERE json_extract(u.data, '$.feature')='content' AND i.value->>'kind'='model') AS articles
      FROM usage u, json_each(u.data, '$.items') i
      WHERE u.customer=? AND u.at BETWEEN 0 AND ?`,
    )
    .get(id, Date.now())!;
  return { calls: Number(counts.calls), probes: Number(counts.probes), articles: Number(counts.articles) };
}

// Unknown historical charges must never be reconstructed from current tariffs.
export function creditStatement(customerId: string, page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) throw new BusinessError("账单页码无效。");
  const sql = db();
  const size = 25;
  const totals = sql.prepare(`SELECT
    COALESCE(SUM(reserved - refunded),0) AS net,
    COALESCE(SUM(refunded),0) AS refunded,
    COALESCE(SUM(reserved) FILTER (WHERE settled IS NULL),0) AS pending,
    COALESCE(SUM(reserved),0) AS reserved
    FROM credit_receipts WHERE customer=?`).get(customerId)!;
  const records = sql.prepare(`
    SELECT id, feature, at, price, hosted, personal, reserved, refunded, settled
    FROM credit_receipts WHERE customer=?
    UNION ALL
    SELECT u.id, u.data->>'feature', u.at, NULL,NULL,NULL,NULL,NULL,NULL
    FROM usage u WHERE u.customer=? AND u.data->>'feature' IN ('probe','content','keyword-mining')
    AND NOT EXISTS (SELECT 1 FROM credit_receipts c WHERE c.id=u.id AND c.customer=u.customer)
    ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(customerId, customerId, size + 1, size * (page - 1));
  return {
    page, hasMore: records.length > size, net: Number(totals.net), refunded: Number(totals.refunded),
    pending: Number(totals.pending), reserved: Number(totals.reserved),
    rows: records.slice(0, size).map(row => ({
      id: String(row.id), feature: String(row.feature), at: Number(row.at),
      price: row.price == null ? null : Number(row.price), hosted: Number(row.hosted), personal: Number(row.personal),
      reserved: row.reserved == null ? null : Number(row.reserved),
      refunded: row.refunded == null ? null : Number(row.refunded),
      settled: row.settled == null ? null : Number(row.settled),
      net: row.refunded == null ? null : Number(row.reserved) - Number(row.refunded),
    })),
  };
}

function decryptGatewaysList(raw: unknown): DistributionGateway[] {
  if (!Array.isArray(raw)) return [];
  const file = dbFilePath();
  return raw.map((item) => {
    const g = clearUnusedPreset(item as DistributionGateway);
    return {
      ...g,
      apiKey: decryptSecret(g.apiKey, file),
      apiSecret: decryptSecret(g.apiSecret, file),
      extraHeadersJson: decryptSecret(g.extraHeadersJson, file),
    };
  });
}

export function maskGatewaysList(raw: unknown): DistributionGateway[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const g = item as DistributionGateway;
    return {
      ...g,
      apiKey: g.apiKey ? MASKED_SECRET : "",
      apiSecret: g.apiSecret ? MASKED_SECRET : "",
      extraHeadersJson: g.extraHeadersJson ? MASKED_SECRET : "",
    };
  });
}

function encryptGatewaysForSave(incoming: unknown): DistributionGateway[] {
  if (!Array.isArray(incoming)) throw new BusinessError("网关配置格式无效。");
  const file = dbFilePath();
  const prevRow = db().prepare("SELECT data FROM settings WHERE id='distributionGateways'").get();
  const prevMap = new Map<string, DistributionGateway>(
    prevRow ? decryptGatewaysList(JSON.parse(String(prevRow.data))).map((g) => [g.id, g]) : [],
  );
  return incoming.map((item) => {
    const g = item as DistributionGateway;
    const prev = prevMap.get(g.id);
    const keepOrSet = (val: string | undefined, prevVal: string | undefined) => {
      if (val === MASKED_SECRET) return prevVal ?? "";
      return val ?? "";
    };
    return {
      ...g,
      apiKey: encryptSecret(keepOrSet(g.apiKey, prev?.apiKey), file),
      apiSecret: encryptSecret(keepOrSet(g.apiSecret, prev?.apiSecret), file),
      extraHeadersJson: encryptSecret(keepOrSet(g.extraHeadersJson, prev?.extraHeadersJson), file),
    };
  });
}

export function settings() {
  const map: Record<string, unknown> = {};
  for (const r of db().prepare("SELECT id,data FROM settings").all()) {
    const id = String(r.id);
    const parsed = JSON.parse(String(r.data));
    map[id] = id === "distributionGateways" ? decryptGatewaysList(parsed) : parsed;
  }
  return map;
}

export function maskedSettings() {
  const all = settings();
  if ("distributionGateways" in all) {
    all.distributionGateways = maskGatewaysList(all.distributionGateways);
  }
  return all;
}

export function readSetting<T>(key: string): T | undefined {
  const row = db().prepare("SELECT data FROM settings WHERE id=?").get(key);
  if (!row) return undefined;
  const parsed = JSON.parse(String(row.data));
  return (key === "distributionGateways" ? decryptGatewaysList(parsed) : parsed) as T;
}

export function writeSetting(key: string, value: unknown) {
  if (key === "creditCosts") {
    const costs = value as Record<string, number>;
    if (!costs || Object.keys(DEFAULT_CREDIT_COSTS).some((k) => !Number.isSafeInteger(costs[k]) || costs[k] < 0))
      throw new BusinessError("功能点数须为非负整数。");
  }
  if (
    key === "apiUsageRates" &&
    (!value || typeof value !== "object" || Array.isArray(value) || !Object.values(value).every(validUsageRate))
  )
    throw new BusinessError("API 参考单价须为非负数。");
  if (key === "brandOwners") {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new BusinessError("品牌归属格式无效。");
    const known = new Set(customers().map((t) => t.id));
    for (const owner of Object.values(value)) {
      if (typeof owner !== "string" || !known.has(owner)) throw new BusinessError("品牌关联的客户不存在。");
    }
  }
  const toStore = key === "distributionGateways" ? encryptGatewaysForSave(value) : value;
  db()
    .prepare("INSERT INTO settings VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data")
    .run(key, JSON.stringify(toStore));
}

export function storeCustomer(t: AdminTenantRecord) {
  if (
    !t ||
    typeof t.id !== "string" ||
    !/^[\w-]{1,180}$/.test(t.id) ||
    t.id === "staff" ||
    typeof t.email !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.email) ||
    isStaffEmail(t.email) ||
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
  const affectedTenants = new Set<string>();
  for (const r of incoming) if (typeof r?.tenantId === "string" && r.tenantId) affectedTenants.add(r.tenantId);
  if (original?.tenantId) affectedTenants.add(original.tenantId);
  const existing =
    affectedTenants.size > 0 && affectedTenants.size <= 50
      ? [...affectedTenants].flatMap((tid) => bills(tid))
      : bills();
  const change = prepareBillingChange(existing, incoming, known, calendarDate(), original);
  if (original && change.changes.length && billingKey(original) !== billingKey(incoming[0]))
    db().prepare("DELETE FROM billing WHERE id=?").run(billingKey(original));
  const put = db().prepare("INSERT OR REPLACE INTO billing VALUES(?,?,?)");
  for (const r of change.changes) put.run(billingKey(r), r.tenantId, JSON.stringify(r));
  return { saved: change.changes.length, skipped: change.skipped };
}

export function recordReceipt(r: UsageReceipt) {
  if (
    typeof r?.id !== "string" ||
    !r.id.trim() ||
    !Number.isSafeInteger(r.at) ||
    r.at < 0 ||
    !Number.isFinite(new Date(r.at).getTime()) ||
    typeof r.feature !== "string" ||
    !r.feature.trim() ||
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
  const written = db()
    .prepare(
      `INSERT INTO usage (id, customer, at, data)
      SELECT ?, ?, ?, ? WHERE ? IS NULL OR ?=? OR EXISTS (SELECT 1 FROM customers WHERE id=?)`,
    )
    .run(r.id, owner, r.at, JSON.stringify(r), owner, ADMIN_WORKSPACE_ID, owner, owner);
  if (!written.changes) throw new BusinessError("回执关联的客户不存在：" + r.id);
}

export const digest = (s: string) => createHash("sha256").update(s).digest("hex");

export function secretEqual(a: string, b: string) {
  return timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
}

export function clientIpHash(req?: Request): string {
  if (!req) return "local";
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = req.headers.get("x-real-ip")?.trim();
  const raw = forwarded || real || "local";
  return digest(raw).slice(0, 24);
}

export function recordAudit(actor: string, action: string, detail = "", target = "", ipHash = "") {
  try {
    db()
      .prepare("INSERT INTO audit_logs(at, actor, action, target, detail, ip_hash) VALUES(?,?,?,?,?,?)")
      .run(Date.now(), actor.slice(0, 120), action.slice(0, 80), target.slice(0, 180), detail.slice(0, 500), ipHash.slice(0, 32));
  } catch {
    /* Audit write must not crash non-critical paths if DB is closing */
  }
}

export function listAuditLogs(limit = 150) {
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 500);
  return db()
    .prepare("SELECT id, at, actor, action, target, detail FROM audit_logs ORDER BY id DESC LIMIT ?")
    .all(safeLimit)
    .map((r) => ({
      id: "srv-" + r.id,
      actor: String(r.actor),
      action: String(r.action),
      detail: r.target ? `${r.target}${r.detail ? " · " + r.detail : ""}` : String(r.detail),
      createdAt: new Date(Number(r.at)).toISOString(),
    }));
}

function revoke(id: string) {
  db().prepare("DELETE FROM workspace_views WHERE target=?").run(id);
  db().prepare("DELETE FROM sessions WHERE subject=?").run(id);
}

export function revokeSessions(id: string, actor = staffEmail(), ipHash = "") {
  atomic(() => {
    revoke(id);
    if (id === "staff") db().prepare("DELETE FROM workspace_views").run();
    recordAudit(actor, "强制退出全部会话", "", id, ipHash);
  });
}

export function changePassword(id: string, password: string) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256)
    throw new BusinessError("密码需为 12 至 256 位。");
  const salt = randomBytes(16).toString("hex");
  const hash = salt + ":" + scryptSync(password, salt, 32).toString("hex");
  db().prepare("INSERT OR REPLACE INTO credentials VALUES(?,?)").run(id, hash);
  revoke(id);
}

export async function changePasswordAsync(id: string, password: string) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256)
    throw new BusinessError("密码需为 12 至 256 位。");
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 32)) as Buffer;
  const hash = salt + ":" + derived.toString("hex");
  atomic(() => {
    db().prepare("INSERT OR REPLACE INTO credentials VALUES(?,?)").run(id, hash);
    revoke(id);
  });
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

export async function validPasswordAsync(id: string, password: string) {
  const record = db().prepare("SELECT hash FROM credentials WHERE subject=?").get(id);
  if (id === "staff" && !record)
    return Boolean(
      process.env.FLYGEO_ADMIN_PASSWORD && secretEqual(password, process.env.FLYGEO_ADMIN_PASSWORD),
    );
  const [salt, hash] = String(record?.hash || "anonymous:invalid").split(":");
  const derived = (await scryptAsync(password, salt, 32)) as Buffer;
  return secretEqual(derived.toString("hex"), hash);
}

// --- Optional TOTP MFA for Staff ---
export function mfaStatus(subjectId: string) {
  const row = db().prepare("SELECT enabled, recovery_hashes FROM mfa_factors WHERE subject=?").get(subjectId);
  if (!row || !Number(row.enabled)) return { enabled: false, recoveryRemaining: 0 };
  const hashes = JSON.parse(String(row.recovery_hashes)) as string[];
  return { enabled: true, recoveryRemaining: hashes.length };
}

export function beginMfaSetup(subjectId: string) {
  const secret = generateTotpSecret();
  const codes = generateRecoveryCodes(8);
  const hashes = codes.map((c) => digest(c.toUpperCase()));
  const secretEnc = encryptMfaSecret(secret, dbFilePath());
  db()
    .prepare("INSERT OR REPLACE INTO mfa_factors(subject, secret_enc, recovery_hashes, enabled, updated_at) VALUES(?,?,?,0,?)")
    .run(subjectId, secretEnc, JSON.stringify(hashes), Date.now());
  return {
    secret,
    uri: totpUri(secret, subjectId === "staff" ? staffEmail() : subjectId),
    recoveryCodes: codes,
  };
}

export function confirmMfaSetup(subjectId: string, code: string) {
  const row = db().prepare("SELECT secret_enc FROM mfa_factors WHERE subject=?").get(subjectId);
  if (!row) throw new BusinessError("请先发起双因素认证绑定。");
  const secret = decryptMfaSecret(String(row.secret_enc), dbFilePath());
  if (!verifyTotp(secret, code)) throw new BusinessError("验证码无效或已过期，请核对时间后重试。", 400);
  db().prepare("UPDATE mfa_factors SET enabled=1, updated_at=? WHERE subject=?").run(Date.now(), subjectId);
  recordAudit(staffEmail(), "启用双因素认证 (MFA)", "", subjectId);
  return { enabled: true };
}

function consumeMfaCode(subjectId: string, code: string): boolean {
  const row = db().prepare("SELECT secret_enc, recovery_hashes, enabled FROM mfa_factors WHERE subject=?").get(subjectId);
  if (!row || !Number(row.enabled)) return true;
  const clean = (code || "").trim();
  if (!clean) return false;
  const secret = decryptMfaSecret(String(row.secret_enc), dbFilePath());
  if (verifyTotp(secret, clean)) return true;
  const hashes = JSON.parse(String(row.recovery_hashes)) as string[];
  const hashed = digest(clean.toUpperCase());
  const idx = hashes.findIndex((h) => secretEqual(h, hashed));
  if (idx < 0) return false;
  hashes.splice(idx, 1);
  db()
    .prepare("UPDATE mfa_factors SET recovery_hashes=?, updated_at=? WHERE subject=?")
    .run(JSON.stringify(hashes), Date.now(), subjectId);
  return true;
}

export function disableMfa(subjectId: string, code: string) {
  const row = db().prepare("SELECT enabled FROM mfa_factors WHERE subject=?").get(subjectId);
  if (!row || !Number(row.enabled)) return { enabled: false };
  if (!consumeMfaCode(subjectId, code)) throw new BusinessError("验证码或恢复码无效。", 403);
  db().prepare("DELETE FROM mfa_factors WHERE subject=?").run(subjectId);
  recordAudit(staffEmail(), "停用双因素认证 (MFA)", "", subjectId);
  return { enabled: false };
}

function resolveLoginIdentity(role: "staff" | "customer", email: string) {
  const account = email.trim().toLowerCase();
  const t = db().prepare("SELECT id FROM customers WHERE email=?").get(account);
  const id =
    role === "staff" && isStaffEmail(account)
      ? "staff"
      : role === "customer" && t
        ? String(t.id)
        : "";
  return { account, id };
}

function checkLoginLockout(role: "staff" | "customer", id: string, ipHash: string, now: number) {
  const ipKey = digest(`ip/${role}/${ipHash}`);
  const pairKey = digest(`pair/${role}/${id || "unknown"}/${ipHash}`);
  const ipPrior = db().prepare("SELECT failures, until FROM attempts WHERE account=?").get(ipKey);
  if (ipPrior && Number(ipPrior.until) > now && Number(ipPrior.failures) >= 30) {
    throw new BusinessError("当前网络登录尝试过多，请稍后再试。", 429);
  }
  const pairPrior = db().prepare("SELECT failures, until FROM attempts WHERE account=?").get(pairKey);
  if (pairPrior && Number(pairPrior.until) > now && Number(pairPrior.failures) >= 10) {
    throw new BusinessError("请稍后再试。", 429);
  }
  return { ipKey, pairKey, ipPrior, pairPrior };
}

function recordLoginFailure(
  lockout: ReturnType<typeof checkLoginLockout>,
  now: number,
) {
  const bump = (key: string, prior: Record<string, unknown> | undefined) => {
    const failures = prior && Number(prior.until) > now ? Number(prior.failures) + 1 : 1;
    db()
      .prepare("INSERT OR REPLACE INTO attempts VALUES(?,?,?)")
      .run(key, failures, failures === 1 ? now + 600_000 : Number(prior!.until));
  };
  bump(lockout.ipKey, lockout.ipPrior);
  bump(lockout.pairKey, lockout.pairPrior);
}

function finalizeLogin(
  role: "staff" | "customer",
  id: string,
  lockout: ReturnType<typeof checkLoginLockout>,
  now: number,
  ipHash: string,
  totp?: string,
) {
  if (role === "staff") {
    const status = mfaStatus("staff");
    if (status.enabled) {
      if (!totp?.trim()) {
        throw new BusinessError("请输入双因素验证码或恢复码。", 401, { mfaRequired: true });
      }
      if (!consumeMfaCode("staff", totp)) {
        recordLoginFailure(lockout, now);
        recordAudit(staffEmail(), "后台登录 MFA 校验失败", "", "staff", ipHash);
        throw new BusinessError("双因素验证码或恢复码无效。", 401, { mfaRequired: true });
      }
    }
  }
  db().prepare("DELETE FROM attempts WHERE account=?").run(lockout.pairKey);
  db().prepare("DELETE FROM sessions WHERE expires<=?").run(now);
  const token = randomBytes(32).toString("hex");
  db()
    .prepare("INSERT INTO sessions VALUES(?,?,?)")
    .run(digest(token), id, now + 12 * 3600000);
  if (role === "staff") recordAudit(staffEmail(), "后台登录成功", "", "staff", ipHash);
  return token;
}

export function login(
  role: "staff" | "customer",
  email: string,
  password: string,
  opts?: { ipHash?: string; totp?: string },
) {
  if (typeof email !== "string" || typeof password !== "string" || password.length > 256)
    throw new BusinessError("登录信息无效。", 401);
  const { id } = resolveLoginIdentity(role, email);
  const ipHash = opts?.ipHash || "local";
  const now = Date.now();
  const lockout = checkLoginLockout(role, id, ipHash, now);
  const valid = validPassword(id, password);
  if (!id || !valid || (role === "customer" && customer(id)?.status !== "active")) {
    recordLoginFailure(lockout, now);
    if (role === "staff") recordAudit(email.trim().toLowerCase(), "后台登录失败", "", "staff", ipHash);
    throw new BusinessError("账号或密码无效。", 401);
  }
  return finalizeLogin(role, id, lockout, now, ipHash, opts?.totp);
}

export async function loginAsync(
  role: "staff" | "customer",
  email: string,
  password: string,
  opts?: { ipHash?: string; totp?: string },
) {
  if (typeof email !== "string" || typeof password !== "string" || password.length > 256)
    throw new BusinessError("登录信息无效。", 401);
  const { id } = resolveLoginIdentity(role, email);
  const ipHash = opts?.ipHash || "local";
  const now = Date.now();
  const lockout = checkLoginLockout(role, id, ipHash, now);
  const valid = await validPasswordAsync(id, password);
  if (!id || !valid || (role === "customer" && customer(id)?.status !== "active")) {
    recordLoginFailure(lockout, now);
    if (role === "staff") recordAudit(email.trim().toLowerCase(), "后台登录失败", "", "staff", ipHash);
    throw new BusinessError("账号或密码无效。", 401);
  }
  return finalizeLogin(role, id, lockout, now, ipHash, opts?.totp);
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
  if (role === "staff") recordAudit(staffEmail(), "后台退出登录", "", "staff", clientIpHash(req));
}
