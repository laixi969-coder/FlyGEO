"use client";
import { useEffect, useState } from "react";
import { lookupReport, reportError, reportHandle, shareEvent, syncReport } from "@/lib/geo/syncClientReport";
import type { ReportHandle } from "@/lib/geo/clientReport";

export function ClientReportLink({ brandId }: { brandId: string }) {
  const [report, setReport] = useState<ReportHandle | null>(null);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let mounted = true;
    const update = () => { if (mounted) { setReport(reportHandle(brandId)); setMessage(reportError(brandId)); } };
    const event = (e: Event) => { if ((e as CustomEvent).detail === brandId) update(); };
    window.addEventListener(shareEvent, event);
    lookupReport(brandId).then(update).catch(e => { if (mounted) setMessage(e.message); }).finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; window.removeEventListener(shareEvent, event); };
  }, [brandId]);
  const path = report ? report.url || "/client-report/" + report.id : "";
  const sync = async () => {
    setBusy(true); setMessage("");
    try { await syncReport(brandId, true); setMessage("客户链接已同步最新题库和实测。"); }
    catch(e) { setMessage(e instanceof Error ? e.message : "同步失败"); }
    finally { setBusy(false); }
  };
  return <section id="client-report-link" className="fg-card space-y-3 p-5">
    <h2 className="font-semibold text-[var(--ink-1)]">客户监测报表</h2>
    <p className="text-sm text-[var(--ink-2)]">客户可在固定链接查看关键词、长尾词、场景问法、实测原文和核验备注。新增实测或调整题库后，工作台会同步更新。</p>
    <div className="flex flex-wrap items-center gap-2"><button type="button" className="fg-btn-primary px-3 py-2 text-sm" disabled={busy || loading} onClick={sync}>{busy ? "正在同步…" : report ? "同步最新实测" : "创建客户查看链接"}</button>
    {report && <><a href={path} target="_blank" rel="noreferrer" className="fg-btn-secondary px-3 py-2 text-sm">打开客户报表 ↗</a>
    <button type="button" className="fg-btn-secondary px-3 py-2 text-sm" onClick={async () => {
      const href = new URL(path, location.origin).href;
      try { await navigator.clipboard.writeText(href); setMessage("已复制客户查看链接"); } catch { setMessage(href); }
    }}>复制客户链接</button><span className="text-xs text-[var(--ink-3)]">第 {report.revision} 版</span></>}</div>
    {message && <p role="status" className="text-xs text-[var(--ink-2)]">{message}</p>}
  </section>;
}
