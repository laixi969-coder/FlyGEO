import test from "node:test";
import assert from "node:assert/strict";
import type { AdminTenantRecord } from "../src/types/geo";
import { SUPER_ADMIN_EMAIL } from "../src/data/pricing";
import { exportBillingCsv, parseBillingCsv } from "../src/lib/geo/billingCsv";
import { amountInCents, cashFlowPeriods, customerBillingTotals, customerEconomics, prepareBillingChange, type BillingEntry } from "../src/lib/geo/customerBilling";
import { rateKey, summarizeUsage } from "../src/lib/geo/apiUsage";

const today = "2026-05-15";
const ids = new Set(["a", "b"]);
const payment: BillingEntry = { kind: "payment", tenantId: "a", cents: 12000, date: "2026-03-30", reference: "R-1", paymentRef: "", note: "" };
const refund: BillingEntry = { ...payment, kind: "refund", reference: "RF-1", paymentRef: "R-1", cents: 2000, date: "2026-04-15" };
const renewal: BillingEntry = { ...payment, kind: "renewal", reference: "contract", cents: 0, paymentRef: "R-1", date: "2026-04-01" };
const account = (id: string, email: string): AdminTenantRecord => ({ id, email, companyName: id, createdAt: today, status: "active", credits: 0, planId: "standard" });
const customers = [account("a", "a@example.com"), account("b", "b@example.com"), account("admin", SUPER_ADMIN_EMAIL)];

test("settled money uses positive exact cents and real calendar dates, including leap days", () => {
  assert.equal(amountInCents("00029.03"), 2903);
  for (const bad of ["0", "-1", "0.009", "1e3", "NaN", "9007199254740992"]) assert.throws(() => amountInCents(bad));
  for (const date of ["2026-02-29", "2026-05-16", "", "2026-04-31"]) {
    assert.throws(() => prepareBillingChange([], [{ ...payment, date }], ids, today));
  }
  assert.doesNotThrow(() => prepareBillingChange([], [{ ...payment, date: "2024-02-29" }], ids, today));
  assert.throws(() => prepareBillingChange([], [{ ...renewal, cents: 100 }], ids, today));
});

test("imports resolve same-customer links regardless of order, reject invalid refunds and deduplicate on retry", () => {
  const rows = [renewal, refund, payment];
  assert.equal(prepareBillingChange([], rows, ids, today).changes.length, 3);
  assert.deepEqual(prepareBillingChange(rows, rows, ids, today), { changes: [], skipped: 3 });
  assert.deepEqual(prepareBillingChange([], [payment, payment], ids, today), { changes: [payment], skipped: 1 });
  for (const invalid of [{ ...refund, tenantId: "b" }, { ...refund, cents: 12001 },
    { ...refund, date: "2026-03-29" }, { ...refund, paymentRef: "" }, { ...payment, paymentRef: "R-2" }]) {
    assert.throws(() => prepareBillingChange([], [payment, invalid], ids, today));
  }
  assert.throws(() => prepareBillingChange(rows, [{ ...refund, reference: "RF-2", cents: 10001 }], ids, today));
  assert.throws(() => prepareBillingChange(rows, [{ ...payment, cents: 12 }], ids, today));
  assert.throws(() => prepareBillingChange(rows, [{ ...payment, tenantId: "admin" }], ids, today));
  assert.equal(rows[2].cents, 12000);
});

test("edits preserve dependent receipts, reject stale versions, and can settle existing due periods", () => {
  const pending = { ...renewal, paymentRef: "" };
  assert.deepEqual(prepareBillingChange([payment, pending], [renewal], ids, today).changes, [renewal]);
  assert.throws(() => prepareBillingChange([payment, renewal], [{ ...payment, reference: "different" }], ids, today, payment));
  assert.throws(() => prepareBillingChange([{ ...payment, note: "revised" }], [payment], ids, today, payment));
  assert.deepEqual(prepareBillingChange([payment], [{ ...payment, note: "updated" }], ids, today, payment).changes, [{ ...payment, note: "updated" }]);
  // One transfer may cover two distinct contract terms. It is still one cash receipt.
  const combined = [payment, renewal, { ...renewal, reference: "second contract" }];
  assert.equal(prepareBillingChange([], combined, ids, today).changes.length, 3);
  const totals = customerBillingTotals(combined, "2026-03-01", today).get("a")!;
  assert.deepEqual([totals.payments, totals.renewed], [12000, 2]);
});

test("renewal cohorts follow due date and positive collected cash at the period end", () => {
  const late = { ...payment, reference: "R-2", date: "2026-05-01" };
  const rows = [payment, refund, renewal, late, { ...renewal, reference: "late", paymentRef: "R-2" },
    { ...renewal, reference: "open", paymentRef: "" }, { ...renewal, reference: "future", date: "2026-07-01" },
    { ...refund, reference: "RF-2", date: "2026-05-12", cents: 10000 }];
  const april = customerBillingTotals(rows, "2026-04-01", "2026-04-30").get("a")!;
  assert.deepEqual([april.payments, april.refunds, april.renewed, april.due], [0, 2000, 1, 3]);
  const beforeRefund = customerBillingTotals(rows, "2026-04-01", "2026-05-11").get("a")!;
  assert.deepEqual([beforeRefund.renewed, beforeRefund.due], [2, 3]);
  const afterRefund = customerBillingTotals(rows, "2026-04-01", today).get("a")!;
  assert.deepEqual([afterRefund.renewed, afterRefund.due], [1, 3]);
  assert.equal(customerEconomics(april, null, "a").renewalRate, 1 / 3);
  assert.equal(customerEconomics(undefined, null, "b").renewalRate, null);
});

test("unit economics combines only customer costs and withholds gross profit for pending prices", () => {
  const rows = [payment, refund, { ...payment, kind: "expense" as const, reference: "E", cents: 3010 }];
  const totals = customerBillingTotals(rows, "2026-03-01", today).get("a");
  const at = new Date(2026, 3, 3).getTime();
  const item = { kind: "service" as const, provider: "provider", model: "search", input: null, output: null };
  const receipts = ["a", "b", undefined].map((tenantId, i) => ({ id: String(i), tenantId, at, feature: "search", items: [item] }));
  const usage = summarizeUsage(receipts, { [rateKey(item)]: { input: 2.4, output: 0 } }, [at]);
  const result = customerEconomics(totals, usage, "a");
  assert.deepEqual([result.revenue, result.knownCost, result.profit, result.margin], [100, 32.5, 67.5, .675]);
  const pending = customerEconomics(totals, summarizeUsage(receipts, {}, [at]), "a");
  assert.deepEqual([pending.pending, pending.knownCost, pending.profit, pending.margin], [1, 30.1, null, null]);
  assert.equal(customerEconomics(totals, null, "a").profit, null);
  const april = customerEconomics(customerBillingTotals(rows, "2026-04-01", today).get("a"), usage, "a");
  assert.equal(april.revenue, -20);
  assert.equal(april.margin, null);
  assert.equal(customerEconomics(undefined, summarizeUsage([], {}, []), "b").profit, 0);
});

test("cash trend has a continuous calendar axis and reconciles only actual cash movements", () => {
  const rows = [payment, refund, renewal, { ...payment, reference: "P2", date: "2026-04-19", cents: 1000 }];
  const periods = cashFlowPeriods(rows, "2026-03-29", "2026-04-18");
  assert.equal(periods[0].from, "2026-03-29");
  assert.equal(periods.at(-1)?.through, "2026-04-18");
  assert.deepEqual(periods.reduce(([p, r], next) => [p + next.payments, r + next.refunds], [0, 0]), [12000, 2000]);
  assert.equal(cashFlowPeriods(rows, payment.date, payment.date)[0].payments, payment.cents);
});

test("billing CSV survives quoted multiline text, formula-safe identifiers, duplicate emails and column lookup", () => {
  const rows = [payment, { ...payment, reference: "+foo", note: '请核实, "备注"\n第\t二行' },
    { ...payment, reference: "'+prefixed", note: "=3+4" }, { ...renewal, paymentRef: "+foo" }];
  const csv = exportBillingCsv(rows, customers);
  assert.match(csv, /'=3\+4/);
  assert.deepEqual(parseBillingCsv(csv, customers), rows);
  const single = exportBillingCsv([payment], customers);
  assert.deepEqual(parseBillingCsv(single.replace("a,a@example.com", ",A@EXAMPLE.COM"), customers), [payment]);
  for (const who of ["a,b@example.com", "bad,a@example.com", "admin," + SUPER_ADMIN_EMAIL, ","]) {
    assert.throws(() => parseBillingCsv(single.replace("a,a@example.com", who), customers));
  }
  assert.throws(() => parseBillingCsv(single.replace("a,a@example.com", ",a@example.com"), [...customers, account("c", "a@example.com")]));
  assert.throws(() => parseBillingCsv(csv.replace("流水号或合同号", "客户编号"), customers));
  assert.throws(() => parseBillingCsv(exportBillingCsv([], customers), customers));
});

test("same-number payments remain independent across tenants and stale imports cannot replace renewal notes", () => {
  const other = { ...payment, tenantId: "b", cents: 1000 };
  const rows = [payment, other, refund, { ...refund, tenantId: "b", cents: 1000 }];
  const totals = customerBillingTotals(prepareBillingChange([], rows, ids, today).changes, payment.date, today);
  assert.equal(totals.get("a")!.refunds, 2000);
  assert.equal(totals.get("b")!.refunds, 1000);
  assert.throws(() => prepareBillingChange([payment, other], [{ ...refund, tenantId: "b" }], ids, today));
  const pending = { ...renewal, paymentRef: "", note: "updated elsewhere" };
  assert.throws(() => prepareBillingChange([payment, pending], [renewal], ids, today));
  const linked = { ...renewal, note: pending.note };
  assert.deepEqual(prepareBillingChange([payment, pending], [linked], ids, today).changes, [linked]);
  for (const bad of [{ kind: ["expense"] }, { reference: "R-1 " }, { note: {} }, { paymentRef: 0 }]) {
    assert.throws(() => prepareBillingChange([], [{ ...payment, ...bad } as BillingEntry], ids, today));
  }
});

test("invalid historical API prices keep the customer's gross profit pending", () => {
  const at = new Date(2026, 3, 3).getTime();
  const item = { kind: "model" as const, provider: "p", model: "m", input: 20, output: 1 };
  const receipts = [{ id: "r", tenantId: "a", at, feature: "probe", items: [item] }];
  for (const input of [-1, NaN, Infinity, Number.MAX_VALUE]) {
    const usage = summarizeUsage(receipts, { [rateKey(item)]: { input, output: 1 } }, [at]);
    assert.equal(usage.total.priced, 0);
    assert.equal(usage.total.cost, 0);
    assert.equal(customerEconomics(undefined, usage, "a").profit, null);
  }
});
