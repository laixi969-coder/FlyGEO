"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Radar } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import { EngineScope } from "@/components/charts/EngineScope";
import { RankMark } from "@/components/ui/ScopeMark";

export default function GeoDashboardPage() {
  const router = useRouter();
  const {
    brands,
    activeBrandId,
    prompts,
    probes,
    reputations,
    engines,
    addProbeResults,
  } = useGeoStore();

  const [probing, setProbing] = useState(false);
  const [probeBanner, setProbeBanner] = useState<string | null>(null);

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandPrompts = prompts.filter((p) => p.brandId === brand?.id && p.enabled);
  const brandProbes = probes.filter((p) => p.brandId === brand?.id);
  const brandReps = reputations.filter((r) => r.brandId === brand?.id);

  // Compute Core GEO KPIs
  const metrics = useMemo(() => {
    const total = brandProbes.length;
    if (total === 0) {
      return { score: 0, mentionRate: 0, top3Rate: 0, avgRank: null as number | null, posRate: 0 };
    }
    const mentionedList = brandProbes.filter((p) => p.mentioned);
    const mentionRate = Math.round((mentionedList.length / total) * 100);
    const top3List = mentionedList.filter((p) => p.rank !== null && p.rank <= 3);
    const top3Rate = Math.round((top3List.length / total) * 100);
    const ranks = mentionedList.map((p) => p.rank).filter((r): r is number => r !== null);
    const avgRank = ranks.length > 0 ? Number((ranks.reduce((a, b) => a + b, 0) / ranks.length).toFixed(1)) : null;

    const posReps = brandReps.filter((r) => r.sentiment === "positive").length;
    const posProbes = mentionedList.filter((p) => p.sentiment === "positive").length;
    const posTotal = brandReps.length + mentionedList.length;
    const posRate = posTotal > 0 ? Math.round(((posReps + posProbes) / posTotal) * 100) : 0;

    // Composite 0-100 GEO Visibility Score
    const score = Math.min(100, Math.round(mentionRate * 0.45 + top3Rate * 0.35 + posRate * 0.2));
    return { score, mentionRate, top3Rate, avgRank, posRate };
  }, [brandProbes, brandReps]);

  // Engine breakdown
  const engineStats = useMemo(() => {
    const map = new Map<string, { name: string; total: number; hits: number; ranks: number[] }>();
    for (const p of brandProbes) {
      const entry = map.get(p.engineId) || { name: p.engineName, total: 0, hits: 0, ranks: [] };
      entry.total += 1;
      if (p.mentioned) {
        entry.hits += 1;
        if (p.rank !== null) entry.ranks.push(p.rank);
      }
      map.set(p.engineId, entry);
    }
    return [...map.entries()]
      .map(([id, d]) => ({
        id,
        name: d.name,
        rate: d.total > 0 ? Math.round((d.hits / d.total) * 100) : 0,
        avgRankNum:
          d.ranks.length > 0 ? d.ranks.reduce((a, b) => a + b, 0) / d.ranks.length : null,
        avgRank:
          d.ranks.length > 0
            ? (d.ranks.reduce((a, b) => a + b, 0) / d.ranks.length).toFixed(1)
            : "—",
        total: d.total,
      }))
      .sort((a, b) => b.rate - a.rate);
  }, [brandProbes]);

  // Exposure Gaps (unmentioned or rank > 2)
  const exposureGaps = useMemo(() => {
    return brandProbes
      .filter((p) => !p.mentioned || (p.rank !== null && p.rank >= 3))
      .slice(0, 5);
  }, [brandProbes]);

  const handleQuickProbeAll = async () => {
    if (!brand || probing) return;
    const activeEngines = engines.filter((e) => e.enabledForProbe);
    if (brandPrompts.length === 0 || activeEngines.length === 0) return;

    setProbing(true);
    setProbeBanner(null);
    try {
      const res = await fetch("/api/geo/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          prompts: brandPrompts.slice(0, 3),
          engines: activeEngines.slice(0, 5),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "探测请求失败");
      if (Array.isArray(data.results) && data.results.length > 0) {
        addProbeResults(data.results);
      }
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        setProbeBanner(
          `完成本轮探测，其中 ${data.errors.length} 次引擎请求失败（已自动隔离，不影响提及率统计）：${data.errors[0].engineName} - ${data.errors[0].message}`
        );
      }
    } catch (err) {
      setProbeBanner(err instanceof Error ? err.message : "多引擎探测执行异常");
    } finally {
      setProbing(false);
    }
  };

  if (!brand) {
    return (
      <GeoShell>
        <div className="flex h-full flex-col items-center justify-center p-8 text-center">
          <h1 className="text-lg font-medium text-[#0f172a]">尚未建立品牌档案</h1>
          <p className="mt-1.5 text-sm text-[#6b7487]">
            建立首个品牌档案并选择监测问句，立即查看各大 AI 引擎中的曝光表现
          </p>
          <Link
            href="/new-brand"
            className="mt-5 rounded-lg bg-[#0f172a] px-5 py-2.5 text-xs font-medium text-white"
          >
            前往品牌建档
          </Link>
        </div>
      </GeoShell>
    );
  }

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#6b7487]">
              <span>{brand.market === "global" ? "海外市场" : "国内市场"}</span>
              <span>·</span>
              <span>{brand.region}</span>
              <span>·</span>
              <span>{brand.categories.slice(0, 3).join(" / ")}</span>
            </div>
            <h1 className="mt-1 text-[28px] font-medium leading-[1.2] text-[#0f172a]">
              {brand.name} · GEO 曝光总览
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={handleQuickProbeAll}
              disabled={probing}
              className="flex h-9 items-center gap-2 rounded-lg bg-[#0f172a] px-4 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1e293b] disabled:opacity-50"
            >
              {probing ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <Radar className="h-4 w-4" strokeWidth={1.5} />
              )}
              <span>{probing ? "多引擎探测中" : "执行一轮多引擎探测"}</span>
            </button>
          </div>
        </div>

        {/* 4 Executive Stat Cards (Pure Numbers, Zero Decoration) */}
        {probeBanner && (
          <div className="rounded-xl border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-xs text-[#b45309]">
            {probeBanner}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-black/[0.08] bg-white p-5">
            <div className="text-xs text-[#6b7487]">AI 可见度综合评分</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-medium text-[#0f172a] tabular-nums">
                {metrics.score}
              </span>
              <span className="font-mono text-xs text-[#6b7487]">/ 100</span>
            </div>
            <div className="mt-2 text-xs text-[#4b5565]">
              基于 {brandProbes.length} 次多引擎实测综合计算
            </div>
          </div>

          <div className="rounded-xl border border-black/[0.08] bg-white p-5">
            <div className="text-xs text-[#6b7487]">AI 回答品牌提及率</div>
            <div className="mt-2 font-mono text-3xl font-medium text-[#0e6e7e] tabular-nums">
              {metrics.mentionRate}%
            </div>
            <div className="mt-2 text-xs text-[#4b5565]">
              监测词库：{brandPrompts.length} 条启用问句
            </div>
          </div>

          <div className="rounded-xl border border-black/[0.08] bg-white p-5">
            <div className="text-xs text-[#6b7487]">Top-3 推荐率 / 平均位次</div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <span className="font-mono text-3xl font-medium text-[#0f172a] tabular-nums">
                {metrics.top3Rate}%
              </span>
              <span className="font-mono text-xs text-[#6b7487] tabular-nums">
                均位 #{metrics.avgRank ?? "—"}
              </span>
            </div>
            <div className="mt-2 text-xs text-[#4b5565]">答案前 3 位推荐占比</div>
          </div>

          <div className="rounded-xl border border-black/[0.08] bg-white p-5">
            <div className="text-xs text-[#6b7487]">正面口碑占比</div>
            <div className="mt-2 font-mono text-3xl font-medium text-[#0f172a] tabular-nums">
              {metrics.posRate}%
            </div>
            <div className="mt-2 text-xs text-[#4b5565]">
              社媒雷达：{brandReps.filter((r) => r.aiRiskLevel === "high").length} 条高风险预警
            </div>
          </div>
        </div>

        {/* Main moment: radar scope (2/3) + actionable gap list (1/3) */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="rounded-xl border border-black/[0.08] bg-white p-5 lg:col-span-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-medium text-[#0f172a]">AI 引擎推荐雷达</h2>
                <p className="mt-1 text-xs text-[#6b7487]">
                  各主流大模型在行业问句中推荐「{brand.name}」的位次与提及率
                </p>
              </div>
              <Link
                href="/probes"
                className="flex shrink-0 items-center gap-1 text-xs text-[#0e6e7e] hover:underline"
              >
                <span>查看答案原文</span>
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
              </Link>
            </div>

            {engineStats.length === 0 ? (
              <div className="py-16 text-center text-xs text-[#6b7487]">
                暂无探测记录，点击右上角「执行一轮多引擎探测」生成数据
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
                <div className="flex flex-col items-center">
                  <EngineScope
                    engines={engineStats.map((e) => ({
                      id: e.id,
                      name: e.name,
                      rate: e.rate,
                      avgRank: e.avgRankNum,
                    }))}
                  />
                  <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11px] text-[#6b7487]">
                    <span>越近中心位次越靠前</span>
                    <span>点越大提及率越高</span>
                    <span className="inline-flex items-center gap-1.5">
                      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <circle cx="5" cy="5" r="4" fill="none" stroke="#dc2626" strokeWidth="1.2" />
                      </svg>
                      未提及
                    </span>
                  </div>
                </div>

                <ol className="space-y-4">
                  {engineStats.map((eng, idx) => (
                    <li key={eng.id}>
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="w-4 shrink-0 font-mono text-[11px] text-[#94a3b8] tabular-nums">
                            {idx + 1}
                          </span>
                          <span
                            className={`truncate ${
                              idx === 0 && eng.rate > 0
                                ? "font-medium text-[#0f172a]"
                                : "text-[#4b5565]"
                            }`}
                          >
                            {eng.name}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-baseline gap-3 font-mono tabular-nums">
                          <span className="text-[11px] text-[#6b7487]">均位 #{eng.avgRank}</span>
                          <span className="w-10 text-right font-medium text-[#0f172a]">
                            {eng.rate}%
                          </span>
                        </span>
                      </div>
                      <div className="ml-6 mt-2 h-1 overflow-hidden rounded-full bg-[#eceff4]">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.max(eng.rate, 2)}%`,
                            backgroundColor: idx === 0 && eng.rate > 0 ? "#0e6e7e" : "#94a3b8",
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-black/[0.08] bg-white p-5 lg:col-span-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium text-[#0f172a]">优先修复的曝光缺口</h2>
                <p className="mt-1 text-xs text-[#6b7487]">
                  未提及或排名靠后的高意图问句
                </p>
              </div>
            </div>

            <div className="mt-5 divide-y divide-black/[0.06]">
              {exposureGaps.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#6b7487]">
                  当前暂无明显曝光缺口
                </div>
              ) : (
                exposureGaps.map((gap) => (
                  <div key={gap.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className="line-clamp-2 text-[13px] leading-5 text-[#111827]">
                        {gap.promptText}
                      </p>
                      <RankMark mentioned={gap.mentioned} rank={gap.rank} className="shrink-0" />
                    </div>
                    <div className="mt-2 flex items-start justify-between gap-3 text-[11px] leading-4 text-[#6b7487]">
                      <span className="min-w-0">
                        {gap.engineName}
                        {gap.competitorsMentioned.length > 0
                          ? ` · 竞品占位：${gap.competitorsMentioned.slice(0, 2).join("、")}`
                          : ""}
                      </span>
                      <button
                        onClick={() =>
                          router.push(`/content?prompt=${encodeURIComponent(gap.promptText)}`)
                        }
                        className="shrink-0 whitespace-nowrap font-medium text-[#0e6e7e] hover:underline"
                      >
                        生成优化稿件
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        {/* Latest Probe Log Table */}
        <section className="overflow-hidden rounded-xl border border-black/[0.08] bg-white">
          <div className="flex h-12 items-center justify-between border-b border-black/[0.06] px-5">
            <h2 className="text-sm font-medium text-[#0f172a]">最新多引擎探测记录</h2>
            <Link href="/probes" className="text-xs text-[#0e6e7e] hover:underline">
              全部记录 ({brandProbes.length})
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.06] text-[#6b7487]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">监测问句</th>
                  <th className="px-4 py-2.5 font-medium">AI 引擎</th>
                  <th className="px-4 py-2.5 font-medium">推荐位次</th>
                  <th className="px-4 py-2.5 font-medium">情绪</th>
                  <th className="px-4 py-2.5 font-medium">同屏竞品</th>
                  <th className="px-4 py-2.5 text-right font-medium">模式</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {brandProbes.slice(0, 6).map((p) => (
                  <tr key={p.id} className="transition-colors duration-150 hover:bg-[#f8fafc]">
                    <td className="max-w-xs truncate px-5 py-3 text-[#111827]">
                      {p.promptText}
                    </td>
                    <td className="px-4 py-3 text-[#4b5565]">{p.engineName}</td>
                    <td className="px-4 py-3">
                      <RankMark mentioned={p.mentioned} rank={p.rank} />
                    </td>
                    <td className="px-4 py-3 text-[#4b5565]">
                      {p.sentiment === "positive"
                        ? "正面"
                        : p.sentiment === "negative"
                          ? "负面"
                          : "中性"}
                    </td>
                    <td className="px-4 py-3 text-[#6b7487]">
                      {p.competitorsMentioned.join("、") || "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[11px] text-[#6b7487]">
                      {p.providerMode === "live" ? "Live" : "Demo"}
                    </td>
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
