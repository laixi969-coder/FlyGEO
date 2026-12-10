"use client";

import { useState } from "react";
import { cashFlowPeriods, type BillingEntry } from "@/lib/geo/customerBilling";
import styles from "./AdminOverview.module.css";

const money = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });

export function CashFlowChart({ entries, from, through }: { entries: BillingEntry[]; from: string; through: string }) {
  const [active, setActive] = useState("");
  const periods = cashFlowPeriods(entries, from, through);
  const max = Math.max(0, ...periods.flatMap(p => [p.payments, p.refunds]));
  const current = periods.find(p => p.from === active) ?? periods.findLast(p => p.payments || p.refunds);
  const format = (cents: number) => money.format(cents / 100);
  return <section className={styles.cashFlow} aria-label="到账与退款趋势">
    <h3>到账与退款趋势</h3>
    {current && max > 0 ? <>
      <div className={styles.legend}>
        <span><i style={{ background: "var(--accent)" }} />到账</span>
        <span><i style={{ background: "var(--warn)" }} />退款</span>
        <span className={styles.chartUnit}>人民币（元）</span>
      </div>
      <div className={styles.cashBars}>{periods.map(p =>
        <button type="button" key={p.from} aria-pressed={current.from === p.from}
          aria-label={`${p.from} 至 ${p.through}，到账 ${format(p.payments)}，退款 ${format(p.refunds)}`}
          onFocus={() => setActive(p.from)} onMouseEnter={() => setActive(p.from)} onClick={() => setActive(p.from)}>
          <span aria-hidden="true" style={{height: (p.payments / max * 100) + "%"}} />
          <span aria-hidden="true" style={{height: (p.refunds / max * 100) + "%"}} />
        </button>
      )}</div>
      <div className={styles.costReadout}><span>{from}</span><span>{through}</span></div>
      <p className={styles.hint}>{current.from} 至 {current.through} · 到账 {format(current.payments)} · 退款 {format(current.refunds)} · 实收净额 {format(current.payments - current.refunds)}</p>
    </> : <p className={styles.hint}>所选期间尚无已登记的到账或退款。</p>}
  </section>;
}
