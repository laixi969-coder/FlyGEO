"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import type { MarketingReportRecord } from "@/types/geo";

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeCsv(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function MarketingReportCenter() {
  const {
    brands,
    activeBrandId,
    probes,
    articles,
    reputations,
    aiReferralEvents,
    engines,
    primaryEngineId,
    pricingPlans,
    currentPlanId,
    marketingReports,
    instantReportUsedCount,
    addMarketingReport,
    deleteMarketingReport,
    incrementInstantReportUsed,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const currentPlan = pricingPlans.find((p) => p.id === currentPlanId) || pricingPlans[0];
  const instantQuota = currentPlan?.instantReportQuota ?? 3;
  const instantRemaining = Math.max(0, instantQuota - instantReportUsedCount);
  const monthlyIncluded = currentPlan?.monthlyReportIncluded ?? true;

  const brandProbes = useMemo(
    () => probes.filter((p) => p.brandId === brand?.id),
    [probes, brand?.id]
  );
  const brandArticles = useMemo(
    () => articles.filter((a) => a.brandId === brand?.id),
    [articles, brand?.id]
  );
  const brandReputations = useMemo(
    () => reputations.filter((r) => r.brandId === brand?.id),
    [reputations, brand?.id]
  );
  const brandReferrals = useMemo(
    () => aiReferralEvents.filter((e) => e.brandId === brand?.id),
    [aiReferralEvents, brand?.id]
  );
  const brandReports = useMemo(
    () => marketingReports.filter((r) => r.brandId === brand?.id),
    [marketingReports, brand?.id]
  );

  const [monthValue, setMonthValue] = useState(() => new Date().toISOString().slice(0, 7));
  const [generatingType, setGeneratingType] = useState<"instant" | "monthly" | null>(null);
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // 1. Full Engine Ranking Table
  const engineRankings = useMemo(() => {
    const map = new Map<
      string,
      { engineName: string; samples: number; hits: number; ranks: number[]; domains: Map<string, number> }
    >();
    for (const p of brandProbes) {
      const entry = map.get(p.engineName) || {
        engineName: p.engineName,
        samples: 0,
        hits: 0,
        ranks: [],
        domains: new Map<string, number>(),
      };
      entry.samples += 1;
      if (p.mentioned) entry.hits += 1;
      if (p.rank !== null) entry.ranks.push(p.rank);
      for (const c of p.citations) {
        const d = extractDomain(c);
        if (d) entry.domains.set(d, (entry.domains.get(d) || 0) + 1);
      }
      map.set(p.engineName, entry);
    }
    return [...map.values()]
      .map((e) => {
        const topDom = [...e.domains.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "—";
        const avgRank =
          e.ranks.length > 0
            ? Number((e.ranks.reduce((a, b) => a + b, 0) / e.ranks.length).toFixed(1))
            : null;
        return {
          engineName: e.engineName,
          samples: e.samples,
          mentionRate: e.samples > 0 ? Math.round((e.hits / e.samples) * 100) : 0,
          avgRank,
          topCitationDomain: topDom,
        };
      })
      .sort((a, b) => b.mentionRate - a.mentionRate);
  }, [brandProbes]);

  // 2. Full Competitor Leaderboard (Self + All Competitors)
  const competitorLeaderboard = useMemo(() => {
    if (!brand) return [];
    const selfMentions = brandProbes.filter((p) => p.mentioned).length;
    const selfRanks = brandProbes
      .map((p) => p.rank)
      .filter((r): r is number => r !== null);
    const selfAvgRank =
      selfRanks.length > 0
        ? Number((selfRanks.reduce((a, b) => a + b, 0) / selfRanks.length).toFixed(1))
        : null;

    const compCounts = new Map<string, number>();
    for (const c of brand.competitors) {
      compCounts.set(c, 0);
    }
    for (const p of brandProbes) {
      for (const c of p.competitorsMentioned) {
        compCounts.set(c, (compCounts.get(c) || 0) + 1);
      }
    }

    const totalMentions =
      selfMentions + [...compCounts.values()].reduce((acc, v) => acc + v, 0);

    const rows = [
      {
        name: brand.name,
        isSelf: true,
        mentions: selfMentions,
        sharePct: totalMentions > 0 ? Math.round((selfMentions / totalMentions) * 100) : 0,
        avgRank: selfAvgRank,
      },
      ...[...compCounts.entries()].map(([name, mentions]) => ({
        name,
        isSelf: false,
        mentions,
        sharePct: totalMentions > 0 ? Math.round((mentions / totalMentions) * 100) : 0,
        avgRank: null as number | null,
      })),
    ];

    return rows.sort((a, b) => b.mentions - a.mentions);
  }, [brand, brandProbes]);

  // 3. Top Cited Source Domains
  const topSourceDomains = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of brandProbes) {
      for (const c of p.citations) {
        const d = extractDomain(c);
        if (d) map.set(d, (map.get(d) || 0) + 1);
      }
    }
    return [...map.entries()]
      .map(([domain, hits]) => ({ domain, hits }))
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 15);
  }, [brandProbes]);

  const handleExportCsv = () => {
    if (!brand) return;
    const rows: string[] = [
      `# ${brand.name} - FlyGEO 完整排名与竞对名单导出 (${new Date().toLocaleString("zh-CN", { hour12: false })})`,
      "",
      "【一、各 AI 引擎完整排名表】",
      ["AI引擎", "探测样本数", "品牌提及率(%)", "平均推荐位次", "最高频引用信源域名"].join(","),
      ...engineRankings.map((e) =>
        [
          escapeCsv(e.engineName),
          e.samples,
          e.mentionRate,
          e.avgRank !== null ? `#${e.avgRank}` : "未上榜",
          escapeCsv(e.topCitationDomain),
        ].join(",")
      ),
      "",
      "【二、完整竞对名单与声量格局】",
      ["排名", "品牌名称", "类型", "提及次数", "声量占比(%)", "平均推荐位次"].join(","),
      ...competitorLeaderboard.map((c, idx) =>
        [
          idx + 1,
          escapeCsv(c.name),
          c.isSelf ? "本品" : "竞品",
          c.mentions,
          c.sharePct,
          c.avgRank !== null ? `#${c.avgRank}` : "—",
        ].join(",")
      ),
      "",
      "【三、高频引用信源域名 Top 榜】",
      ["排名", "引用域名", "被引用次数"].join(","),
      ...topSourceDomains.map((d, idx) => [idx + 1, escapeCsv(d.domain), d.hits].join(",")),
    ];

    // UTF-8 BOM for clean Excel Chinese display
    downloadBlob(
      `\uFEFF${rows.join("\n")}`,
      `FlyGEO-完整排名与竞对名单-${brand.name}-${new Date().toISOString().slice(0, 10)}.csv`,
      "text/csv;charset=utf-8"
    );
    setFeedback("已导出完整排名与竞对名单 CSV（Excel 可直接打开不乱码）");
  };

  const handleGenerateReport = async (reportType: "instant" | "monthly") => {
    if (!brand || generatingType) return;
    if (reportType === "instant" && instantRemaining <= 0) {
      setFeedback(`当前套餐「${currentPlan?.name}」的即时营销报告赠送次数（${instantQuota} 次）已用完，请前往价格页升级或由超管在后台调整配额`);
      return;
    }

    setGeneratingType(reportType);
    setFeedback(null);
    try {
      const totalProbes = brandProbes.length;
      const hits = brandProbes.filter((p) => p.mentioned).length;
      const mentionRate = totalProbes > 0 ? Math.round((hits / totalProbes) * 100) : 0;

      const byEngine = new Map<string, number>();
      const byLanding = new Map<string, number>();
      for (const r of brandReferrals) {
        byEngine.set(r.sourceEngine, (byEngine.get(r.sourceEngine) || 0) + 1);
        byLanding.set(r.landingPath, (byLanding.get(r.landingPath) || 0) + 1);
      }
      const topRefEngine = [...byEngine.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "待接入";
      const topLandingPath = [...byLanding.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "/";

      const periodLabel =
        reportType === "monthly"
          ? `${monthValue} 月度复盘`
          : `${new Date().toISOString().slice(0, 10)} 即时诊断`;

      const primaryEngine =
        engines.find((e) => e.id === primaryEngineId && e.apiKey?.trim()) ||
        engines.find((e) => e.apiKey?.trim());

      const res = await fetch("/api/geo/marketing-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          reportType,
          periodLabel,
          totalProbes,
          mentionRate,
          engineRankings,
          competitorLeaderboard,
          topSourceDomains,
          articleSummary: {
            total: brandArticles.length,
            published: brandArticles.filter((a) => Boolean(a.publishedUrl)).length,
            indexed: brandArticles.filter(
              (a) => a.status === "indexed" || a.verification?.verdict === "cited"
            ).length,
            items: brandArticles.map((a) => ({
              title: a.title,
              platform: a.platform,
              status: a.status,
              publishedUrl: a.publishedUrl,
            })),
          },
          referralSummary: {
            totalVisits: brandReferrals.length,
            topEngine: topRefEngine,
            topLandingPath,
          },
          negativeReputationCount: brandReputations.filter((r) => r.sentiment === "negative").length,
          engine: primaryEngine,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "报告生成失败");
      }

      const created = addMarketingReport({
        brandId: brand.id,
        reportType,
        periodLabel,
        title: `${brand.name} · ${reportType === "monthly" ? "月度营销报告" : "即时营销报告"}（${periodLabel}）`,
        executiveSummary: data.executiveSummary,
        markdownContent: data.markdownContent,
        engineRankings,
        competitorLeaderboard,
        topSourceDomains,
        providerMode: data.providerMode === "live" ? "live" : "demo",
        modelUsed: data.modelUsed,
      });

      if (reportType === "instant") {
        incrementInstantReportUsed();
      }
      setExpandedReportId(created.id);
      setFeedback(
        reportType === "monthly"
          ? `已生成「${periodLabel}」月度营销报告（含完整排名与竞对名单），可直接导出 Markdown / Word / PDF`
          : `已生成即时营销报告（剩余免费赠送额度 ${Math.max(0, instantRemaining - 1)}/${instantQuota} 次）`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "生成营销报告失败");
    } finally {
      setGeneratingType(null);
    }
  };

  const handleExportWord = (rep: MarketingReportRecord) => {
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${rep.title}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.7;color:#1f2937;padding:24px;}h1,h2,h3{color:#0f172a;}table{border-collapse:collapse;width:100%;margin:12px 0;}th,td{border:1px solid #cbd5e1;padding:6px 10px;text-align:left;font-size:13px;}th{background:#f1f5f9;}pre{white-space:pre-wrap;font-family:inherit;}</style></head><body><pre>${rep.markdownContent
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")}</pre></body></html>`;
    downloadBlob(html, `${rep.title}.doc`, "application/msword;charset=utf-8");
  };

  if (!brand) return null;

  return (
    <section className="fg-card space-y-5 p-5">
      {/* Header & Quota Strip */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ink-1)]">
            完整排名与竞对名单 · 月度 / 即时营销报告中心
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-3)]">
            汇总全引擎排名表、完整竞对名单、高权引用信源、发稿复测与 AI 引流访客，支持一键导出 CSV / Markdown / Word / PDF
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-1 font-mono text-[var(--ink-2)] tabular-nums">
            即时报告赠额：<strong className="text-[var(--accent)]">{instantRemaining}</strong> / {instantQuota} 次
          </span>
          <span className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-1 text-[var(--ink-2)]">
            月度营销报告：{monthlyIncluded ? <strong className="text-[var(--up)]">已包含</strong> : "需升级套餐"}
          </span>
          <Link href="/pricing" className="text-xs font-medium text-[var(--accent)] hover:underline">
            升级配额
          </Link>
        </div>
      </div>

      {/* Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={monthValue}
            onChange={(e) => setMonthValue(e.target.value)}
            className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-xs text-[var(--ink-1)] outline-none"
          />
          <button
            type="button"
            disabled={generatingType !== null}
            onClick={() => handleGenerateReport("monthly")}
            className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-medium disabled:opacity-50"
          >
            {generatingType === "monthly" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
            <span>生成月度营销报告</span>
          </button>

          <button
            type="button"
            disabled={generatingType !== null}
            onClick={() => handleGenerateReport("instant")}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-medium disabled:opacity-50"
          >
            {generatingType === "instant" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
            )}
            <span>生成即时营销报告（余 {instantRemaining} 次）</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--up)]" />
            <span>导出完整排名与竞对 CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>打印 / 另存 PDF</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-4 py-2.5 text-xs text-[var(--accent)]">
          {feedback}
        </div>
      )}

      {/* Live Preview: Full Engine Rankings + Full Competitor Leaderboard */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-[var(--border)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--panel-2)]/60 px-4 py-2.5 text-xs">
            <span className="font-semibold text-[var(--ink-1)]">
              各 AI 引擎完整排名表（{engineRankings.length} 引擎）
            </span>
            <span className="text-[11px] text-[var(--ink-3)]">随导出报告同步打包</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] text-[11px] text-[var(--ink-3)]">
                <tr>
                  <th className="px-3 py-2 font-medium">引擎</th>
                  <th className="px-2 py-2 text-right font-medium">样本</th>
                  <th className="px-2 py-2 text-right font-medium">提及率</th>
                  <th className="px-2 py-2 text-right font-medium">均排</th>
                  <th className="px-3 py-2 font-medium">主信源</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {engineRankings.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-[var(--ink-3)]">
                      暂无探测数据，请先在「探测与监测题库」执行探测
                    </td>
                  </tr>
                ) : (
                  engineRankings.map((e) => (
                    <tr key={e.engineName}>
                      <td className="px-3 py-2 font-medium text-[var(--ink-1)]">{e.engineName}</td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--ink-2)]">
                        {e.samples}
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--accent)]">
                        {e.mentionRate}%
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--ink-2)]">
                        {e.avgRank !== null ? `#${e.avgRank}` : "—"}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-2 font-mono text-[11px] text-[var(--ink-3)]">
                        {e.topCitationDomain}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-[var(--border)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--panel-2)]/60 px-4 py-2.5 text-xs">
            <span className="font-semibold text-[var(--ink-1)]">
              完整竞对名单与声量排名（{competitorLeaderboard.length} 品牌）
            </span>
            <Link href="/competitors" className="text-[11px] text-[var(--accent)] hover:underline">
              去同一性归并 →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] text-[11px] text-[var(--ink-3)]">
                <tr>
                  <th className="px-3 py-2 font-medium">#</th>
                  <th className="px-2 py-2 font-medium">品牌 / 竞对</th>
                  <th className="px-2 py-2 text-right font-medium">提及</th>
                  <th className="px-3 py-2 text-right font-medium">声量占比</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {competitorLeaderboard.map((c, idx) => (
                  <tr
                    key={c.name}
                    className={c.isSelf ? "bg-[var(--accent-soft)]/50" : undefined}
                  >
                    <td className="px-3 py-2 font-mono tabular-nums text-[var(--ink-3)]">
                      #{idx + 1}
                    </td>
                    <td className="px-2 py-2 font-medium text-[var(--ink-1)]">
                      {c.name}
                      {c.isSelf && (
                        <span className="ml-1.5 rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] text-white">
                          本品
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--ink-2)]">
                      {c.mentions}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--ink-1)]">
                      {c.sharePct}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Generated Report History */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[var(--ink-1)]">
            已生成的营销报告归档（{brandReports.length} 份）
          </span>
        </div>

        {brandReports.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] py-6 text-center text-xs text-[var(--ink-3)]">
            尚未生成报告，点击上方「生成月度营销报告」或「生成即时营销报告」即可产出含完整排名、竞对名单与策略建议的成稿
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
            {brandReports.map((rep) => {
              const isOpen = expandedReportId === rep.id;
              return (
                <div key={rep.id} className="p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded px-2 py-0.5 text-[10.5px] font-medium ${
                            rep.reportType === "monthly"
                              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "bg-[var(--up-soft)] text-[var(--up)]"
                          }`}
                        >
                          {rep.reportType === "monthly" ? "月度报告" : "即时报告"}
                        </span>
                        <span className="font-semibold text-[var(--ink-1)]">{rep.title}</span>
                        <span className="font-mono text-[10.5px] text-[var(--ink-3)]">
                          {new Date(rep.createdAt).toLocaleString("zh-CN", { hour12: false })}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-5 text-[var(--ink-2)]">
                        {rep.executiveSummary}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExpandedReportId(isOpen ? null : rep.id)}
                        className="fg-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-[11px]"
                      >
                        {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        <span>{isOpen ? "收起全文" : "预览全文"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadBlob(
                            rep.markdownContent,
                            `${rep.title}.md`,
                            "text/markdown;charset=utf-8"
                          )
                        }
                        className="fg-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-[11px]"
                      >
                        <Download className="h-3 w-3" />
                        <span>Markdown</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportWord(rep)}
                        className="fg-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-[11px]"
                      >
                        <Download className="h-3 w-3" />
                        <span>Word (.doc)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMarketingReport(rep.id)}
                        className="p-1 text-[var(--ink-3)] hover:text-[var(--down)]"
                        aria-label="删除报告"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <pre className="mt-3 max-h-[420px] overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 font-sans text-xs leading-6 text-[var(--ink-1)]">
                      {rep.markdownContent}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
