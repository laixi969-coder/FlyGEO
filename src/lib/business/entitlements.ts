import { ADMIN_WORKSPACE_ID, DEFAULT_CREDIT_COSTS, DEFAULT_PRICING_PLANS } from "@/data/pricing";
import { rateKey, validUsageRate, type UsageRates, type UsageReceipt } from "@/lib/geo/apiUsage";
import { calendarDate } from "@/lib/geo/customerBilling";
import { logEvent } from "@/lib/server/logger";
import { outboundFetch } from "@/lib/server/outbound";
import type { CreditCostConfig, PricingPlan } from "@/types/geo";
import { atomic, BusinessError, customer, db, readSetting, recordReceipt, storeCustomer, usageSince } from "./database";

const DAY_MS = 86_400_000;
const sentAlerts = new Set<string>();

export function personalKeysOnly(id?: string) {
  if (!id) return false;
  const isSelfSignup = Boolean(db().prepare("SELECT 1 FROM signups WHERE customer=?").get(id));
  const planId = customer(id)?.planId;
  return isSelfSignup && (planId === "cn-free" || planId === "global-free");
}

function allowance(value: number, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isFinite(value) ? Math.max(0, Math.min(maximum, Math.floor(value))) : 0;
}

export function customerPlans() {
  const plans = readSetting<PricingPlan[]>("pricingPlans") ?? DEFAULT_PRICING_PLANS;
  return plans.map((plan) => {
    const preset = DEFAULT_PRICING_PLANS.find((p) => p.id === plan.id);
    return {
      ...preset,
      ...plan,
      instantReportQuota: allowance(plan.instantReportQuota ?? preset?.instantReportQuota ?? 3),
      commentAuditPerRound: allowance(plan.commentAuditPerRound ?? preset?.commentAuditPerRound ?? 15, 30),
      competitorIdentityPairs: allowance(plan.competitorIdentityPairs ?? preset?.competitorIdentityPairs ?? 8, 20),
      siteAuditPagesPerMonth: allowance(plan.siteAuditPagesPerMonth ?? preset?.siteAuditPagesPerMonth ?? 10, 500),
      engineLimit: allowance(plan.engineLimit ?? preset?.engineLimit ?? 3, 20),
      monthlyReportIncluded: (plan.monthlyReportIncluded ?? preset?.monthlyReportIncluded ?? true) === true,
    };
  });
}

export function signupPlan() {
  if (process.env.FLYGEO_SIGNUP_ENABLED === "0") return undefined;
  return customerPlans().find((p) => p.id === "cn-free" && p.enabled && p.monthlyPrice === 0);
}

// A private, non-saleable plan. No customer row or customer credentials are created.
export const adminPlan = {
  ...DEFAULT_PRICING_PLANS.find((p) => p.id === "cn-pro")!,
  id: ADMIN_WORKSPACE_ID,
  name: "管理员专属",
  enabled: false,
  monthlyPrice: 0,
  includedCredits: 0,
  instantReportQuota: 0,
  commentAuditPerRound: 30,
  competitorIdentityPairs: 20,
  siteAuditPagesPerMonth: 500,
  engineLimit: 20,
  monthlyReportIncluded: true,
};

export function customerPlan(id: string) {
  if (id === ADMIN_WORKSPACE_ID) return adminPlan;
  const account = customer(id);
  if (account?.status !== "active") throw new BusinessError("请登录客户账户。", 401);
  const plan = customerPlans().find((p) => p.id === account.planId);
  if (!plan) throw new BusinessError("当前客户套餐未配置，请联系客户经理。", 403);
  return plan;
}

export function creditCostConfig(): CreditCostConfig {
  return readSetting<CreditCostConfig>("creditCosts") ?? DEFAULT_CREDIT_COSTS;
}

export function instantReportsUsed(customerId: string) {
  return Number(
    db()
      .prepare("SELECT count(*) AS used FROM instant_reports WHERE customer=? AND reserved_until IS NULL")
      .get(customerId)!.used,
  );
}

export function customerDailyServerCallsLimit(): number {
  const raw = process.env.FLYGEO_CUSTOMER_DAILY_CALLS;
  if (raw === undefined || raw === "") return 500;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : 500;
}

export function customerDailyUsageCalls(customerId: string, now = Date.now()): number {
  const startOfUtcDay = Math.floor(now / DAY_MS) * DAY_MS;
  const row = db()
    .prepare(
      `SELECT count(*) AS calls
      FROM usage u, json_each(u.data, '$.items') i
      WHERE u.customer=? AND u.at>=?`,
    )
    .get(customerId, startOfUtcDay);
  return Number(row?.calls ?? 0);
}

function monthStartTimestamp(now = Date.now()): { month: string; since: number } {
  const day = calendarDate(now);
  const month = day.slice(0, 7);
  // Start slightly earlier than UTC month boundary to cover Asia/Shanghai (+08:00).
  const since = Date.parse(`${month}-01T00:00:00+08:00`);
  return { month, since: Number.isFinite(since) ? since : now - 31 * DAY_MS };
}

function receiptCostCny(receipt: UsageReceipt, rates: UsageRates): number {
  let sum = 0;
  for (const item of receipt.items) {
    const rate = rates[rateKey(item)];
    if (!validUsageRate(rate)) continue;
    if (item.kind === "service") {
      sum += rate.input;
    } else if (item.input !== null && item.output !== null) {
      sum += (item.input * rate.input + item.output * rate.output) / 1_000_000;
    }
  }
  return sum;
}

function notifyBudgetAlert(month: string, level: "80%" | "100%", spent: number, budget: number) {
  const key = `${month}:${level}`;
  if (sentAlerts.has(key)) return;
  sentAlerts.add(key);
  logEvent("warn", "budget.threshold_reached", { month, level, spent: Number(spent.toFixed(4)), budget });
  const webhook = process.env.FLYGEO_ALERT_WEBHOOK_URL?.trim();
  if (!webhook) return;
  void outboundFetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      event: "flygeo.budget.alert",
      month,
      level,
      spentCny: Number(spent.toFixed(4)),
      budgetCny: budget,
      at: new Date().toISOString(),
    }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
}

/**
 * Enforces hard platform spending guardrails whenever a customer uses
 * server-hosted API keys (never blocks customers supplying their own keys).
 */
export function assertServerKeyBudget(customerId: string | undefined, plannedCalls = 1, now = Date.now()) {
  if (!customerId || customerId === ADMIN_WORKSPACE_ID) return;

  // 1. Per-customer daily call hard cap
  const dailyCap = customerDailyServerCallsLimit();
  if (dailyCap > 0) {
    const usedToday = customerDailyUsageCalls(customerId, now);
    if (usedToday + plannedCalls > dailyCap) {
      logEvent("warn", "entitlement.daily_cap_blocked", { customerId, usedToday, plannedCalls, dailyCap });
      throw new BusinessError(`已达到每日服务端调用上限（${dailyCap} 次），请明日再试或配置自有 API Key。`, 429);
    }
  }

  // 2. Workspace monthly API budget hard cap (if configured by admin)
  const budget = readSetting<number | null>("monthlyApiBudget");
  if (typeof budget === "number" && Number.isFinite(budget) && budget > 0) {
    const rates = readSetting<UsageRates>("apiUsageRates") ?? {};
    const { month, since } = monthStartTimestamp(now);
    const receipts = usageSince(since);
    let spent = 0;
    for (const r of receipts) spent += receiptCostCny(r, rates);
    if (spent >= budget) {
      notifyBudgetAlert(month, "100%", spent, budget);
      throw new BusinessError("平台本月 API 预算已达上限，请联系管理员调整或改用自有模型密钥。", 429);
    }
    if (spent >= budget * 0.8) {
      notifyBudgetAlert(month, "80%", spent, budget);
    }
  }
}

export type CreditOrder = {
  id: string;
  customerId: string;
  operation: string;
  feature: "probe" | "content" | "keyword-mining" | "auto-retest";
  price: number;
  hosted: number;
  personal: number;
};

// The reservation and the balance change must survive (or fail) together.
export function reserveServerCredits(order: CreditOrder) {
  const { id, customerId, operation, feature, price, hosted, personal } = order;
  const amount = hosted * price;
  if (![price, hosted, personal, amount].every(n => Number.isSafeInteger(n) && n >= 0))
    throw new BusinessError("调用数量或计费单价无效。");
  if (!/^[a-zA-Z0-9_.:-]{1,180}$/.test(operation)) throw new BusinessError("调用编号无效。");
  atomic(() => {
    const duplicate = db().prepare("SELECT id FROM credit_receipts WHERE customer=? AND operation=?")
      .get(customerId, operation);
    if (duplicate) throw new BusinessError(`此操作已受理，请在账户页核对回执 ${duplicate.id}。`, 409);
    const account = customer(customerId);
    if (!account || account.status !== "active") throw new BusinessError("请登录客户账户。", 401);
    if (account.credits < amount)
      throw new BusinessError(`算力点数余额不足（需要 ${amount} 点，当前剩余 ${account.credits} 点），请充值或配置自有 API Key。`, 402);
    db().prepare(`INSERT INTO credit_receipts (id, customer, operation, feature, at, price, hosted, personal, reserved)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id, customerId, operation, feature, Date.now(), price, hosted, personal, amount);
    if (amount) storeCustomer({ ...account, credits: account.credits - amount });
  });
}

export function settleServerCredits(id: string, customerId: string, succeeded: number, receipt?: UsageReceipt) {
  return atomic(() => {
    const row = db().prepare("SELECT * FROM credit_receipts WHERE id=? AND customer=?").get(id, customerId);
    if (!row || !Number.isSafeInteger(succeeded) || succeeded < 0 || succeeded > Number(row.hosted))
      throw new BusinessError("点数结算与预扣记录不一致。", 409);
    const net = succeeded * Number(row.price);
    const refunded = Number(row.reserved) - net;
    if (row.settled !== null) {
      if (Number(row.refunded) !== refunded) throw new BusinessError("此回执已按不同金额结算。", 409);
    } else {
      if (receipt) {
        if (receipt.id !== id || receipt.tenantId !== customerId) throw new BusinessError("调用与结算回执不匹配。", 409);
        recordReceipt(receipt);
      }
      if (refunded) {
        const account = customer(customerId);
        if (!account) throw new BusinessError("退款账户不存在。", 409);
        storeCustomer({ ...account, credits: account.credits + refunded });
      }
      db().prepare("UPDATE credit_receipts SET refunded=?, settled=? WHERE id=?").run(refunded, Date.now(), id);
    }
    return { id, reserved: Number(row.reserved), refunded, net };
  });
}

export function consumeSiteAuditQuota(customerId: string | undefined, now = Date.now()) {
  if (!customerId || customerId === ADMIN_WORKSPACE_ID) return;
  const plan = customerPlan(customerId);
  const limit = plan.siteAuditPagesPerMonth;
  const month = calendarDate(now).slice(0, 7);
  atomic(() => {
    const sql = db();
    const row = sql
      .prepare("SELECT count FROM site_audit_usage WHERE customer=? AND month=?")
      .get(customerId, month);
    const used = Number(row?.count ?? 0);
    if (used >= limit) {
      throw new BusinessError(`当前套餐每月最多体检 ${limit} 页，本月额度已用完。`, 403);
    }
    sql
      .prepare(
        "INSERT INTO site_audit_usage(customer, month, count) VALUES(?,?,1) ON CONFLICT(customer, month) DO UPDATE SET count=count+1",
      )
      .run(customerId, month);
  });
}

export async function withReportAllowance<T extends object>(
  customerId: string | undefined,
  type: "instant" | "monthly",
  generate: () => Promise<T>,
) {
  if (!customerId || customerId === ADMIN_WORKSPACE_ID) return generate();
  if (type === "monthly") {
    if (!customerPlan(customerId).monthlyReportIncluded)
      throw new BusinessError("当前套餐未包含月度营销报告。", 403);
    return generate();
  }

  const sql = db();
  const reservation = atomic(() => {
    const quota = customerPlan(customerId).instantReportQuota;
    const now = Date.now();
    // A stopped worker releases its slot after the upstream model timeout has passed.
    sql.prepare("DELETE FROM instant_reports WHERE customer=? AND reserved_until<=?").run(customerId, now);
    const used = Number(
      sql.prepare("SELECT count(*) AS used FROM instant_reports WHERE customer=?").get(customerId)!.used,
    );
    if (used >= quota) {
      if (instantReportsUsed(customerId) < quota)
        throw new BusinessError("其余即时报告额度正在使用中，请稍后重试。", 409);
      throw new BusinessError("当前套餐的即时报告额度已用完。", 403);
    }
    return sql
      .prepare("INSERT INTO instant_reports(customer,reserved_until) VALUES(?,?)")
      .run(customerId, now + 5 * 60_000).lastInsertRowid;
  });
  try {
    const report = await generate();
    const count = atomic(() => {
      const saved = sql
        .prepare("UPDATE instant_reports SET reserved_until=NULL WHERE id=? AND reserved_until>?")
        .run(reservation, Date.now());
      if (!saved.changes) throw new BusinessError("报告生成超时，请重试。", 503);
      return instantReportsUsed(customerId);
    });
    return { ...report, instantReportUsedCount: count };
  } catch (error) {
    sql.prepare("DELETE FROM instant_reports WHERE id=? AND reserved_until IS NOT NULL").run(reservation);
    throw error;
  }
}
