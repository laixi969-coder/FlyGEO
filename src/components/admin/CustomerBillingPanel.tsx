"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import { isCustomerAccount } from "@/data/pricing";
import { formatCost, shiftCalendarDays, summarizeUsage } from "@/lib/geo/apiUsage";
import { useUsageReceiptsSince } from "@/lib/geo/usageLedger";
import { billingKey, billingKinds, calendarDate, customerBillingTotals, customerEconomics, prepareBillingChange, remainingPayments, renewalPaid, type BillingEntry } from "@/lib/geo/customerBilling";
import { exportBillingCsv, parseBillingCsv } from "@/lib/geo/billingCsv";
import { saveBillingEntries, useBillingLedger } from "@/lib/geo/billingLedger";
import { BillingEntryForm } from "./BillingEntryForm";
import { CashFlowChart } from "./CashFlowChart";
import styles from "./AdminOverview.module.css";

function downloadCsv(filename: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
const cash = (cents: number) => currency.format(cents / 100);
const percent = (rate: number | null) => rate === null ? "—" : (rate * 100).toFixed(1) + "%";
const midnight = (day: string) => new Date(day + "T00:00:00").getTime();

export function CustomerBillingPanel({ initialCustomer }: { initialCustomer: string }) {
  const accounts = useGeoStore(s => s.adminTenants);
  const customers = useMemo(() => accounts.filter(isCustomerAccount), [accounts]);
  const rates = useGeoStore(s => s.apiUsageRates);
  const audit = useGeoStore(s => s.appendAdminAuditLog);
  const customerIds = useMemo(() => new Set(customers.map(t => t.id)), [customers]);
  const names = new Map(customers.map(t => [t.id, t.companyName]));
  const [selected, setSelected] = useState(customerIds.has(initialCustomer) ? initialCustomer : "");
  const [from, setFrom] = useState(() => calendarDate(shiftCalendarDays(Date.now(), -29)));
  const [through, setThrough] = useState(() => calendarDate());
  const today = calendarDate();
  const validRange = !!from && !!through && from <= through && through <= today;
  const start = validRange ? midnight(from) : midnight(today);
  const { entries, error: ledgerError } = useBillingLedger();
  const { receipts, error: usageError } = useUsageReceiptsSince(start);
  const usage = useMemo(() => {
    if (!validRange || usageError || !receipts) return null;
    const end = Math.min(Date.now(), shiftCalendarDays(midnight(through), 1) - 1);
    const inPeriod = receipts.filter(r => r.at >= start && r.at <= end);
    const days = [...new Set(inPeriod.map(r => new Date(r.at).setHours(0, 0, 0, 0)))];
    return summarizeUsage(inPeriod, rates, days, end);
  }, [validRange, receipts, usageError, start, through, rates]);
  const totals = useMemo(() => customerBillingTotals(entries ?? [], from, through), [entries, from, through]);
  const booked = useMemo(() => new Set(entries?.filter(r => r.date <= through).map(r => r.tenantId)), [entries, through]);
  const balances = useMemo(() => remainingPayments(entries ?? [], today), [entries, today]);
  const accountRows = customers.filter(t => !selected || t.id === selected);
  const ledgerRows = useMemo(() => (entries ?? []).filter(r => !selected || r.tenantId === selected)
    .sort((a, b) => b.date.localeCompare(a.date) || a.reference.localeCompare(b.reference)), [entries, selected]);

  const [typeFilter, setTypeFilter] = useState("");
  const nextMonth = calendarDate(shiftCalendarDays(midnight(today), 30));
  const filtered = ledgerRows.filter(row => {
    if (typeFilter === "due" || typeFilter === "upcoming") {
      if (row.kind !== "renewal" || renewalPaid(row, balances)) return false;
      return typeFilter === "due" ? row.date <= today : row.date > today && row.date <= nextMonth;
    }
    return !typeFilter || row.kind === typeFilter;
  });
  if (typeFilter === "upcoming") filtered.sort((a, b) => a.date.localeCompare(b.date));
  const [page, setPage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(filtered.length / 25) - 1);
  const currentPage = Math.min(page, lastPage);
  const [form, setForm] = useState<"new" | BillingEntry | null>(null);
  const [batch, setBatch] = useState<BillingEntry[] | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function changeCustomer(id: string) {
    setSelected(id); setForm(null); setBatch(null); setPage(0); setMessage(""); setError("");
  }
  async function save(rows: BillingEntry[], original?: BillingEntry) {
    setBusy(true); setMessage(""); setError("");
    try {
      const result = await saveBillingEntries(rows, customerIds, original);
      if (result.saved) audit(original ? "编辑客户账务记录" : "登记客户账务记录",
        rows.length === 1 ? `${names.get(rows[0].tenantId)} · ${billingKinds[rows[0].kind]} · ${rows[0].reference}` : `导入 ${result.saved} 条记录`);
      setForm(null); setBatch(null); setPage(0);
      setMessage(`已保存 ${result.saved} 条，跳过相同记录 ${result.skipped} 条。`);
    } finally { setBusy(false); }
  }
  const unassigned = usage?.customers.get("");
  return <div className={styles.overview}>
    <section className={`fg-card ${styles.panel}`}>
      <header className={styles.panelHeader}><div><h2 className="text-lg font-semibold">客户经营分析</h2><p>人民币 · 按实际收付日期与合约到期日统计</p></div></header>
      <div className={styles.billingFilters}>
        <label>查看客户<select value={selected} disabled={busy} onChange={e => changeCustomer(e.target.value)}>
          <option value="">全部客户</option>{customers.map(t => <option key={t.id} value={t.id}>{t.companyName} · {t.email}</option>)}
        </select></label>
        <label>起始日期<input type="date" value={from} max={through || today} onChange={e => setFrom(e.target.value)} /></label>
        <label>截止日期<input type="date" value={through} min={from} max={today} onChange={e => setThrough(e.target.value)} /></label>
        <button type="button" className="fg-btn-secondary px-3 py-1.5" onClick={() => { setFrom(calendarDate(shiftCalendarDays(Date.now(), -29))); setThrough(today); }}>近 30 天</button>
        <button type="button" className="fg-btn-secondary px-3 py-1.5" onClick={() => { setFrom(today.slice(0, 4) + "-01-01"); setThrough(today); }}>本年</button>
      </div>
      {!validRange ? <p role="alert" className={styles.billingError}>请填写有效日期，截止日期须介于起始日期和今天之间。</p> : !entries ? <p className={styles.hint}>{ledgerError ? "读取账务台账失败，请检查浏览器存储权限并刷新。" : "正在读取台账…"}</p> : <>
        <div className={styles.costTableWrap}><table className={styles.costTable} aria-label="客户经营指标">
          <thead><tr><th>客户</th><th>实收净收入</th><th>客户成本</th><th>预估毛利</th><th>毛利率</th><th>续费率</th></tr></thead>
          <tbody>{accountRows.map(t => {
            const r = customerEconomics(totals.get(t.id), usage, t.id);
            const hasBook = booked.has(t.id);
            const api = usage?.customers.get(t.id);
            return <tr key={t.id}><td><b>{t.companyName}</b><small>{t.email}</small>{!hasBook && <small>截至期末尚无账务记录</small>}</td>
              <td>{hasBook ? cash(r.payments - r.refunds) : "—"}<small>收款 {cash(r.payments)} · 退款 {cash(r.refunds)}</small></td>
              <td>{usage && (hasBook || api?.calls) && (!r.pending || api?.priced || r.expenses) ? formatCost(r.knownCost) : "—"}
                <small>直接 {cash(r.expenses)} · API {usage && (!r.pending || api?.priced) ? formatCost(api?.cost ?? 0) : "待估"}</small>
                {r.pending > 0 && <small>{r.pending} 次调用待估</small>}</td>
              <td>{!hasBook ? "待建账" : r.profit === null ? "成本待核" : formatCost(r.profit)}</td>
              <td>{hasBook ? percent(r.margin) : "—"}</td>
              <td>{percent(r.renewalRate)}<small>已续 {r.renewed} / 到期 {r.due}</small></td>
            </tr>;
          })}</tbody>
        </table></div>
        {!accountRows.length && <p className={styles.costEmpty}>请先在客户管理添加客户。</p>}
        <p className={styles.hint}>净收入为收款减退款。预估毛利为净收入减已登记直接成本及已归属 API 估算费用。续费率按本期到期的合约期次计算，分子为截至截止日已关联收款且净收款大于零的期次。</p>
        {usageError && <p className={styles.billingError}>API 成本读取失败，毛利暂待核算。</p>}
        {!!unassigned?.calls && <p className={styles.hint}>另有工作区未归属调用 {unassigned.calls} 次，已估 {unassigned.priced ? formatCost(unassigned.cost) : "—"}，未分摊至客户。</p>}
        <CashFlowChart entries={ledgerRows} from={from} through={through} />
      </>}
    </section>
    <section className={`fg-card ${styles.panel}`}>
      <header className={styles.panelHeader}><div><h3>收支与续约台账</h3><p>明细包含所选客户的全部日期及未来到期合约，保存在本浏览器工作区。</p></div></header>
      <div className={styles.billingActions}>
        <button className="fg-btn-primary" type="button" disabled={busy || !customers.length || !entries} onClick={() => { setForm("new"); setBatch(null); setError(""); setMessage(""); }}><Plus size={14} />登记记录</button>
        <button className="fg-btn-secondary" type="button" disabled={busy || !customers.length || !entries} onClick={() => fileInput.current?.click()}><Upload size={14} />导入 CSV</button>
        <button className="fg-btn-secondary" type="button" onClick={() => downloadCsv("FlyGEO-账务导入模板.csv", exportBillingCsv([], customers))}>下载模板</button>
        <button className="fg-btn-secondary" type="button" disabled={!ledgerRows.length} onClick={() => downloadCsv("FlyGEO-收支与续约台账.csv", exportBillingCsv(ledgerRows, customers))}><Download size={14} />导出所选客户台账</button>
        <input ref={fileInput} hidden type="file" accept=".csv,text/csv" aria-label="选择账务 CSV" onChange={async e => {
          const file = e.target.files?.[0]; e.target.value = "";
          if (!file) return;
          setError(""); setMessage(""); setBatch(null); setForm(null); setBusy(true);
          try {
            const rows = parseBillingCsv(await file.text(), customers);
            if (selected && rows.some(r => r.tenantId !== selected)) throw new Error("文件含其他客户，请切换至全部客户再导入。");
            prepareBillingChange(entries ?? [], rows, customerIds, today);
            setBatch(rows);
          } catch (err) { setError(err instanceof Error ? err.message : "CSV 读取失败。"); }
          finally { setBusy(false); }
        }} />
      </div>
      <p className={styles.hint}>CSV 用客户编号或唯一邮箱匹配。收款、退款和直接成本填写正金额。每个到期合约都应登记，收到续费后关联收款流水号。</p>
      {form && <BillingEntryForm key={typeof form === "string" ? form : billingKey(form)} customers={customers} entries={entries ?? []}
        customerId={selected} original={form === "new" ? undefined : form} busy={busy} onClose={() => setForm(null)}
        onSave={row => save([row], form === "new" ? undefined : form)} />}
      {batch && <div className={styles.entryForm}><p>待导入 {batch.length} 条，涉及 {new Set(batch.map(r => r.tenantId)).size} 个客户。{Object.entries(billingKinds).map(([k, label]) => label + " " + batch.filter(r => r.kind === k).length + " 条").join(" · ")}</p>
        <div className={styles.billingActions}><button type="button" className="fg-btn-primary" disabled={busy} onClick={() => save(batch).catch(e => setError(e instanceof Error ? e.message : "保存失败。"))}>确认导入</button>
          <button type="button" className="fg-btn-secondary" disabled={busy} onClick={() => setBatch(null)}>取消导入</button></div></div>}
      {message && <p role="status" className={styles.hint}>{message}</p>}
      {error && <p role="alert" className={styles.billingError}>{error}</p>}
      <label className={styles.scope}>明细类型<select className={styles.sort} value={typeFilter} onChange={e => { setTypeFilter(e.target.value); setPage(0); }}>
        <option value="">全部记录</option>{Object.entries(billingKinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        <option value="due">到期未续</option><option value="upcoming">未来 30 天到期且待续</option></select></label>
      <div className={styles.costTableWrap}><table className={styles.costTable} aria-label="账务明细">
        <thead><tr><th>客户 / 编号</th><th>类型</th><th>业务日 / 到期日</th><th>金额</th><th>关联收款 / 当前状态</th><th>备注</th><th>操作</th></tr></thead>
        <tbody>{filtered.slice(currentPage * 25, currentPage * 25 + 25).map(r => <tr key={billingKey(r)}>
          <td><b>{names.get(r.tenantId) ?? r.tenantId}</b><small>{r.reference}</small></td><td>{billingKinds[r.kind]}</td><td>{r.date}</td>
          <td>{r.kind === "renewal" ? "—" : cash(r.cents)}</td><td>{r.paymentRef || "—"}{r.kind === "renewal" && <small>
            {renewalPaid(r, balances) ? "已续费" : r.paymentRef ? "续款已退清" : r.date <= today ? "到期待续" : "未到期"}</small>}</td>
          <td className={styles.billingNote}>{r.note || "—"}</td><td><button type="button" className={styles.inlineAction} disabled={busy} onClick={() => { setForm(r); setBatch(null); setMessage(""); setError(""); }}>编辑</button></td>
        </tr>)}</tbody>
      </table></div>
      {!filtered.length && entries && <p className={styles.costEmpty}>暂无匹配记录。已有真实凭证时可登记或导入。</p>}
      {lastPage > 0 && <div className={styles.billingActions}><button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button>
        <span>{currentPage + 1} / {lastPage + 1}</span><button disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>下一页</button></div>}
      <Link href={selected ? `/admin?tab=tenants&customer=${encodeURIComponent(selected)}` : "/admin?tab=tenants"} className={styles.manage}>
        {selected ? "跟进该客户" : "管理客户"} ↗</Link>
    </section>
  </div>;
}
