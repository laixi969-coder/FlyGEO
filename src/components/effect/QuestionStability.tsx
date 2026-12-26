"use client";

import { useMemo, useState } from "react";
import { controlCandidates, questionStability } from "@/lib/geo/questionStability";
import { csvCell, downloadBlob } from "@/lib/geo/exportText";
import { useGeoStore } from "@/store/useGeoStore";
import type { ProbeResult } from "@/types/geo";

const points = (n: number) => (n > 0 ? "+" : "") + n + " 个百分点";
const date = (time: number) => new Date(time + 28800000).toISOString().slice(0, 16).replace("T", " ");

export function QuestionStability({ brandId, samples }: { brandId: string; samples: ProbeResult[] }) {
  const plans = useGeoStore(s => s.probeRuns);
  const articles = useGeoStore(s => s.articles);
  const groups = useMemo(() => questionStability(brandId, samples, plans, articles), [brandId, samples, plans, articles]);
  const [selected, select] = useState("");
  const [control, setControl] = useState("");
  const target = groups.find(g => g.question === selected) ?? groups[0];
  const candidates = useMemo(() => target ? controlCandidates(target, groups) : [], [target, groups]);
  const comparison = candidates.find(g => g.question === control);
  if (!target) return <section className="fg-card p-5 text-xs">
    <h2 className="mb-2 text-sm font-semibold">同题多轮稳定性</h2>
    <p>暂无带轮次的 API 样本。请在监测中按相同配置重复抽样，保留一道未改动的相似题作为对照。</p>
  </section>;
  function exportRows() {
    const rows = [["问题", "题型", "轮次", "时间（北京）", "有效", "计划", "失败", "缺失", "提及", "明确推荐", "较上轮变化（百分点）", "不可比原因", "是否选为对照"],
      ...groups.flatMap(g => g.rounds.map(r => [g.question, g.kind, r.id, date(r.at), r.rows.length, r.expected || "",
        r.failed, r.missing, r.hits, r.recommends, r.delta, r.reason, g.question === comparison?.question ? "是" : ""]))];
    downloadBlob("\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n"), "FlyGEO-同题多轮.csv", "text/csv;charset=utf-8");
  }
  const sum = (field: "failures" | "missing" | "drifts") => groups.reduce((n, g) => n + g[field], 0);
  return <section className="fg-card min-w-0 space-y-3 p-5 text-xs" id="stability">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">同题多轮稳定性</h2>
      <button className="text-[var(--accent)] underline" onClick={exportRows}>导出逐题逐轮 CSV</button>
    </div>
    <p className="leading-5 text-[var(--ink-2)]">共 {groups.length} 题，{groups.filter(g => g.trend !== null).length} 题最近可比，{groups.filter(g => (g.trend ?? 0) < 0).length} 题推荐率下降。
      历史有 {sum("failures")} 个失败样本、{sum("missing")} 个缺失样本、{sum("drifts")} 对条件变化。</p>
    <label className="block">查看问题（下降优先）
      <select className="fg-input mt-1 w-full min-w-0" value={target.question} onChange={e => { select(e.target.value);setControl(""); }}>
        {groups.map(g => <option key={g.question} value={g.question}>{g.trend === null ? "待配对" : points(g.trend)} · {g.question}</option>)}
      </select>
    </label>
    <p className="break-all font-medium">{target.kind} · {target.question}</p>
    {target.trend !== null ? <div className="flex flex-wrap gap-3 rounded-lg bg-[var(--panel-2)] p-3 tabular-nums">
      <span>连续 {target.chain.length} 轮 · {target.samples} 份回答</span>
      <span>明确推荐率范围 {target.range?.join("% 至 ")}%</span>
      <strong className={target.trend < 0 ? "text-[var(--down)]" : "text-[var(--ink-1)]"}>首末变化 {points(target.trend)}</strong>
    </div> : <p className="text-[var(--warn)]">{target.last.reason || "只有一轮记录"}。请补齐样本或按同条件再次抽样。</p>}
    <ol className="max-h-72 divide-y divide-[var(--border)] overflow-auto rounded-lg border border-[var(--border)] sm:hidden">
      {target.rounds.slice().reverse().map(r => <li key={r.id} className="space-y-1 p-3">
        <div className="flex flex-wrap justify-between gap-1 font-medium">
          <span>{date(r.at)}</span>
          <span className={(r.delta ?? 0) < 0 ? "text-[var(--down)]" : ""}>{r.reason || (r.delta === null ? "首轮" : points(r.delta))}</span>
        </div>
        <p>有效 {r.rows.length} / {r.expected || "待核"} · 提及 {r.hits} · 推荐 {r.rate === null ? "—" : r.recommends + " 份（" + r.rate + "%）"}</p>
        <p className="break-all font-mono text-[11px] text-[var(--ink-3)]">{r.id}</p>
      </li>)}
    </ol>
    <div className="hidden max-h-72 overflow-auto rounded-lg border border-[var(--border)] sm:block">
      <table className="w-full min-w-[640px] text-left tabular-nums">
        <thead className="sticky top-0 bg-[var(--panel-2)]"><tr>{["取样时间（北京）","有效 / 计划","提及","明确推荐","相较上一轮"].map(h => <th key={h} className="p-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{target.rounds.slice().reverse().map(r => <tr key={r.id} className="border-t border-[var(--border)]">
          <td className="p-2">{date(r.at)}<div className="text-[11px] text-[var(--ink-3)]">{r.id}</div></td>
          <td className="p-2">{r.rows.length} / {r.expected || "未记录"}</td>
          <td className="p-2">{r.mention === null ? "—" : r.hits + " 份"}</td>
          <td className="p-2">{r.rate === null ? "—" : r.recommends + " 份 · " + r.rate + "%"}</td>
          <td className={"p-2 " + ((r.delta ?? 0) < 0 ? "text-[var(--down)]" : "")}>{r.reason || (r.delta !== null ? points(r.delta) : "首轮")}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="leading-5 text-[var(--ink-3)]">只比较连续完整的同题 API 轮次。按品牌、地区、问句、实际模型、检索记录及抽样序号配对，失败和缺失不算未推荐。百分比先按轮取整。检索未核验只说明记录状态一致。</p>
    {candidates.length ? <label className="block">选一条相似题作为对照，选择前请确认期间未改动
      <select className="fg-input mt-1 w-full min-w-0" value={comparison?.question ?? ""} onChange={e => setControl(e.target.value)}>
        <option value="">不设对照</option>
        {candidates.map(c => <option key={c.question} value={c.question}>{c.question}</option>)}
      </select>
    </label> : <p>暂无同轮、同题型且无发布记录的可比对照题。下次可将相似题放在同批一起测。</p>}
    {comparison && <p className="break-words text-[var(--ink-2)]">对照题「{comparison.question}」推荐率变化 {points(comparison.trend)}，目标题减去对照题的变化为 {points(comparison.relative)}。该差异不能证明发布效果。</p>}
  </section>;
}
