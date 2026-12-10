import { isDeepStrictEqual } from "node:util";
import { isCustomerAccount } from "@/data/pricing";
import { billingKey, type BillingEntry } from "@/lib/geo/customerBilling";
import type { UsageReceipt } from "@/lib/geo/apiUsage";
import type { AdminTenantRecord } from "@/types/geo";
import {
  atomic,
  bills,
  BusinessError,
  customers,
  recordReceipt,
  rows,
  settings,
  storeCustomer,
  writeBills,
  writeSetting,
} from "./database";

export interface LegacySnapshot {
  version: 1;
  customers: AdminTenantRecord[];
  billing: BillingEntry[];
  usage: UsageReceipt[];
  settings?: Record<string, unknown>;
}

export function runMigration(source: LegacySnapshot, commit: boolean) {
  if (source?.version !== 1 || ![source.customers, source.billing, source.usage].every(Array.isArray))
    throw new BusinessError("迁移文件格式无效。");
  return atomic(() => {
    const accounts = source.customers.filter(isCustomerAccount);
    const stats = {
      customers: accounts.length,
      billing: source.billing.length,
      receipts: source.usage.length,
      paymentsCents: 0,
      refundsCents: 0,
      expensesCents: 0,
      renewals: 0,
      calls: 0,
      added: 0,
      matched: 0,
    };
    function compare<T>(list: T[], existing: T[], key: (r: T) => string) {
      const byId = new Map(existing.map((r) => [key(r), r]));
      const seen = new Set<string>();
      return list.filter((r) => {
        const id = key(r);
        if (seen.has(id)) throw new BusinessError("源文件内有重复编号：" + id, 409);
        seen.add(id);
        if (!byId.has(id)) {
          stats.added++;
          return true;
        }
        if (!isDeepStrictEqual(byId.get(id), r))
          throw new BusinessError("同一编号在源和服务端的内容不同：" + id, 409);
        stats.matched++;
        return false;
      });
    }
    for (const t of compare(accounts, customers(), (r) => r.id)) storeCustomer(t);
    const incoming = compare(source.billing, bills(), billingKey);
    if (incoming.length) writeBills(incoming, undefined, "9999-12-31");
    for (const b of source.billing) {
      if (b.kind === "payment") stats.paymentsCents += b.cents;
      if (b.kind === "refund") stats.refundsCents += b.cents;
      if (b.kind === "expense") stats.expensesCents += b.cents;
      if (b.kind === "renewal") stats.renewals++;
    }
    const ids = new Set(customers().map((r) => r.id));
    for (const r of compare(source.usage, rows<UsageReceipt>("SELECT data FROM usage"), (r) => r.id)) {
      if (r.tenantId && !ids.has(r.tenantId)) throw new BusinessError("回执关联的客户不存在：" + r.id);
      recordReceipt(r);
    }
    for (const r of source.usage) stats.calls += r.items.length;
    const existing = settings();
    for (const [key, value] of Object.entries(source.settings || {})) {
      if (!["apiUsageRates", "brandOwners", "monthlyApiBudget"].includes(key))
        throw new BusinessError("未知迁移设置。");
      if (key in existing && !isDeepStrictEqual(existing[key], value))
        throw new BusinessError("服务端设置不同：" + key, 409);
      writeSetting(key, value);
    }
    // Re-read and compare the committed representation, including attribution and line items.
    const verify = <T>(list: T[], saved: T[], key: (r: T) => string) => {
      const index = new Map(saved.map((r) => [key(r), r]));
      if (!list.every((r) => isDeepStrictEqual(r, index.get(key(r)))))
        throw new BusinessError("写入后逐条核对失败。", 409);
    };
    verify(accounts, customers(), (r) => r.id);
    verify(source.billing, bills(), billingKey);
    verify(source.usage, rows<UsageReceipt>("SELECT data FROM usage"), (r) => r.id);
    return stats;
  }, commit);
}
