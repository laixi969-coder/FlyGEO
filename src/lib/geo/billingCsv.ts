import type { AdminTenantRecord } from "@/types/geo";
import { isCustomerAccount } from "@/data/pricing";
import { amountInCents, billingKinds, type BillingEntry, type BillingKind } from "./customerBilling";
import { csvCell, splitCsvRecords } from "./exportText";
import { splitCsvLine } from "./diagnostics";

const columns = ["客户编号", "客户邮箱", "类型", "流水号或合同号", "业务日期", "金额（元）", "关联收款流水号", "备注"];
const kindNames = new Map(Object.entries(billingKinds).map(([kind, label]) => [String(label), kind as BillingKind]));

function encodeCell(text: string) {
  // Preserve an existing leading apostrophe when spreadsheet formula escaping is reversed on import.
  const value = csvCell(text.startsWith("'") ? "'" + text : text);
  return text.includes("\t") && !value.startsWith('"') ? '"' + value + '"' : value;
}
function decodeCell(text: string) {
  return /^(?:''|'[\s]*[=+@\-＝＋＠－])/.test(text) ? text.slice(1) : text;
}

export function exportBillingCsv(rows: BillingEntry[], customers: AdminTenantRecord[]) {
  const emails = new Map(customers.map(t => [t.id, t.email]));
  return "\uFEFF" + [columns, ...rows.map(r => [
    r.tenantId, emails.get(r.tenantId) ?? "", billingKinds[r.kind], r.reference, r.date,
    r.kind === "renewal" ? "" : (r.cents / 100).toFixed(2), r.paymentRef, r.note,
  ])].map(row => row.map(encodeCell).join(",")).join("\r\n");
}

export function parseBillingCsv(text: string, accounts: AdminTenantRecord[]): BillingEntry[] {
  const lines = splitCsvRecords(text);
  const header = splitCsvLine(lines.shift() ?? "");
  if (new Set(header).size !== header.length || columns.some(c => !header.includes(c))) throw new Error("表头不完整或重复，请使用账单 CSV 模板。");
  if (!lines.length) throw new Error("CSV 只有表头，请填写账单或续约记录。");
  const customers = accounts.filter(isCustomerAccount);
  const ids = new Map(customers.map(t => [t.id, t]));
  const byEmail = new Map<string, AdminTenantRecord[]>();
  for (const t of customers) {
    const email = t.email.trim().toLowerCase();
    byEmail.set(email, [...(byEmail.get(email) ?? []), t]);
  }
  return lines.map((line, index) => {
    try {
      const fields = splitCsvLine(line).map(decodeCell);
      if (fields.length !== header.length) throw new Error("列数与表头不符。");
      const [id, email, type, reference, date, amount, paymentRef, note] = columns.map(c => fields[header.indexOf(c)]);
      const matched = byEmail.get(email.toLowerCase()) ?? [];
      const tenant = id ? ids.get(id) : matched.length === 1 ? matched[0] : undefined;
      if (!tenant || (email && tenant.email.trim().toLowerCase() !== email.toLowerCase())) throw new Error("客户编号与邮箱无法唯一匹配现有客户。");
      const kind = kindNames.get(type);
      if (!kind) throw new Error("类型须为收款、退款、直接成本或续约。");
      return { tenantId: tenant.id, kind, reference, date, cents: kind === "renewal" && !amount ? 0 : amountInCents(amount), paymentRef, note };
    } catch (error) {
      throw new Error(`CSV 第 ${index + 2} 条记录：${error instanceof Error ? error.message : "格式有误"}`);
    }
  });
}
