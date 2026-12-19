"use client";

import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowRight,
  Award,
  Loader2,
  MessageSquareHeart,
  Radar,
  Target,
} from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { DEMO_BRAND_ID, getBrandMeasurements, latestModelBatches } from "@/lib/geo/measurements";
import { isEngineConfigured, selectedProbeTargets } from "@/data/engines";
import { useGeoStore } from "@/store/useGeoStore";
import { EngineScope } from "@/components/charts/EngineScope";
import { buildEntityMatcher } from "@/lib/geo/diagnostics";
import { AnswerText } from "@/components/probes/AnswerText";
import { diagnoseQuestions } from "@/lib/geo/opportunities";
import { checkpoints } from "@/lib/geo/verification";
import { explicitRecommendation,questionProgress } from "@/lib/geo/questionProgress";
import { RankMark } from "@/components/ui/ScopeMark";

export default function GeoDashboardPage() {
  const router = useRouter();
  const {
    actionItems, articles,
    brands,
    activeBrandId,
    prompts,
    probes,
    reputations,
    engines,
    envConfiguredIds,
    addProbeResults,
    updateBrand,
  } = useGeoStore();

  const [probing, setProbing] = useState(false);
  const [probeBanner, setProbeBanner] = useState<string | null>(null);
  const [hoveredEngineId, setHoveredEngineId] = useState<string | null>(null);

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandPrompts = prompts.filter((p) => p.brandId === brand?.id && p.enabled);
  const brandProbes = getBrandMeasurements(probes, brand?.id);
  const brandReps = reputations.filter((r) => r.brandId === brand?.id);
  const activeEngines = selectedProbeTargets(engines);
  const liveEngines = activeEngines.filter((e) => isEngineConfigured(e, envConfiguredIds));
  const needsConfig = !liveEngines.length && brand?.id !== DEMO_BRAND_ID;

  // Compute Core GEO KPIs (4-dimension visibility score + #1 rate + SOV)
  const metrics = useMemo(() => {
    const total = brandProbes.length;
    if (total === 0) {
      return {
        score: 0,
        mentionRate: 0,
        top3Rate: 0,
        rank1Rate: 0,
        avgRank: null as number | null,
        posRate: 0,
        citationRate: 0,
        sovRate: 0,
        rankScore: 0,
      };
    }
    const mentionedList = brandProbes.filter((p) => p.mentioned);
    const mentionRate = Math.round((mentionedList.length / total) * 100);
    const top3List = mentionedList.filter((p) => p.rank !== null && p.rank <= 3);
    const top3Rate = Math.round((top3List.length / total) * 100);
    const rank1List = mentionedList.filter((p) => p.rank === 1);
    const rank1Rate = Math.round((rank1List.length / total) * 100);
    const ranks = mentionedList.map((p) => p.rank).filter((r): r is number => r !== null);
    const avgRank =
      ranks.length > 0 ? Number((ranks.reduce((a, b) => a + b, 0) / ranks.length).toFixed(1)) : null;

    const posReps = brandReps.filter((r) => r.sentiment === "positive").length;
    const posProbes = mentionedList.filter((p) => p.sentiment === "positive").length;
    const posTotal = brandReps.length + mentionedList.length;
    const posRate = posTotal > 0 ? Math.round(((posReps + posProbes) / posTotal) * 100) : 0;

    const citedCount = brandProbes.filter((p) => (p.citations || []).length > 0).length;
    const citationRate = Math.round((citedCount / total) * 100);

    const compMentions = brandProbes.reduce((sum, p) => sum + p.competitorsMentioned.length, 0);
    const sovDenom = mentionedList.length + compMentions;
    const sovRate = sovDenom > 0 ? Math.round((mentionedList.length / sovDenom) * 100) : 0;

    const rankScore = Math.min(100, Math.round(top3Rate * 0.7 + rank1Rate * 0.3));
    // 4-dimension weighted composite 0-100 GEO Visibility Score: 曝光 35% · 排名 30% · 口碑 20% · 信源 15%
    const score = Math.min(
      100,
      Math.round(mentionRate * 0.35 + rankScore * 0.3 + posRate * 0.2 + citationRate * 0.15)
    );
    return {
      score,
      mentionRate,
      top3Rate,
      rank1Rate,
      avgRank,
      posRate,
      citationRate,
      sovRate,
      rankScore,
    };
  }, [brandProbes, brandReps]);

  // Auto-discovered competitors mentioned by AI but not yet tracked
  const untrackedCompetitors = useMemo(() => {
    if (!brand) return [];
    const tracked = new Set(brand.competitors.map((c) => c.toLowerCase()));
    const discovered = new Set<string>();
    for (const p of brandProbes) {
      for (const c of p.competitorsMentioned) {
        if (c.trim() && !tracked.has(c.trim().toLowerCase())) {
          discovered.add(c.trim());
        }
      }
    }
    return [...discovered].slice(0, 5);
  }, [brand, brandProbes]);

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
            : "-",
        total: d.total,
      }))
      .sort((a, b) => b.rate - a.rate);
  }, [brandProbes]);

  // Exposure Gaps (unmentioned or rank > 2)
  const exposureGaps = useMemo(() => {
    const matcher = brand && buildEntityMatcher([brand.name, ...(brand.aliases || [])]);
    return latestModelBatches(brandProbes)
      .filter(p => !p.brandedPrompt && !p.productPrompt && !matcher?.test(p.promptText))
      .filter(p => !p.mentioned || (p.rank !== null && p.rank >= 3))
      .sort((a, b) => Number(a.mentioned) - Number(b.mentioned) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5);
  }, [brandProbes, brand]);

  const natural = useMemo(
    () => (brand ? diagnoseQuestions(brand, prompts, brandProbes).filter((d) => d.natural) : []),
    [brand, prompts, probes],
  );
  const samples = natural.flatMap((d) => d.samples);
  const hits = samples.filter((s) => s.mentioned).length;
  const recommended = samples.filter((s) => explicitRecommendation(s, brand)).length;
  const priority =
    exposureGaps.find((p) => samples.includes(p)) ??
    samples.find((p) => !p.humanReview) ??
    samples[0] ??
    brandProbes[0];
  const currentPrompt = natural.find((d) => d.samples.includes(priority))?.prompt;
  const now = Date.now();
  const due = articles.filter((a) => a.brandId === brand?.id && checkpoints(a, now).some((c) => c.due));
  const progress = priority && questionProgress(priority, actionItems, articles, now, currentPrompt?.id);
  const original = priority ? "/probes#answer-" + encodeURIComponent(priority.id) : "/probes#question-bank";
  const review = priority && !priority.humanReview;
  const highRiskCount = brandReps.filter((r) => r.aiRiskLevel === "high").length;

  const handleQuickProbeAll = async () => {
    if (!brand || probing) return;
    if (brand?.market === "domestic" && brand.id !== DEMO_BRAND_ID) return router.push("/probes#domestic-coverage");
    if (needsConfig || !activeEngines.length) return router.push("/settings/api");
    if (brandPrompts.length === 0) return router.push("/probes");

    setProbing(true);
    setProbeBanner(null);
    try {
      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          prompts: brandPrompts.slice(0, 3),
          engines: (liveEngines.length ? liveEngines : activeEngines).slice(0, 5),
          mode: liveEngines.length ? "live" : "demo",
        }),
      });
      if (!res.ok) throw new Error(data.error || "探测请求失败");
      if (Array.isArray(data.results) && data.results.length > 0) {
        await addProbeResults(data.results);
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
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Radar className="h-5 w-5" strokeWidth={1.6} />
          </div>
          <h1 className="mt-4 text-lg font-semibold tracking-[-0.02em] text-[var(--ink-1)]">
            尚未建立品牌档案
          </h1>
          <p className="mt-1.5 max-w-md text-sm text-[var(--ink-3)]">
            建立首个品牌档案并选择监测问句，立即查看各大 AI 引擎中的曝光表现
          </p>
          <Link
            href="/new-brand"
            className="fg-btn-primary mt-5 inline-flex h-9 items-center px-5 text-xs font-medium"
          >
            前往品牌建档
          </Link>
        </div>
      </GeoShell>
    );
  }

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1380px] space-y-6 px-6 py-7 lg:px-8">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-3)]">
              <span className="rounded-md bg-[var(--panel-2)] px-2.5 py-0.5 font-medium text-[var(--ink-2)]">
                {brand.market === "global" ? "海外市场" : "国内市场"}
              </span>
              <span>{brand.region}</span>
              <span className="text-[var(--border-strong)]">/</span>
              <span>{brand.categories.slice(0, 3).join(" · ")}</span>
            </div>
            <h1 className="mt-2 text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)] sm:text-[28px]">
              {brand.name} · 品牌概要
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={handleQuickProbeAll}
              disabled={probing}
              className="fg-btn-secondary flex h-10 items-center gap-2 px-4 text-sm font-medium disabled:opacity-50"
            >
              {probing ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.6} />
              ) : (
                <Radar className="h-4 w-4" strokeWidth={1.6} />
              )}
              <span>{probing ? "探测中…" : brand?.market === "domestic" && brand.id !== DEMO_BRAND_ID ? "国内七家实测" : needsConfig ? "配置实测引擎" : liveEngines.length ? "执行一轮多引擎探测" : "运行示例探测"}</span>
            </button>
          </div>
        </div>

        {priority && progress && <section className="fg-card space-y-5 p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--ink-2)]">
            <span className="font-semibold text-[var(--accent)]">{priority.providerMode==="demo"?"本地示例 · ":""}{review?"优先核对这条客户问题":"继续处理这条客户问题"}</span>
            <span>{priority.engineName} · {new Date(priority.createdAt).toLocaleDateString("zh-CN")}</span>
          </div>
          <h2 className="max-w-4xl break-words text-xl font-semibold sm:text-2xl">{priority.promptText}</h2>
          <blockquote className="border-l-2 border-[var(--accent)] pl-4 leading-7 [overflow-wrap:anywhere]">
            <p className="line-clamp-3"><AnswerText text={priority.answerText}/></p>
          </blockquote>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 text-sm leading-6 text-[var(--ink-2)]">
              <p>{review?"自动判断":"已人工核验"} · {priority.humanReview?.verdict==="incorrect_info"?"信息有误":priority.humanReview?.verdict==="not_recommended"?"明确不推荐":explicitRecommendation(priority,brand)?"明确推荐":(priority.humanReview?priority.humanReview.verdict!=="absent":priority.mentioned)?"提及，未确认推荐":"未提及"}</p>
              <p className="break-words">{progress.status}</p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <Link className="font-medium text-[var(--accent)]" href={review?progress.href:original}>{review?progress.label:"查看原话"}</Link>
              <Link className="fg-btn-primary inline-flex min-h-11 items-center gap-2 px-4" href={review?original:progress.href}>{review?"核对原话":progress.label}<ArrowRight size={16}/></Link>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-4 text-sm text-[var(--ink-2)]">
            {[["未点名提及",hits],["明确推荐",recommended]].map(([label,n])=><div key={label}>{label}<strong className="mt-1 block text-xl text-[var(--ink-1)]">{samples.length?n+" / "+samples.length:"待测"}</strong></div>)}
            <Link href={due.length?"/effect#article-"+encodeURIComponent(due[0].id):"/effect"}>到期复测 ↗<strong className="mt-1 block text-xl text-[var(--accent)]">{due.length} 篇</strong></Link>
          </div>
          <p className="text-xs leading-relaxed text-[var(--ink-3)]">前两项只统计启用的未点名问法，排除产品归属题。每个模型和问题取最新一批。提及按名称匹配，推荐优先采用人工核验，其余按原话识别。</p>
        </section>}

        {untrackedCompetitors.length > 0 && (
          <div className="fg-card flex flex-wrap items-center justify-between gap-3 border-[var(--accent)]/25 bg-[var(--accent-soft)]/50 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-[var(--ink-1)]">
              <span className="font-semibold">
                AI 回答里新发现 {untrackedCompetitors.length} 个待确认的名称：
              </span>
              {untrackedCompetitors.map((c) => (
                <span
                  key={c}
                  className="rounded-md bg-[var(--bg)] px-2 py-0.5 font-medium text-[var(--accent)]"
                >
                  {c}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                updateBrand(brand.id, {
                  competitors: [...new Set([...brand.competitors, ...untrackedCompetitors])],
                })
              }
              className="fg-btn-secondary h-7 px-3 text-[11.5px] font-medium"
            >
              一键加入竞品追踪
            </button>
          </div>
        )}

        {probeBanner && (
          <div className="rounded-xl border border-[var(--warn)]/25 bg-[var(--warn-soft)] px-4 py-3 text-xs text-[var(--warn)]">
            {probeBanner}
          </div>
        )}

        {brandProbes.length === 0 ? (
          <section className="fg-card p-6">
            <h2 className="text-base font-semibold text-[var(--ink-1)]">尚未建立实测基线</h2>
            <p className="mt-1.5 text-sm text-[var(--ink-3)]">
              已启用 {brandPrompts.length} 道监测问题。首次取得模型实测回答后，这里会显示提及率、推荐位次和引用来源。
            </p>
          </section>
        ) : (<details className="space-y-4">
          <summary className="cursor-pointer py-3 text-sm font-semibold">展开全部问法、综合分、声量与口碑 · 含点名问题 · {brandProbes.filter(p=>p.mentioned).length} / {brandProbes.length} 份提及</summary>
          <div className="fg-enter fg-overview-metrics grid grid-cols-2 gap-4 lg:grid-cols-[1.45fr_1fr_1fr_1fr_1fr]"
          style={{ ["--stagger" as string]: 0 }}
        >
          {/* Hero KPI Tile — 4-Dimension Breakdown (曝光 / 排名 / 口碑 / 信源) */}
          <div className="fg-card fg-card-interactive flex flex-col justify-between p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Activity className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <span className="text-[13.5px] font-medium text-[var(--ink-2)]">AI 可见度综合分</span>
              </div>
              <span
                className="rounded-md px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums"
                style={{
                  backgroundColor: metrics.score >= 60 ? "var(--up-soft)" : "var(--warn-soft)",
                  color: metrics.score >= 60 ? "var(--up)" : "var(--warn)",
                }}
              >
                {metrics.score >= 70 ? "领先" : metrics.score >= 50 ? "爬坡" : "待补位"}
              </span>
            </div>

            <div className="mt-3.5 flex items-baseline gap-2">
              <span className="font-mono text-[38px] font-semibold leading-none tracking-[-0.03em] text-[var(--ink-1)] tabular-nums">
                {metrics.score}
              </span>
              <span className="font-mono text-xs text-[var(--ink-3)]">/ 100</span>
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-x-3.5 gap-y-2 text-xs">
              {[
                { label: "曝光", val: metrics.mentionRate },
                { label: "排名", val: metrics.rankScore },
                { label: "口碑", val: metrics.posRate },
                { label: "回答含链接", val: metrics.citationRate },
              ].map((dim) => (
                <div key={dim.label} className="flex items-center gap-1.5">
                  <span className="w-7 text-[var(--ink-3)]">{dim.label}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--panel-2)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${Math.max(dim.val, 4)}%` }}
                    />
                  </div>
                  <span className="w-7 text-right font-mono text-[var(--ink-2)] tabular-nums">
                    {dim.val}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Stat 2: Mention Rate */}
          <div className="fg-card fg-card-interactive flex flex-col justify-between p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--panel-2)] text-[var(--ink-2)]">
                <Target className="h-4 w-4" strokeWidth={1.6} />
              </span>
              <span className="font-mono text-xs text-[var(--ink-3)] tabular-nums">
                {brandPrompts.length} 问句
              </span>
            </div>
            <div className="mt-4">
              <div className="text-[13.5px] text-[var(--ink-3)]">全部问法提及率</div>
              <div className="mt-1.5 font-mono text-[30px] font-semibold leading-none tracking-[-0.02em] text-[var(--accent)] tabular-nums">
                {metrics.mentionRate}%
              </div>
            </div>
            <div className="mt-3 text-xs text-[var(--ink-3)]">
              基于 {brandProbes.length} 次{brandProbes[0].providerMode === "demo" ? "示例探测" : "实测"}
            </div>
          </div>

          {/* Stat 3: Top-3 Rate & Avg Rank */}
          <div className="fg-card fg-card-interactive flex flex-col justify-between p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--panel-2)] text-[var(--ink-2)]">
                <Award className="h-4 w-4" strokeWidth={1.6} />
              </span>
              <span className="rounded-md bg-[var(--panel-2)] px-2 py-0.5 font-mono text-xs text-[var(--ink-2)] tabular-nums">
                均位 #{metrics.avgRank ?? "-"}
              </span>
            </div>
            <div className="mt-4">
              <div className="text-[13.5px] text-[var(--ink-3)]">Top-3 推荐率</div>
              <div className="mt-1.5 font-mono text-[30px] font-semibold leading-none tracking-[-0.02em] text-[var(--ink-1)] tabular-nums">
                {metrics.top3Rate}%
              </div>
            </div>
            <div className="mt-3 font-mono text-xs text-[var(--ink-3)] tabular-nums">
              首位推荐率 (#1)：{metrics.rank1Rate}%
            </div>
          </div>

          {/* Stat 4: SOV Share of Voice */}
          <div className="fg-card fg-card-interactive flex flex-col justify-between p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--panel-2)] text-[var(--ink-2)]">
                <Radar className="h-4 w-4" strokeWidth={1.6} />
              </span>
              <Link
                href="/competitors"
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                看席位
              </Link>
            </div>
            <div className="mt-4">
              <div className="text-[13.5px] text-[var(--ink-3)]">声量份额（SOV）</div>
              <div className="mt-1.5 font-mono text-[30px] font-semibold leading-none tracking-[-0.02em] text-[var(--ink-1)] tabular-nums">
                {metrics.sovRate}%
              </div>
            </div>
            <div className="mt-3 text-xs text-[var(--ink-3)]">
              对比 {brand.competitors.length} 个追踪竞品
            </div>
          </div>

          {/* Stat 5: Sentiment */}
          <div className="fg-card fg-card-interactive flex flex-col justify-between p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--panel-2)] text-[var(--ink-2)]">
                <MessageSquareHeart className="h-4 w-4" strokeWidth={1.6} />
              </span>
              <span
                className="rounded-md px-2 py-0.5 text-xs font-medium tabular-nums"
                style={{
                  backgroundColor: highRiskCount > 0 ? "var(--down-soft)" : "var(--up-soft)",
                  color: highRiskCount > 0 ? "var(--down)" : "var(--up)",
                }}
              >
                {highRiskCount > 0 ? `${highRiskCount} 高风险` : "口碑平稳"}
              </span>
            </div>
            <div className="mt-4">
              <div className="text-[13.5px] text-[var(--ink-3)]">正面口碑占比</div>
              <div className="mt-1.5 font-mono text-[30px] font-semibold leading-none tracking-[-0.02em] text-[var(--ink-1)] tabular-nums">
                {metrics.posRate}%
              </div>
            </div>
            <div className="mt-3 text-xs text-[var(--ink-3)]">
              社媒累计 {brandReps.length} 条声量
            </div>
          </div>
        </div></details>)}

        {/* Main moment: radar scope (2/3) + actionable gap list (1/3) */}
        <div
          className="fg-enter grid grid-cols-1 gap-5 lg:grid-cols-12"
          style={{ ["--stagger" as string]: 1 }}
        >
          <section className="fg-card p-6 lg:col-span-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink-1)]">AI 引擎推荐雷达</h2>
                <p className="mt-1 text-[13.5px] text-[var(--ink-3)]">
                  悬停雷达点位或右侧引擎行，实时定位各模型对「{brand.name}」的推荐位次与提及率
                </p>
              </div>
              <Link
                href="/probes"
                className="flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[13.5px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)]"
              >
                <span>查看答案原文</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.6} />
              </Link>
            </div>

            {engineStats.length === 0 ? (
              <div className="py-16 text-center text-sm text-[var(--ink-3)]">
                首轮实测完成后将显示引擎对比。
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
                <div className="flex flex-col items-center">
                  <EngineScope
                    engines={engineStats.map((e) => ({
                      id: e.id,
                      name: e.name,
                      rate: e.rate,
                      avgRank: e.avgRankNum,
                      total: e.total,
                    }))}
                    activeId={hoveredEngineId}
                    onHover={setHoveredEngineId}
                  />
                  <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-[var(--ink-3)]">
                    <span>越近中心位次越靠前</span>
                    <span>点越大提及率越高</span>
                    <span className="inline-flex items-center gap-1.5">
                      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <circle
                          cx="5"
                          cy="5"
                          r="4"
                          fill="none"
                          stroke="var(--down)"
                          strokeWidth="1.25"
                        />
                      </svg>
                      未提及
                    </span>
                  </div>
                </div>

                <ol className="space-y-2.5" onMouseLeave={() => setHoveredEngineId(null)}>
                  {engineStats.map((eng, idx) => {
                    const isActive = hoveredEngineId === eng.id;
                    const isTop = idx === 0 && eng.rate > 0;
                    return (
                      <li
                        key={eng.id}
                        onMouseEnter={() => setHoveredEngineId(eng.id)}
                        className={`cursor-pointer rounded-lg px-3 py-2.5 transition-colors duration-150 ${
                          isActive ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--panel-2)]"
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                          <span className="flex min-w-0 items-baseline gap-2.5">
                            <span className="w-4 shrink-0 font-mono text-xs text-[var(--ink-3)] tabular-nums">
                              {idx + 1}
                            </span>
                            <span
                              className={`truncate ${
                                isActive || isTop
                                  ? "font-semibold text-[var(--ink-1)]"
                                  : "text-[var(--ink-2)]"
                              }`}
                            >
                              {eng.name}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-baseline gap-3 font-mono tabular-nums">
                            <span className="text-xs text-[var(--ink-3)]">
                              均位 #{eng.avgRank}
                            </span>
                            <span className="w-11 text-right font-semibold text-[var(--ink-1)]">
                              {eng.rate}%
                            </span>
                          </span>
                        </div>
                        <div className="ml-6 mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--panel-2)]">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.max(eng.rate, 2)}%`,
                              backgroundColor:
                                isActive || isTop ? "var(--accent)" : "var(--ink-3)",
                              opacity: isActive || isTop ? 1 : 0.45,
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </section>

          <section className="fg-card flex flex-col p-6 lg:col-span-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink-1)]">近期曝光缺口</h2>
                <p className="mt-1 text-[13.5px] text-[var(--ink-3)]">自然提问中未提及或排名靠后的回答</p>
              </div>
            </div>

            <div className="mt-5 flex-1 divide-y divide-[var(--border)]">
              {exposureGaps.length === 0 ? (
                <div className="py-12 text-center text-sm text-[var(--ink-3)]">
                  {brandProbes.length ? "当前暂无明显曝光缺口" : "等待首轮实测后分析曝光缺口。"}
                </div>
              ) : (
                exposureGaps.map((gap) => (
                  <div key={gap.id} className="py-3.5 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2.5">
                      <p className="line-clamp-2 text-sm leading-6 text-[var(--ink-1)]">
                        {gap.promptText}
                      </p>
                      <RankMark mentioned={gap.mentioned} rank={gap.rank} className="shrink-0" />
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-3 text-xs leading-5 text-[var(--ink-3)]">
                      <span className="min-w-0 truncate">
                        {gap.engineName}
                        {gap.competitorsMentioned.length > 0
                          ? ` · 同时提到 ${gap.competitorsMentioned.slice(0, 2).join("、")}`
                          : ""}
                      </span>
                      <button
                        onClick={() =>
                          router.push(`/content?prompt=${encodeURIComponent(gap.promptText)}`)
                        }
                        className="min-h-11 shrink-0 whitespace-nowrap text-sm font-medium text-[var(--accent)] hover:underline"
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
        <section className="fg-card overflow-hidden">
          <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-6">
            <h2 className="text-base font-semibold text-[var(--ink-1)]">最新多引擎探测记录</h2>
            <Link
              href="/probes"
              className="text-[13.5px] font-medium text-[var(--accent)] hover:underline"
            >
              全部记录 ({brandProbes.length})
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                <tr>
                  <th className="px-6 py-3 font-medium">监测问句</th>
                  <th className="px-4 py-3 font-medium">AI 引擎</th>
                  <th className="px-4 py-3 font-medium">推荐位次</th>
                  <th className="px-4 py-3 font-medium">情绪</th>
                  <th className="px-4 py-3 font-medium">回答中还出现了谁</th>
                  <th className="px-6 py-3 text-right font-medium">模式</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {brandProbes.slice(0, 6).map((p) => {
                  const sentimentLabel =
                    p.sentiment === "positive"
                      ? "正面"
                      : p.sentiment === "negative"
                        ? "负面"
                        : "中性";
                  const sentimentStyle =
                    p.sentiment === "positive"
                      ? { backgroundColor: "var(--up-soft)", color: "var(--up)" }
                      : p.sentiment === "negative"
                        ? { backgroundColor: "var(--down-soft)", color: "var(--down)" }
                        : { backgroundColor: "var(--panel-2)", color: "var(--ink-2)" };
                  return (
                    <tr
                      key={p.id}
                      className="transition-colors duration-150 hover:bg-[var(--panel-2)]/60"
                    >
                      <td className="max-w-xs truncate px-6 py-3.5 font-medium text-[var(--ink-1)]">
                        {p.promptText}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--ink-2)]">{p.engineName}</td>
                      <td className="px-4 py-3.5">
                        <RankMark mentioned={p.mentioned} rank={p.rank} />
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className="inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-medium"
                          style={sentimentStyle}
                        >
                          {sentimentLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-[var(--ink-3)]">
                        {p.competitorsMentioned.join("、") || "-"}
                      </td>
                      <td className="px-6 py-3.5 text-right font-mono text-xs text-[var(--ink-3)] tabular-nums">
                        {p.providerMode === "live" ? "Live" : "Demo"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </GeoShell>
  );
}
