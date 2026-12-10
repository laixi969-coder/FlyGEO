"use client";

import { useState } from "react";
import { useGeoStore } from "@/store/useGeoStore";
import { formatCost, type UsageSummary } from "@/lib/geo/apiUsage";
import styles from "./AdminOverview.module.css";

export function MonthlyApiBudget({ usage, month }: { usage: UsageSummary["total"]; month: number }) {
  const budget = useGeoStore(s => s.monthlyApiBudget);
  const save = useGeoStore(s => s.setMonthlyApiBudget);
  const audit = useGeoStore(s => s.appendAdminAuditLog);
  const [editing, setEditing] = useState(false);
  const over = budget != null && usage.cost > budget;
  return <section className={styles.budget}>
    <div className={styles.customerControls}><h4>{month} 月工作区 API 预算</h4>
      <button type="button" className={styles.manage} aria-expanded={editing} onClick={() => setEditing(!editing)}>{budget == null ? "设置月预算" : "调整月预算"}</button>
    </div>
    {editing && <form className={styles.noteForm} onSubmit={e => {
      e.preventDefault();
      const input = String(new FormData(e.currentTarget).get("budget") ?? "").trim();
      const next = input ? Number(input) : null;
      if (next !== null && (!Number.isFinite(next) || next <= 0)) return;
      save(next);
      audit("调整工作区 API 月预算", next === null ? "清除预算" : formatCost(next));
      setEditing(false);
    }}>
      <label>每月预算（元）<input name="budget" type="number" min="0.01" step="0.01" className={styles.sort}
        defaultValue={budget ?? ""} placeholder="留空可清除" /></label>
      <button type="submit" className="fg-btn-primary px-3 py-1.5 text-xs">保存预算</button>
    </form>}
    {budget == null ? <p className={styles.hint}>设置每月参考额度后，可比较本月累计费用和预算。</p> : <>
      <div className={styles.budgetAmount}><b>{usage.priced ? formatCost(usage.cost) : "暂无已估费用"}</b> / {formatCost(budget)}
        {usage.priced > 0 && <strong data-over={over}>{over ? "已超预算 " + formatCost(usage.cost - budget) : `已用 ${(usage.cost / budget * 100).toFixed(1)}%`}</strong>}
      </div>
      <div className={styles.track}><i style={{ width: `${Math.min(100, usage.cost / budget * 100)}%`, background: over ? "var(--down)" : undefined }} /></div>
      <p className={styles.hint}>按自然月汇总全部客户及未归属费用。已计价 {usage.priced} 次，待估 {usage.calls - usage.priced} 次。</p>
    </>}
  </section>;
}
