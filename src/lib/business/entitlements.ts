import { ADMIN_WORKSPACE_ID, DEFAULT_PRICING_PLANS } from "@/data/pricing";
import type { PricingPlan } from "@/types/geo";
import { atomic, BusinessError, customer, db, readSetting } from "./database";

export function personalKeysOnly(id?: string) {
  return (
    !!id &&
    !!db().prepare("SELECT 1 FROM signups WHERE customer=?").get(id) &&
    customer(id)?.planId === "cn-free"
  );
}

function allowance(value: number, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isFinite(value) ? Math.max(0, Math.min(maximum, Math.floor(value))) : 0;
}

export function customerPlans() {
  const plans = readSetting<PricingPlan[]>("pricingPlans") ?? DEFAULT_PRICING_PLANS;
  return plans.map(plan => {
    const preset = DEFAULT_PRICING_PLANS.find(p => p.id === plan.id);
    return {
      ...preset, ...plan,
      instantReportQuota: allowance(plan.instantReportQuota ?? preset?.instantReportQuota ?? 3),
      commentAuditPerRound: allowance(plan.commentAuditPerRound ?? preset?.commentAuditPerRound ?? 15, 30),
      competitorIdentityPairs: allowance(plan.competitorIdentityPairs ?? preset?.competitorIdentityPairs ?? 8, 20),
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
  ...DEFAULT_PRICING_PLANS.find(p => p.id === "cn-pro")!,
  id: ADMIN_WORKSPACE_ID, name: "管理员专属", enabled: false, monthlyPrice: 0,
  includedCredits: 0, instantReportQuota: 0, commentAuditPerRound: 30, competitorIdentityPairs: 20,
  monthlyReportIncluded: true,
};

export function customerPlan(id: string) {
  if (id === ADMIN_WORKSPACE_ID) return adminPlan;
  const account = customer(id);
  if (account?.status !== "active") throw new BusinessError("请登录客户账户。", 401);
  const plan = customerPlans().find(p => p.id === account.planId);
  if (!plan) throw new BusinessError("当前客户套餐未配置，请联系客户经理。", 403);
  return plan;
}

export function instantReportsUsed(customerId: string) {
  return Number(db().prepare("SELECT count(*) AS used FROM instant_reports WHERE customer=? AND reserved_until IS NULL")
    .get(customerId)!.used);
}

export async function withReportAllowance<T extends object>(
  customerId: string | undefined, type: "instant" | "monthly", generate: () => Promise<T>,
) {
  if (!customerId || customerId === ADMIN_WORKSPACE_ID) return generate();
  if (type === "monthly") {
    if (!customerPlan(customerId).monthlyReportIncluded) throw new BusinessError("当前套餐未包含月度营销报告。", 403);
    return generate();
  }

  const sql = db();
  const reservation = atomic(() => {
    const quota = customerPlan(customerId).instantReportQuota;
    const now = Date.now();
    // A stopped worker releases its slot after the upstream model timeout has passed.
    sql.prepare("DELETE FROM instant_reports WHERE customer=? AND reserved_until<=?").run(customerId, now);
    const used = Number(sql.prepare("SELECT count(*) AS used FROM instant_reports WHERE customer=?").get(customerId)!.used);
    if (used >= quota) {
      if (instantReportsUsed(customerId) < quota) throw new BusinessError("其余即时报告额度正在使用中，请稍后重试。", 409);
      throw new BusinessError("当前套餐的即时报告额度已用完。", 403);
    }
    return sql.prepare("INSERT INTO instant_reports(customer,reserved_until) VALUES(?,?)")
      .run(customerId, now + 5 * 60_000).lastInsertRowid;
  });
  try {
    const report = await generate();
    const count = atomic(() => {
      const saved = sql.prepare("UPDATE instant_reports SET reserved_until=NULL WHERE id=? AND reserved_until>?")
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
