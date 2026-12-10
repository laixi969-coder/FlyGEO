"use client";

import { useState } from "react";
import type { AdminTenantRecord } from "@/types/geo";
import { amountInCents, billingKinds, calendarDate, type BillingEntry, type BillingKind } from "@/lib/geo/customerBilling";
import styles from "./AdminOverview.module.css";

export function BillingEntryForm({ customers, entries, customerId, original, busy, onSave, onClose }: {
  customers: AdminTenantRecord[]; entries: BillingEntry[]; customerId: string; original?: BillingEntry; busy: boolean;
  onSave: (row: BillingEntry) => Promise<void>; onClose: () => void;
}) {
  const [tenantId, setTenant] = useState(original?.tenantId ?? (customerId || (customers.length === 1 ? customers[0].id : "")));
  const [kind, setKind] = useState<BillingKind>(original?.kind ?? "payment");
  const [paymentRef, setRef] = useState(original?.paymentRef ?? "");
  const [error, setError] = useState("");
  const payments = entries.filter(r => r.tenantId === tenantId && r.kind === "payment").sort((a, b) => b.date.localeCompare(a.date));
  return <form className={styles.entryForm} onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    setError("");
    const fields = new FormData(e.currentTarget);
    try {
      const input = (name: string) => String(fields.get(name) ?? "").trim();
      await onSave({ tenantId, kind, reference: input("reference"), date: input("date"),
        cents: kind === "renewal" ? 0 : amountInCents(input("amount")), paymentRef, note: input("note") });
    } catch (e) { setError(e instanceof Error ? e.message : "保存失败，请重试。"); }
  }}>
    <fieldset disabled={busy} className={styles.entryFields}>
      <legend>{original ? "编辑记录" : "登记记录"}</legend>
      <label>入账客户<select required disabled={Boolean(customerId)} value={tenantId} onChange={e => { setTenant(e.target.value); setRef(""); }}>
        <option value="">选择客户</option>{customers.map(t => <option key={t.id} value={t.id}>{t.companyName} · {t.email}</option>)}
      </select></label>
      <label>记录类型<select value={kind} onChange={e => { setKind(e.target.value as BillingKind); setRef(""); }}>
        {Object.entries(billingKinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label>{kind === "renewal" ? "合同编号" : "流水编号"}<input name="reference" required defaultValue={original?.reference} placeholder={kind === "renewal" ? "对应到期合约的编号" : "对账凭证上的唯一编号"} /></label>
      <label>{kind === "renewal" ? "合约到期日" : "业务日期"}<input name="date" type="date" required defaultValue={original?.date ?? calendarDate()} max={kind === "renewal" ? undefined : calendarDate()} /></label>
      {kind !== "renewal" && <label>金额（元）<input name="amount" type="number" required min="0.01" step="0.01" defaultValue={original?.cents ? (original.cents / 100).toFixed(2) : ""} placeholder="0.00" /></label>}
      {(kind === "refund" || kind === "renewal") && <label>关联收款流水<select required={kind === "refund"} value={paymentRef} onChange={e => setRef(e.target.value)}>
        <option value="">{kind === "renewal" ? "尚未关联续费收款" : "请选择原收款"}</option>
        {payments.map(r => <option key={r.reference} value={r.reference}>{r.reference} · ¥{(r.cents / 100).toFixed(2)} · {r.date}</option>)}
      </select></label>}
      <label>备注<input name="note" defaultValue={original?.note} placeholder={kind === "expense" ? "如媒体采购、交付人工，API 成本已自动归集" : "款项用途或凭证说明"} /></label>
    </fieldset>
    {error && <p className={styles.billingError} role="alert">{error}</p>}
    <div className={styles.billingActions}><button className="fg-btn-primary px-3 py-2" type="submit" disabled={busy}>{busy ? "正在保存…" : "保存记录"}</button>
      <button type="button" className="fg-btn-secondary px-3 py-2" disabled={busy} onClick={onClose}>取消</button></div>
  </form>;
}
