"use client";

import React, { useMemo, useState } from "react";
import { consumerStability } from "@/lib/geo/consumerStability";
import { consumerEntry, consumerPlatforms } from "@/lib/geo/consumerEvidence";
import { effectiveProbe } from "@/lib/geo/analyzeAnswer";
import type { BrandProfile, ProbeResult } from "@/types/geo";

const labels = { mixed: "推荐有波动", consistent: "明确推荐与否一致", single: "单次观察", unverified: "条件未核验", no_evidence: "证据不足" };

export function ConsumerStability({ brand, samples }: { brand: BrandProfile; samples: ProbeResult[] }) {
  // liveAnswers excludes missing receipts and replays, both of which this panel needs to explain.
  const { data, answers } = useMemo(() => {
    const rows = samples.filter(p => p.brandId === brand.id && p.providerMode === "live" && consumerEntry(p))
      .map(p => p.answerText?.trim() && p.promptText?.trim() ? effectiveProbe(p, brand) : p);
    return { data: consumerStability(brand.id, rows), answers: new Map(rows.map(p => [p.id, p])) };
  }, [brand, samples]);
  const [filter, setFilter] = useState("");
  const groups = data.groups.filter(g => !filter || g.status === filter);
  return <section className="fg-card min-w-0 space-y-3 p-5 text-xs" id="consumer-stability">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">官网与应用 · 多会话稳定性</h2>
      <a className="text-[var(--accent)] underline" href="/probes">补充真实回答</a>
    </div>
    {!data.groups.length ? <p>暂无官网或应用样本。请用同一原题开启新会话，记录登录状态、地区、模式、模型和设备。</p> : <>
      <div className="flex flex-wrap justify-between gap-2">
        <p className="leading-6 tabular-nums">可比 {data.repeated} 组 · 波动 {data.mixed} 组 · 单次 {data.singles} 组 · 未核验 {data.unverified} 条 · 证据不足 {data.noEvidence} 条 · 排重 {data.duplicates} 条</p>
        <select aria-label="按多会话结果筛选" className="fg-input max-w-full" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">全部结果</option>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      <ol className="max-h-80 divide-y divide-[var(--border)] overflow-auto rounded-lg border border-[var(--border)]">
        {groups.length === 0 && <li className="p-3">暂无此类记录。</li>}
        {groups.map(g => {
          const platform = consumerPlatforms.find(p => p.id === g.platform)?.name;
          const conditions = [platform, g.channel === "official_app" ? "应用" : "官网",
            { guest: "访客", signed_in: "已登录", unknown: "" }[g.session], g.region, g.station, g.mode, g.model,
            g.device === "mobile" ? "移动端" : g.device === "desktop" ? "桌面端" : ""];
          return <li key={g.ids[0]} className="space-y-1 break-words p-3 leading-5">
            <div className="flex flex-wrap justify-between gap-x-3">
              <strong className="min-w-0">{g.question || "原题缺失"}</strong>
              <span className={g.status === "mixed" || g.missing.length ? "text-[var(--warn)]" : ""}>{labels[g.status]}
                {g.rate !== null && <b className="ml-2 tabular-nums">明确推荐 {g.recommended}/{g.total}（{g.rate}%）</b>}</span>
            </div>
            <p className="text-[var(--ink-2)]">{conditions.filter(Boolean).join(" · ")}</p>
            {!!g.missing.length && <p>待核对{g.missing.join("、")}，不计入可比组。</p>}
            <div className="flex flex-wrap gap-x-3">
              {g.ids.map((id, index) => <a key={id} href={"/probes#answer-" + encodeURIComponent(id)} className="text-[var(--accent)] underline">
                {g.total > 1 ? "样本 " + (index + 1) : "查看原文"} · {g.status === "no_evidence" ? "待核实" : answers.get(id)?.recommendation || "待判断"}
              </a>)}
            </div>
          </li>;
        })}
      </ol>
      <p className="leading-5 text-[var(--ink-3)]">按原题、平台、渠道、登录状态、地区、模式、模型和设备分组。同组至少两份不同会话凭据才计算明确推荐占比。截图摘要仅用于排重，无法证明会话独立。结果只描述已录样本，不能推断统计显著性或发布效果。</p>
    </>}
  </section>;
}
