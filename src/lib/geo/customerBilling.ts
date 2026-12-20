import type { UsageSummary } from "./apiUsage";

export const billingKinds = { payment: "收款", refund: "退款", expense: "直接成本", renewal: "续约" } as const;
export type BillingKind = keyof typeof billingKinds;

export interface BillingEntry {
  tenantId: string;
  kind: BillingKind;
  reference: string;
  date: string;
  cents: number;
  paymentRef: string;
  note: string;
}

export function calendarDate(time = Date.now(), timeZone?: string) {
  const tz =
    timeZone ||
    (typeof process !== "undefined" && process.env?.FLYGEO_BUSINESS_TZ) ||
    "Asia/Shanghai";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export const billingKey = (r: BillingEntry) => JSON.stringify([r.tenantId, r.kind, r.reference, r.kind === "renewal" ? r.date : ""]);
const paymentKey = (tenantId: string, reference: string) => JSON.stringify([tenantId, reference]);

export function amountInCents(raw: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw.trim())) throw new Error("金额须为正数，最多两位小数。");
  const [integer, fraction = ""] = raw.trim().split(".");
  const cents = Number(integer + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("请输入有效的正金额。");
  return cents;
}

function validEntry(r: BillingEntry, today: string) {
  if (typeof r.kind !== "string" || !Object.hasOwn(billingKinds, r.kind) ||
      typeof r.tenantId !== "string" || !r.tenantId || typeof r.reference !== "string" || !r.reference.trim())
    throw new Error("客户、记录类型和单号均为必填。");
  if (typeof r.paymentRef !== "string" || typeof r.note !== "string" ||
      r.reference !== r.reference.trim() || r.paymentRef !== r.paymentRef.trim())
    throw new Error("单号和备注须为文本，单号首尾不能有空白。");
  const time = Date.parse(r.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== r.date) throw new Error("请输入有效日期（YYYY-MM-DD）。");
  if (r.kind === "renewal") {
    if (r.cents !== 0) throw new Error("续约金额来自关联的收款，续约行的金额请留空。");
  } else {
    if (r.date > today) throw new Error("实收、退款与已发生的成本只可登记在今天或更早。");
    if (!Number.isSafeInteger(r.cents) || r.cents <= 0) throw new Error("金额须为正数，最多两位小数。");
  }
  if (r.kind === "refund" && !r.paymentRef) throw new Error("退款必须关联原收款流水。");
  if ((r.kind === "payment" || r.kind === "expense") && r.paymentRef) throw new Error("只有退款和续约可关联收款流水。");
}

function validateLinks(rows: BillingEntry[]) {
  const payments = new Map(rows.filter(r => r.kind === "payment").map(r => [paymentKey(r.tenantId, r.reference), r]));
  const refunded = new Map<string, number>();
  for (const row of rows) {
    if (!row.paymentRef) continue;
    const key = paymentKey(row.tenantId, row.paymentRef);
    const payment = payments.get(key);
    if (!payment) throw new Error(`${row.reference} 找不到同一客户的收款 ${row.paymentRef}。`);
    if (row.kind === "refund") {
      const sum = (refunded.get(key) ?? 0) + row.cents;
      if (row.date < payment.date || sum > payment.cents) throw new Error(`${row.reference} 的退款日期早于原收款，或累计退款超过收款金额。`);
      refunded.set(key, sum);
    }
  }
}

const sameEntry = (a: BillingEntry, b: BillingEntry) => billingKey(a) === billingKey(b) &&
  a.date === b.date && a.cents === b.cents && a.paymentRef === b.paymentRef && a.note === b.note;

// Validate the whole candidate ledger before writing any part of a batch.
// A UI edit supplies its original value so a concurrent edit cannot be overwritten.
export function prepareBillingChange(existing: BillingEntry[], incoming: BillingEntry[], customers: Set<string>, today: string, original?: BillingEntry) {
  const rows = new Map(existing.map(r => [billingKey(r), r]));
  if (original) {
    const key = billingKey(original);
    const found = rows.get(key);
    if (!found || !sameEntry(found, original)) throw new Error("记录已由其他页面修改，请重新打开该记录。");
    if (incoming.length !== 1) throw new Error("一次只能编辑一条记录。");
    const nextKey = billingKey(incoming[0]);
    if (nextKey !== key) {
      if (rows.has(nextKey)) throw new Error("目标编号已被其他记录使用。");
      rows.delete(key);
    }
  }
  const changes = new Map<string, BillingEntry>();
  let skipped = 0;
  for (const r of incoming) {
    if (!customers.has(r.tenantId)) throw new Error("请选择工作区中的客户账户。");
    validEntry(r, today);
    const key = billingKey(r);
    const old = rows.get(key);
    if (old && sameEntry(old, r)) { skipped++; continue; }
    if (old && !original) {
      const linking = r.kind === "renewal" && !old.paymentRef && Boolean(r.paymentRef) && old.note === r.note;
      if (!linking) throw new Error(`编号 ${r.reference} 已存在且内容不同，请在明细中编辑原记录。`);
    }
    rows.set(key, r);
    changes.set(key, r);
  }
  validateLinks([...rows.values()]);
  return { changes: [...changes.values()], skipped };
}

export function remainingPayments(rows: BillingEntry[], until: string) {
  const balances = new Map<string, number>();
  for (const r of rows) {
    if (r.date > until || (r.kind !== "payment" && r.kind !== "refund")) continue;
    const key = paymentKey(r.tenantId, r.kind === "payment" ? r.reference : r.paymentRef);
    balances.set(key, (balances.get(key) ?? 0) + (r.kind === "payment" ? r.cents : -r.cents));
  }
  return balances;
}

export function renewalPaid(r: BillingEntry, balances: Map<string, number>) {
  return !!r.paymentRef && (balances.get(paymentKey(r.tenantId, r.paymentRef)) ?? 0) > 0;
}

function emptyTotals() {
  return { payments: 0, refunds: 0, expenses: 0, due: 0, renewed: 0, entries: 0 };
}

export function customerBillingTotals(rows: BillingEntry[], from: string, through: string) {
  const customers = new Map<string, ReturnType<typeof emptyTotals>>();
  const balances = remainingPayments(rows, through);
  for (const row of rows) {
    if (row.date < from || row.date > through) continue;
    const t = customers.get(row.tenantId) ?? emptyTotals();
    t.entries++;
    if (row.kind === "payment") t.payments += row.cents;
    if (row.kind === "refund") t.refunds += row.cents;
    if (row.kind === "expense") t.expenses += row.cents;
    if (row.kind === "renewal") { t.due++; if (renewalPaid(row, balances)) t.renewed++; }
    customers.set(row.tenantId, t);
  }
  return customers;
}

export function customerEconomics(totals: ReturnType<typeof emptyTotals> | undefined, usage: UsageSummary | null, tenantId: string) {
  const t = totals ?? emptyTotals();
  const api = usage?.customers.get(tenantId);
  const pending = (api?.calls ?? 0) - (api?.priced ?? 0);
  const revenue = (t.payments - t.refunds) / 100;
  const knownCost = t.expenses / 100 + (api?.cost ?? 0);
  const complete = usage !== null && pending === 0;
  const profit = complete ? revenue - knownCost : null;
  return { ...t, revenue, knownCost, pending, profit, complete,
    margin: profit !== null && revenue > 0 ? profit / revenue : null,
    renewalRate: t.due ? t.renewed / t.due : null };
}

// ISO date-only values are civil days. UTC arithmetic keeps chart bins independent of DST.
export function cashFlowPeriods(entries: BillingEntry[], from: string, through: string) {
  const day = 86_400_000;
  const first = Date.parse(from);
  const days = Math.round((Date.parse(through) - first) / day) + 1;
  const width = Math.ceil(days / 8);
  const dateAt = (offset: number) => new Date(first + offset * day).toISOString().slice(0, 10);
  const periods = Array.from({ length: Math.ceil(days / width) }, (_, i) => ({
    from: dateAt(i * width), through: dateAt(Math.min((i + 1) * width, days) - 1), payments: 0, refunds: 0,
  }));
  for (const entry of entries) {
    if (entry.date < from || entry.date > through || (entry.kind !== "payment" && entry.kind !== "refund")) continue;
    const period = periods[Math.floor((Date.parse(entry.date) - first) / day / width)];
    if (entry.kind === "payment") period.payments += entry.cents;
    else period.refunds += entry.cents;
  }
  return periods;
}
