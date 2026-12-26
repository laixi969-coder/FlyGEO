"use client";

import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import Link from "next/link";
import React, { useMemo, useState } from "react";
import { Check, Loader2, Plus, Sparkles, X } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { RankMark, ScopeDot } from "@/components/ui/ScopeMark";
import { getBrandMeasurements, hasSamplingChannel } from "@/lib/geo/measurements";
import { diagnoseQuestions } from "@/lib/geo/opportunities";
import { rivalRecommendations } from "@/lib/geo/analyzeAnswer";
import { BlindReview } from "@/components/competitors/BlindReview";
import { RivalPriorities } from "@/components/competitors/RivalEvidence";
import { useGeoStore } from "@/store/useGeoStore";
import type { CompetitorIdentityPair } from "@/types/geo";

export default function CompetitorsPage() {
  const {
    brands,
    activeBrandId,
    probes,
    prompts,
    engines,
    primaryEngineId,
    pricingPlans,
    currentPlanId,
    updateBrand,
    mergeCompetitorAlias,
  } = useGeoStore();
  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const currentPlan = pricingPlans.find((p) => p.id === currentPlanId) || pricingPlans[0];
  const identityPairLimit = currentPlan?.competitorIdentityPairs ?? 8;
  const brandProbes = useMemo(() => getBrandMeasurements(probes, brand?.id, brand)
    .filter(p => p.providerMode === "demo" || hasSamplingChannel(p)), [probes, brand]);
  const diagnostic = useMemo(() => brand ? diagnoseQuestions(brand, prompts,
    probes.filter(p => p.providerMode === "live")) : [], [brand, prompts, probes]);

  const [newComp, setNewComp] = useState("");
  const [mergeSource, setMergeSource] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const [scanningIdentity, setScanningIdentity] = useState(false);
  const [identityPairs, setIdentityPairs] = useState<CompetitorIdentityPair[]>([]);
  const [identityMode, setIdentityMode] = useState<"demo" | "live" | null>(null);

  const handleScanIdentity = async () => {
    if (!brand || scanningIdentity) return;
    setScanningIdentity(true);
    setMergeNotice(null);
    try {
      const observed = brandProbes.flatMap((p) => p.competitorsMentioned);
      const primaryEngine =
        engines.find((e) => e.id === primaryEngineId && e.apiKey?.trim()) ||
        engines.find((e) => e.apiKey?.trim());
      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/competitor-identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          candidates: observed,
          maxPairs: identityPairLimit,
          engine: primaryEngine,
        }),
      });
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "竞对同一性扫描失败");
      }
      const pairs = (data.pairs || []) as CompetitorIdentityPair[];
      setIdentityPairs(pairs);
      setIdentityMode(data.providerMode === "live" ? "live" : "demo");
      setMergeNotice(
        pairs.length > 0
          ? `本轮已识别出 ${pairs.length} 对候选同一性竞品（每次上限 ${identityPairLimit} 对），请核对后确认归并`
          : "当前竞品名单未发现明显重复别名"
      );
    } catch (err) {
      setMergeNotice(err instanceof Error ? err.message : "扫描失败");
    } finally {
      setScanningIdentity(false);
    }
  };

  const handleConfirmPair = (pair: CompetitorIdentityPair) => {
    if (!brand) return;
    const { updatedProbesCount } = mergeCompetitorAlias(
      brand.id,
      pair.aliasName,
      pair.canonicalName
    );
    setIdentityPairs((prev) =>
      prev.map((p) => (p.id === pair.id ? { ...p, status: "merged" } : p))
    );
    setMergeNotice(
      `已归并「${pair.aliasName}」→「${pair.canonicalName}」（同步更新 ${updatedProbesCount} 条历史探测记录）`
    );
  };

  const handleMergeAllPending = () => {
    if (!brand) return;
    const pending = identityPairs.filter((p) => p.status === "pending");
    let totalUpdated = 0;
    for (const pair of pending) {
      const { updatedProbesCount } = mergeCompetitorAlias(
        brand.id,
        pair.aliasName,
        pair.canonicalName
      );
      totalUpdated += updatedProbesCount;
    }
    setIdentityPairs((prev) =>
      prev.map((p) => (p.status === "pending" ? { ...p, status: "merged" } : p))
    );
    setMergeNotice(
      `已批量归并 ${pending.length} 对竞品同一性实体，同步更新 ${totalUpdated} 条历史探测声量`
    );
  };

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
      if (brand) for (const item of rivalRecommendations(p, brand)) entry.topComps.add(item.name);
      map.set(p.promptText, entry);
    }
    return [...map.values()].map((q) => ({
      text: q.text,
      rate: q.total > 0 ? Math.round((q.hits / q.total) * 100) : 0,
      avgRank:
        q.ranks.length > 0
          ? `#${(q.ranks.reduce((a, b) => a + b, 0) / q.ranks.length).toFixed(1)}`
          : q.hits ? "提及，无推荐位次" : "未提及",
      topComps: [...q.topComps].slice(0, 4),
    }));
  }, [brandProbes, brand]);

  const sovList = useMemo(() => {
    if (!brand || !brandProbes.length) return [];
    const total = brandProbes.length;
    const selfHits = brandProbes.filter((p) => p.mentioned).length;
    const rows = [
      {
        name: brand.name,
        isSelf: true,
        hits: selfHits,
        rate: Math.round((selfHits / total) * 100),
      },
      ...brand.competitors.map((c) => {
        const hits = brandProbes.filter((p) => p.competitorsMentioned.includes(c)).length;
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
            对比「{brand.name}」与竞品的提及份额和明确推荐。渠道未知的记录不计入。　<Link className="text-[var(--accent)]" href="/actions">诊断推荐缺口 →</Link>　<Link className="text-[var(--accent)]" href="/sources">追踪具体页面 →</Link>
          </p>
        </div>

        <BlindReview key={brand.id} brand={brand} probes={probes} />
        <div className="space-y-6 peer-open:hidden">
        <RivalPriorities items={diagnostic} />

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

          {/* 竞对同一性识别（AI 自动扫描每次最多 8 对 + 手动归并） */}
          <div className="mt-4 space-y-3 border-t border-[var(--border)] pt-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[var(--ink-1)]">
                  竞对同一性识别与别名归并
                </span>
                <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--accent)]">
                  配额：每次最多 {identityPairLimit} 对
                </span>
                {identityMode && (
                  <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ink-3)]">
                    {identityMode === "live" ? "Live AI 识别" : "Demo 语义规则"}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={scanningIdentity}
                  onClick={handleScanIdentity}
                  className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-50"
                >
                  {scanningIdentity ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>AI 扫描候选对（每次 {identityPairLimit} 对）</span>
                </button>
                {identityPairs.some((p) => p.status === "pending") && (
                  <button
                    type="button"
                    onClick={handleMergeAllPending}
                    className="fg-btn-secondary inline-flex h-8 items-center gap-1 px-3 text-xs font-medium"
                  >
                    <Check className="h-3.5 w-3.5 text-[var(--up)]" />
                    <span>一键全部归并</span>
                  </button>
                )}
              </div>
            </div>

            {identityPairs.length > 0 && (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50">
                {identityPairs.map((pair) => (
                  <div
                    key={pair.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[var(--bg)] px-2 py-0.5 font-medium text-[var(--ink-2)] line-through decoration-[var(--down)]/60">
                          {pair.aliasName}
                        </span>
                        <span className="text-[var(--ink-3)]">→ 归并入</span>
                        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-[var(--accent)]">
                          {pair.canonicalName}
                        </span>
                        <span className="font-mono text-[10.5px] text-[var(--ink-3)] tabular-nums">
                          置信度 {pair.confidence}%
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ink-3)]">{pair.reason}</p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {pair.status === "merged" ? (
                        <span className="rounded bg-[var(--up-soft)] px-2 py-1 text-[11px] font-medium text-[var(--up)]">
                          已归并
                        </span>
                      ) : pair.status === "ignored" ? (
                        <span className="rounded bg-[var(--panel-2)] px-2 py-1 text-[11px] text-[var(--ink-3)]">
                          已忽略
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleConfirmPair(pair)}
                            className="fg-btn-primary h-7 px-2.5 text-[11px] font-medium"
                          >
                            确认归并
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setIdentityPairs((prev) =>
                                prev.map((p) =>
                                  p.id === pair.id ? { ...p, status: "ignored" } : p
                                )
                              )
                            }
                            className="fg-btn-secondary h-7 px-2.5 text-[11px]"
                          >
                            忽略
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {brand.competitors.length >= 2 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="font-medium text-[var(--ink-2)]">手动归并：</span>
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
                    const { updatedProbesCount } = mergeCompetitorAlias(
                      brand.id,
                      mergeSource,
                      mergeTarget
                    );
                    setMergeNotice(
                      `已将重复别名「${mergeSource}」归并入规范竞品「${mergeTarget}」（同步更新 ${updatedProbesCount} 条历史探测声量）`
                    );
                    setMergeSource("");
                    setMergeTarget("");
                  }}
                  className="fg-btn-secondary h-8 px-3 text-xs font-medium disabled:opacity-40"
                >
                  确认归并
                </button>
              </div>
            )}

            {mergeNotice && <div className="text-[11.5px] text-[var(--up)]">{mergeNotice}</div>}
          </div>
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
              按全部历史回答计算平均推荐位次。同题竞品只列出原句明确推荐的追踪对象，最多展示四个。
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
            各品牌回答覆盖率（{brandProbes.length ? `${brandProbes.length} 次${brandProbes[0].providerMode === "demo" ? "示例探测" : "实测"}` : "待实测"}）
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
                      width: `${row.rate}%`,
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
                      <RankMark mentioned={p.mentioned} rank={p.rank} recommendation={p.recommendation} />
                    </td>
                    {brand.competitors.map((c) => (
                      <td key={c} className="px-4 py-3 text-[var(--ink-2)]">
                        {p.competitorsMentioned.includes(c) ? (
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
      </div>
    </GeoShell>
  );
}
