"use client";

import { useState } from "react";
import { api } from "@/lib/business/client";
import type { outcomeStats } from "@/lib/business/referrals";
import { csvCell, downloadBlob } from "@/lib/geo/exportText";

type Outcomes = ReturnType<typeof outcomeStats>;
const date = (at: number) => new Date(at + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ");

export function ReferralOutcomes({ brandId, stats, refresh, month }: {
  brandId: string; stats: Outcomes; refresh: () => Promise<void>; month: string;
}) {
  const [paid,setPaid] = useState("");
  const [kind, setKind] = useState("lead");
  const [link, setLink] = useState("visitId");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [reference, setReference] = useState("");
  const [evidence, setEvidence] = useState("");
  const [when, setWhen] = useState("");
  async function register(e: React.FormEvent) {
    e.preventDefault();
    if (!authorized || busy) return;
    if (paid && !/^\d{1,9}(?:\.\d{1,2})?$/.test(paid)) return setNote("请核对实付金额，最多两位小数。");
    setBusy(true);
    setNote("");
    try {
      const result = await api<{ result: string; linked: boolean }>("/api/geo/referral/outcomes", {
        brandId, kind, authorized, paidFen: kind==="order" && paid ? Math.round(Number(paid)*100) : undefined, reference: reference.trim(), [link]: evidence.trim(),
        occurredAt: when ? Date.parse(when + "+08:00") : undefined,
      });
      const action = result.result === "duplicate" ? "此编号已登记，未重复计数。" :
        result.result === "priced" ? "已补录金额。" : result.result === "linked" ? "已补齐访问依据。" : "已登记。";
      setNote(action + (result.linked ? "已关联访问。" : "未匹配同品牌的在先访问，可用同一编号补录依据。") +
        (month && (when || date(Date.now())).slice(0, 7) !== month ? "该记录不在当前月份内。" : ""));
      setAuthorized(false);
      setReference("");
      setEvidence("");
      setWhen("");
      setPaid("");
      window.dispatchEvent(new Event("flygeo:outcomes"));
      await refresh();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "登记失败，请重试。");
    } finally { setBusy(false); }
  }
  function exportData() {
    const rows = [["类型", "脱敏编号", "发生时间（北京）", "可关联访问", "AI 来源", "落地页", "访问回执", "咨询依据", "实付金额（元）"],
      ...stats.recent.map(r => [r.kind === "lead" ? "有效咨询" : "已成交", r.reference, date(r.at),
        r.eventId ? "已关联" : "无法归因", r.engine, r.path, r.eventId, r.lead, r.paidFen==null?"":(r.paidFen/100).toFixed(2)])];
    downloadBlob("\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n"),
      "FlyGEO-业务登记-" + (month || "累计") + "-最近" + stats.recent.length + "条.csv", "text/csv;charset=utf-8");
  }
  return <section className="space-y-3 border-t border-[var(--border)] pt-4 text-xs">
    <h3 className="font-semibold">有效咨询与成交</h3>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {[
        ["有效咨询", stats.leads, "已关联访问 " + stats.linkedLeads + " 条"],
        ["已成交订单", stats.orders, "已关联访问 " + stats.linkedOrders + " 笔"],
        ["无法归因", stats.unmatched, "咨询 " + (stats.leads - stats.linkedLeads) + " 条 · 订单 " + (stats.orders - stats.linkedOrders) + " 笔"],
      ].map(([label, value, detail]) => <div key={label} className="space-y-1">
        <p className="text-[var(--ink-2)]">{label}</p>
        <strong className="font-mono text-xl tabular-nums">{value}</strong>
        <p className="text-[var(--ink-3)]">{detail}</p>
      </div>)}
    </div>
    <p>关联订单实付合计　<strong>{stats.paidFen==null?"尚无已核金额":"¥"+(stats.paidFen/100).toFixed(2)}</strong> · 已填 {stats.pricedOrders}/{stats.linkedOrders} 笔。仅含已关联且有金额的订单，未扣退款和成本。</p>
    <p className="leading-5 text-[var(--ink-2)]">按业务发生时间统计人工核实的记录。只关联同品牌的在先访问，未匹配的记录单列。关联不证明 AI 促成成交。</p>
    <details className="rounded-lg border border-[var(--border)] p-3">
      <summary className="cursor-pointer font-medium text-[var(--accent)]">登记咨询或成交 · 补录访问依据</summary>
      <p className="mt-3 leading-5">取得授权后，可在落地页表单中保存本次访问的 <code>window.flygeoVisitId</code> 到业务系统。仅填写可核实的编号。缺少依据请留空，日后用同一业务编号补录，已关联记录不可重复计数或改绑。</p>
      <form onSubmit={register} className="mt-3 grid gap-3 sm:grid-cols-2">
        <label>业务类型<select className="fg-input mt-1 min-h-9 w-full" value={kind}
          onChange={e => {setPaid("");setKind(e.target.value);setLink("visitId");setEvidence("");setAuthorized(false);}}>
          <option value="lead">有效咨询</option><option value="order">已支付订单</option>
        </select></label>
        {kind==="order" && <label>实付人民币（选填，核实后不可覆盖）
          <input className="fg-input mt-1 min-h-9 w-full" value={paid} type="number" min="0.01" step="0.01"
            max="999999999.99" onChange={e=>setPaid(e.target.value)} placeholder="留空按金额未知处理"/></label>}
        <label>脱敏业务编号<input required className="fg-input mt-1 min-h-9 w-full" maxLength={48} value={reference}
          onChange={e => setReference(e.target.value)} placeholder="如 L-0021，不填姓名或电话" /></label>
        <label>访问依据<select value={link} className="fg-input mt-1 min-h-9 w-full" disabled={kind === "lead"}
          onChange={e => {setLink(e.target.value);setEvidence("");}}>
          <option value="visitId">访问编号或访问回执</option>
          {kind === "order" && <option value="leadRef">已登记的有效咨询</option>}
        </select></label>
        <label>{link === "leadRef" ? "咨询编号" : "访问编号"}（可选）<input className="fg-input mt-1 min-h-9 w-full"
          value={evidence} onChange={e => setEvidence(e.target.value)} placeholder="留空计入无法归因" /></label>
        <label className="sm:col-span-2">实际发生时间（北京，留空为当前时间）
          <input type="datetime-local" step="1" className="fg-input mt-1 min-h-9 w-full" value={when} onChange={e => setWhen(e.target.value)} />
        </label>
        <label className="flex items-start gap-2 sm:col-span-2"><input type="checkbox" required checked={authorized}
          onChange={e => setAuthorized(e.target.checked)} />已取得授权，核对过业务记录及关联依据，已脱敏并排除自测。</label>
        <button className="fg-btn-secondary w-fit px-3 py-2 disabled:opacity-50" disabled={busy || !authorized || !reference.trim()}>
          {busy ? "登记中…" : "确认登记"}
        </button>
      </form>
      {note && <p role="status" className="mt-2 text-[var(--ink-2)]">{note}</p>}
    </details>
    {stats.recent.length > 0 && <details>
      <summary className="cursor-pointer">查看登记明细（最近 {stats.recent.length} 条）</summary>
      <button type="button" onClick={exportData} className="py-2 text-[var(--accent)] underline">导出以上明细 CSV</button>
      <ul className="divide-y divide-[var(--border)]">
        {stats.recent.map(r => <li key={r.kind + "/" + r.reference} className="break-words py-2">
          {r.kind === "lead" ? "有效咨询" : "成交订单"} · {r.reference} · {date(r.at)} · {r.eventId ? r.engine + " " + r.path : "无法归因"}
          {r.paidFen!=null && " · ¥"+(r.paidFen/100).toFixed(2)}
          {r.eventId && <p className="mt-1 break-all font-mono text-[var(--ink-3)]">{r.eventId}{r.lead && " · 通过咨询 " + r.lead}</p>}
        </li>)}
      </ul>
    </details>}
  </section>;
}
