"use client";

import React, { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { RankMark, ScopeDot } from "@/components/ui/ScopeMark";
import { useGeoStore } from "@/store/useGeoStore";

export default function CompetitorsPage() {
  const { brands, activeBrandId, probes, updateBrand } = useGeoStore();
  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = probes.filter((p) => p.brandId === brand?.id);

  const [newComp, setNewComp] = useState("");
  const [mergeSource, setMergeSource] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);

  // Per-engine answer seat breakdown (ep03.mp4: 提及率 / Top3 / 首位率 / 平均位次 / SOV / 口碑倾向)
  const engineSeatRows = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        total: number;
        hits: number;
        top3: number;
        rank1: number;
        ranks: number[];
        compHits: number;
        pos: number;
        neg: number;
      }
    >();
    for (const p of brandProbes) {
      const entry = map.get(p.engineId) || {
        name: p.engineName,
        total: 0,
        hits: 0,
        top3: 0,
        rank1: 0,
        ranks: [],
        compHits: 0,
        pos: 0,
        neg: 0,
      };
      entry.total += 1;
      entry.compHits += p.competitorsMentioned.length;
      if (p.mentioned) {
        entry.hits += 1;
        if (p.rank !== null) {
          entry.ranks.push(p.rank);
          if (p.rank <= 3) entry.top3 += 1;
          if (p.rank === 1) entry.rank1 += 1;
        }
        if (p.sentiment === "positive") entry.pos += 1;
        if (p.sentiment === "negative") entry.neg += 1;
      }
      map.set(p.engineId, entry);
    }
    return [...map.entries()].map(([id, d]) => {
      const rate = d.total > 0 ? Math.round((d.hits / d.total) * 100) : 0;
      const top3Rate = d.total > 0 ? Math.round((d.top3 / d.total) * 100) : 0;
      const rank1Rate = d.total > 0 ? Math.round((d.rank1 / d.total) * 100) : 0;
      const avgRank =
        d.ranks.length > 0
          ? `#${(d.ranks.reduce((a, b) => a + b, 0) / d.ranks.length).toFixed(1)}`
          : "-";
      const sovDenom = d.hits + d.compHits;
      const sov = sovDenom > 0 ? Math.round((d.hits / sovDenom) * 100) : 0;
      const sentiment =
        d.pos > d.neg ? "偏正面" : d.neg > d.pos ? "偏负面" : d.hits > 0 ? "中性" : "-";
      return { id, name: d.name, rate, top3Rate, rank1Rate, avgRank, sov, sentiment };
    });
  }, [brandProbes]);

  // Per-question rank distribution (ep03.mp4: 问题排名分布)
  const questionRankRows = useMemo(() => {
    const map = new Map<
      string,
      { text: string; total: number; hits: number; ranks: number[]; topComps: Set<string> }
    >();
    for (const p of brandProbes) {
      const entry = map.get(p.promptText) || {
        text: p.promptText,
        total: 0,
        hits: 0,
        ranks: [],
        topComps: new Set<string>(),
      };
      entry.total += 1;
      if (p.mentioned) {
        entry.hits += 1;
        if (p.rank !== null) entry.ranks.push(p.rank);
      }
      for (const c of p.competitorsMentioned.slice(0, 3)) entry.topComps.add(c);
      map.set(p.promptText, entry);
    }
    return [...map.values()].map((q) => ({
      text: q.text,
      rate: q.total > 0 ? Math.round((q.hits / q.total) * 100) : 0,
      avgRank:
        q.ranks.length > 0
          ? `#${(q.ranks.reduce((a, b) => a + b, 0) / q.ranks.length).toFixed(1)}`
          : "未提及",
      topComps: [...q.topComps].slice(0, 4),
    }));
  }, [brandProbes]);

  const sovList = useMemo(() => {
    if (!brand) return [];
    const total = Math.max(brandProbes.length, 1);
    const selfHits = brandProbes.filter((p) => p.mentioned).length;
    const rows = [
      {
        name: brand.name,
        isSelf: true,
        hits: selfHits,
        rate: Math.round((selfHits / total) * 100),
      },
      ...brand.competitors.map((c) => {
        const lowerC = c.toLowerCase();
        const hits = brandProbes.filter(
          (p) =>
            p.competitorsMentioned.includes(c) || p.answerText.toLowerCase().includes(lowerC)
        ).length;
        return {
          name: c,
          isSelf: false,
          hits,
          rate: Math.round((hits / total) * 100),
        };
      }),
    ];
    return rows.sort((a, b) => b.rate - a.rate);
  }, [brand, brandProbes]);

  if (!brand) {
    return (
      <GeoShell>
        <div className="p-8 text-sm text-[var(--ink-3)]">请先新建品牌档案</div>
      </GeoShell>
    );
  }

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
            竞品声量与格局对比
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-3)]">
            对比「{brand.name}」与核心竞品在相同 AI 问句下的推荐声量份额（SOV）与占位差距
          </p>
        </div>

        {/* Manage Competitors */}
        <section className="fg-card p-5">
          <div className="text-xs font-medium text-[var(--ink-2)]">追踪竞品列表</div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {brand.competitors.map((c) => (
              <span
                key={c}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs text-[var(--ink-1)]"
              >
                <span>{c}</span>
                <button
                  onClick={() =>
                    updateBrand(brand.id, {
                      competitors: brand.competitors.filter((x) => x !== c),
                    })
                  }
                  className="text-[var(--ink-3)] hover:text-[var(--down)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
              </span>
            ))}
            <div className="flex items-center gap-1.5">
              <input
                value={newComp}
                onChange={(e) => setNewComp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newComp.trim()) {
                    updateBrand(brand.id, {
                      competitors: [...new Set([...brand.competitors, newComp.trim()])],
                    });
                    setNewComp("");
                  }
                }}
                placeholder="新增竞品名称"
                className="h-8 w-40 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 text-xs outline-none focus:border-[var(--accent)]"
              />
              <button
                onClick={() => {
                  if (!newComp.trim()) return;
                  updateBrand(brand.id, {
                    competitors: [...new Set([...brand.competitors, newComp.trim()])],
                  });
                  setNewComp("");
                }}
                className="fg-btn-primary flex h-8 items-center gap-1 px-3 text-xs font-medium"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} /> 添加
              </button>
            </div>
          </div>

          {/* 竞对同一性识别与别名合并 */}
          {brand.competitors.length >= 2 && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4 text-xs">
              <span className="font-medium text-[var(--ink-2)]">竞对同一性识别 / 别名合并：</span>
              <select
                value={mergeSource}
                onChange={(e) => setMergeSource(e.target.value)}
                className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 text-xs outline-none"
              >
                <option value="">选择重复别名...</option>
                {brand.competitors.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <span className="text-[var(--ink-3)]">合并入</span>
              <select
                value={mergeTarget}
                onChange={(e) => setMergeTarget(e.target.value)}
                className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 text-xs outline-none"
              >
                <option value="">选择规范主名...</option>
                {brand.competitors
                  .filter((c) => c !== mergeSource)
                  .map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={!mergeSource || !mergeTarget || mergeSource === mergeTarget}
                onClick={() => {
                  updateBrand(brand.id, {
                    competitors: brand.competitors.filter((c) => c !== mergeSource),
                  });
                  setMergeNotice(`已将重复别名「${mergeSource}」归并入规范竞品「${mergeTarget}」`);
                  setMergeSource("");
                  setMergeTarget("");
                  setTimeout(() => setMergeNotice(null), 3200);
                }}
                className="fg-btn-secondary h-8 px-3 text-xs font-medium disabled:opacity-40"
              >
                确认归并
              </button>
              {mergeNotice && <span className="text-[var(--up)]">{mergeNotice}</span>}
            </div>
          )}
        </section>

        {/* Answer Seat: Per-Engine Breakdown */}
        <section className="fg-card overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">
              答案席位 · 各引擎指标明细
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">
              逐引擎查看提及率、Top-3 推荐率、首位推荐率 (#1)、平均位次、声量份额 (SOV) 与口碑倾向
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">AI 引擎</th>
                  <th className="px-4 py-2.5 text-right font-medium">提及率</th>
                  <th className="px-4 py-2.5 text-right font-medium">Top-3 推荐率</th>
                  <th className="px-4 py-2.5 text-right font-medium">首位率 (#1)</th>
                  <th className="px-4 py-2.5 text-right font-medium">平均位次</th>
                  <th className="px-4 py-2.5 text-right font-medium">声量份额 SOV</th>
                  <th className="px-5 py-2.5 text-right font-medium">口碑倾向</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {engineSeatRows.map((row) => (
                  <tr key={row.id} className="hover:bg-[var(--panel-2)]/60">
                    <td className="px-5 py-3 font-medium text-[var(--ink-1)]">{row.name}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-[var(--accent)] tabular-nums">
                      {row.rate}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                      {row.top3Rate}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                      {row.rank1Rate}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[var(--ink-2)] tabular-nums">
                      {row.avgRank}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                      {row.sov}%
                    </td>
                    <td className="px-5 py-3 text-right text-[var(--ink-2)]">{row.sentiment}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Question Rank Distribution */}
        <section className="fg-card overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">问题排名分布</h2>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">
              按监测问句查看品牌平均排第几，以及同题中 AI 推荐的头部竞品名单
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">监测问句</th>
                  <th className="px-4 py-2.5 text-right font-medium">提及率</th>
                  <th className="px-4 py-2.5 text-right font-medium">平均位次</th>
                  <th className="px-5 py-2.5 font-medium">同题推荐竞品</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {questionRankRows.map((q) => (
                  <tr key={q.text} className="hover:bg-[var(--panel-2)]/60">
                    <td className="max-w-md truncate px-5 py-3 font-medium text-[var(--ink-1)]">
                      {q.text}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-[var(--accent)] tabular-nums">
                      {q.rate}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                      {q.avgRank}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {q.topComps.length === 0 ? (
                          <span className="text-[var(--ink-3)]">-</span>
                        ) : (
                          q.topComps.map((c) => (
                            <span
                              key={c}
                              className="rounded bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]"
                            >
                              {c}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Share of Voice Comparison */}
        <section className="fg-card p-6">
          <h2 className="text-sm font-medium text-[var(--ink-1)]">
            AI 推荐声量份额排行（基于 {brandProbes.length} 次实测）
          </h2>
          <div className="mt-5 space-y-4">
            {sovList.map((row) => (
              <div key={row.name} className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className={row.isSelf ? "font-medium text-[var(--ink-1)]" : "text-[var(--ink-2)]"}>{row.name}</span>
                    {row.isSelf && (
                      <span className="rounded border border-[var(--border-strong)] px-1.5 text-[11px] leading-4 text-[var(--ink-3)]">
                        我方品牌
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[var(--ink-3)] tabular-nums">
                    提及 {row.hits} 次 ·{" "}
                    <span className="font-medium text-[var(--ink-1)]">{row.rate}%</span>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--panel-2)]">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(row.rate, 2)}%`,
                      backgroundColor: row.isSelf ? "var(--accent)" : "var(--ink-3)",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Head-to-Head Matrix */}
        <section className="overflow-hidden fg-card">
          <div className="border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">逐问句同屏攻防矩阵</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">监测问句</th>
                  <th className="px-4 py-2.5 font-medium">引擎</th>
                  <th className="px-4 py-2.5 font-medium">{brand.name}</th>
                  {brand.competitors.map((c) => (
                    <th key={c} className="px-4 py-2.5 font-medium">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {brandProbes.map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--panel-2)]">
                    <td className="max-w-xs truncate px-5 py-3 text-[var(--ink-1)]">
                      {p.promptText}
                    </td>
                    <td className="px-4 py-3 text-[var(--ink-3)]">{p.engineName}</td>
                    <td className="px-4 py-3">
                      <RankMark mentioned={p.mentioned} rank={p.rank} />
                    </td>
                    {brand.competitors.map((c) => (
                      <td key={c} className="px-4 py-3 text-[var(--ink-2)]">
                        {p.competitorsMentioned.includes(c) ||
                        p.answerText.toLowerCase().includes(c.toLowerCase()) ? (
                          <span className="inline-flex items-center gap-1.5">
                            <ScopeDot live color="var(--ink-3)" />
                            已出现
                          </span>
                        ) : (
                          <span className="text-[var(--ink-3)]">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </GeoShell>
  );
}
