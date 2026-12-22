"use client";

import { confirmedCitation } from "@/lib/geo/verification";

import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import { ADMIN_WORKSPACE_ID } from "@/data/pricing";
import { syncAccount } from "@/components/shell/CustomerStatement";
import { csvCell } from "@/lib/geo/exportText";
import React, { useEffect, useMemo, useRef, useState } from "react";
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
import { keywordReport } from "@/lib/geo/keywordReport";
import { domesticCoverage } from "@/lib/geo/domesticCoverage";
import { answerLinks } from "@/lib/geo/verification";
import { latestModelBatches, liveAnswers, summarizeProbeEvidence } from "@/lib/geo/measurements";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandProfile, MarketingReportRecord, ProbeResult } from "@/types/geo";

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

function collectEngineRankings(brandProbes: ProbeResult[]) {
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
    for (const c of answerLinks(p).keys()) {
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
}

function collectCompetitors(brand: BrandProfile | undefined, brandProbes: ProbeResult[]) {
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
}

function collectSources(brandProbes: ProbeResult[]) {
  const map = new Map<string, number>();
  for (const p of brandProbes) {
    for (const c of answerLinks(p).keys()) {
      const d = extractDomain(c);
      if (d) map.set(d, (map.get(d) || 0) + 1);
    }
  }
  return [...map.entries()]
    .map(([domain, hits]) => ({ domain, hits }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 15);
}


function localDate(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
}

function reportDocument(rep: MarketingReportRecord) {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const inline = (value: string) => escape(value).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const blocks: string[] = [];
  let inTable = false;
  for (const line of rep.markdownContent.split("\n")) {
    if (line.startsWith("|")) {
      if (/^\|[\s:|-]+\|$/.test(line)) continue;
      const tag = inTable ? "td" : "th";
      const cells = line.slice(1, -1).split("|").map((cell) => `<${tag}>${inline(cell.trim())}</${tag}>`).join("");
      if (inTable) blocks.push("<tr>" + cells + "</tr>");
      else blocks.push("<table><thead><tr>" + cells + "</tr></thead><tbody>");
      inTable = true;
      continue;
    }
    if (inTable) { blocks.push("</tbody></table>"); inTable = false; }
    if (!line.trim()) continue;
    const heading = line.match(/^(#{1,3}) (.+)/);
    if (heading) {
      const level = heading[1].length;
      blocks.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else {
      blocks.push(`<p>${inline(line.replace(/^- /, "• "))}</p>`);
    }
  }
  if (inTable) blocks.push("</tbody></table>");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(rep.title)}</title><style>
    @page{size:A4;margin:16mm}body{max-width:1080px;margin:24px auto;padding:0 clamp(10px,3vw,42px);overflow-wrap:anywhere;font:10.5pt/1.65 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#182f36}a{color:#146b64}h1{font-size:19pt;color:#124b49}h2{font-size:14pt;break-after:avoid}p{margin:.3em 0}table{width:100%;border-collapse:collapse;margin:.7em 0}th,td{padding:5px;border:1px solid #aabfc0;text-align:left;font-size:9pt;overflow-wrap:anywhere}th{background:#edf4f2}tr{break-inside:avoid}
    </style></head><body>${blocks.join("")}</body></html>`;
}

export function MarketingReportCenter() {
  const {
    brands,
    activeBrandId,
    setActiveBrandId,
    probes,
    prompts,
    articles,
    reputations,
    aiReferralEvents,
    actionItems,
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
  const personal = currentPlanId === ADMIN_WORKSPACE_ID;
  const instantQuota = currentPlan?.instantReportQuota ?? 3;
  const instantRemaining = Math.max(0, instantQuota - instantReportUsedCount);
  const monthlyIncluded = currentPlan?.monthlyReportIncluded ?? true;

  const measured = useMemo(
    () => liveAnswers(probes, brand?.id), [probes, brand?.id]
  );
  const brandProbes = useMemo(() => latestModelBatches(measured), [measured]);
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

  const [monthValue, setMonthValue] = useState(() => localDate(new Date()).slice(0, 7));
  const [generatingType, setGeneratingType] = useState<"instant" | "monthly" | null>(null);
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const openedReportHash = useRef("");

  useEffect(() => {
    const open = () => {
      const hash = window.location.hash;
      if (!hash.startsWith("#report-")) { openedReportHash.current = ""; return; }
      if (openedReportHash.current === hash) return;
      const id = hash.slice("#report-".length);
      const record = marketingReports.find((r) => r.id === id);
      if (!record) return;
      openedReportHash.current = hash;
      setActiveBrandId(record.brandId);
      setExpandedReportId(id);
      requestAnimationFrame(() => document.getElementById("report-" + id)?.scrollIntoView());
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [marketingReports, setActiveBrandId]);

  const engineRankings = useMemo(() => collectEngineRankings(brandProbes), [brandProbes]);
  const competitorLeaderboard = useMemo(() => collectCompetitors(brand, brandProbes), [brand, brandProbes]);
  const topSourceDomains = useMemo(() => collectSources(brandProbes), [brandProbes]);
  const hasPeers = competitorLeaderboard.some((item) => !item.isSelf);

  const handleExportCsv = () => {
    if (!brand) return;
    const coverage = brand.market === "domestic"
      ? domesticCoverage(brand.id, prompts.filter((p) => p.brandId === brand.id), measured) : [];
    const rows: string[] = [
      csvCell(`# ${brand.name} - FlyGEO 完整排名与竞对名单导出 (${new Date().toLocaleString("zh-CN", { hour12: false })})`),
      "",
      ...(coverage.length ? [
        "【国内七家实测覆盖】",
        ["平台", "完成题数", "要求题数", "API 题数", "官网题数", "状态"].join(","),
        ...coverage.map((p) => [csvCell(p.name), p.answeredQuestions, p.requiredQuestions, p.apiQuestions, p.webQuestions,
          p.full ? "已完成" : p.answeredQuestions ? "待补齐" : "未测"].join(",")),
        "",
      ] : []),
      "【一、各 AI 引擎完整排名表】",
      ["AI引擎", "探测样本数", "品牌提及率(%)", "平均出现位次", "最高频回答链接域名"].join(","),
      ...engineRankings.map((e) =>
        [
          csvCell(e.engineName),
          e.samples,
          e.mentionRate,
          e.avgRank !== null ? `#${e.avgRank}` : "未上榜",
          csvCell(e.topCitationDomain),
        ].join(",")
      ),
      "",
      "【二、完整竞对名单与声量格局】",
      ["排名", "品牌名称", "类型", "提及次数", "声量占比(%)", "平均出现位次"].join(","),
      ...competitorLeaderboard.map((c, idx) =>
        [
          hasPeers ? idx + 1 : "—",
          csvCell(c.name),
          c.isSelf ? "本品" : "竞品",
          c.mentions,
          hasPeers ? c.sharePct : "—",
          c.avgRank !== null ? `#${c.avgRank}` : "—",
        ].join(",")
      ),
      "",
      "【三、回答中的来源域名】",
      ["排名", "来源域名", "页面出现次数（每份回答内去重）"].join(","),
      ...topSourceDomains.map((d, idx) => [idx + 1, csvCell(d.domain), d.hits].join(",")),
    ];

    const plan = keywordReport(brand.id, prompts, brandProbes);
    rows.push("", "【关键词与场景问法】", "核心词,长尾词,场景问法,问法依据,意图,词层,取样状态,平台提及/回答");
    for (const q of plan) rows.push([q.core, q.longTail, q.text, q.basis, q.intent, q.tier, q.samples.length ? "已取样" : "待测",
      q.platforms.map((p) => p.name + " " + p.mentions + "/" + p.total).join("、")].map(csvCell).join(","));

    // UTF-8 BOM for clean Excel Chinese display
    downloadBlob(
      `\uFEFF${rows.join("\n")}`,
      `FlyGEO-完整排名与竞对名单-${brand.name}-${localDate(new Date())}.csv`,
      "text/csv;charset=utf-8"
    );
    setFeedback("已导出完整排名与竞对名单 CSV（Excel 可直接打开不乱码）");
  };

  const handleGenerateReport = async (reportType: "instant" | "monthly") => {
    if (!brand || generatingType) return;
    const inPeriod = (at: string) => reportType === "instant" || localDate(new Date(at)).slice(0, 7) === monthValue;
    const scopedProbes = reportType === "instant" ? brandProbes : measured.filter((p) => inPeriod(p.createdAt));
    if (!scopedProbes.length) {
      setFeedback("所选期间没有实测回答。请选择已有实测的月份，或先完成探测。");
      return;
    }
    if (!personal && reportType === "instant" && instantRemaining <= 0) {
      setFeedback(`当前套餐「${currentPlan?.name}」的即时营销报告赠送次数（${instantQuota} 次）已用完，请前往价格页升级或由超管在后台调整配额`);
      return;
    }

    setGeneratingType(reportType);
    setFeedback(null);
    try {
      const coverage = brand.market === "domestic" ? domesticCoverage(brand.id, prompts.filter((p) => p.brandId === brand.id), scopedProbes) : undefined;
      const engineRankings = collectEngineRankings(scopedProbes);
      const competitorLeaderboard = collectCompetitors(brand, scopedProbes);
      const topSourceDomains = collectSources(scopedProbes);
      const scopedArticles = brandArticles.filter((a) => inPeriod(a.createdAt));
      const scopedReferrals = brandReferrals.filter((e) => inPeriod(e.createdAt));
      const totalProbes = scopedProbes.length;
      const hits = scopedProbes.filter((p) => p.mentioned).length;
      const mentionRate = totalProbes > 0 ? Math.round((hits / totalProbes) * 100) : 0;

      const byEngine = new Map<string, number>();
      const byLanding = new Map<string, number>();
      for (const r of scopedReferrals) {
        byEngine.set(r.sourceEngine, (byEngine.get(r.sourceEngine) || 0) + 1);
        byLanding.set(r.landingPath, (byLanding.get(r.landingPath) || 0) + 1);
      }
      const topRefEngine = [...byEngine.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "待接入";
      const topLandingPath = [...byLanding.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "/";

      const periodLabel =
        reportType === "monthly"
          ? `${monthValue} 月度复盘`
          : `${localDate(new Date())} 即时诊断`;

      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/marketing-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          reportType,
          periodLabel,
          coverage,
          workspaceOrigin: window.location.origin,
          keywords: keywordReport(brand.id, prompts, scopedProbes),
          evidence: summarizeProbeEvidence(brand, scopedProbes),
          plannedActions: actionItems.filter((a) => a.brandId === brand.id && (a.status === "todo" || a.status === "writing"))
            .map((a) => ({ question: a.promptText, reason: a.reason, status: a.status === "todo" ? "待办" : "撰写中" })),
          openActions: actionItems.filter((a) => a.brandId === brand.id && (a.status === "todo" || a.status === "writing")).map((a) => a.promptText),
          totalProbes,
          mentionRate,
          engineRankings,
          competitorLeaderboard,
          topSourceDomains,
          articleSummary: {
            total: scopedArticles.length,
            published: scopedArticles.filter((a) => Boolean(a.publishedUrl)).length,
            indexed: scopedArticles.filter(a => confirmedCitation(a) && inPeriod(a.verification!.verifiedAt)).length,
            items: scopedArticles.map((a) => ({
              title: a.title,
              platform: a.platform,
              status: a.status === "indexed" && !confirmedCitation(a) ? "待核" : a.status,
              publishedUrl: a.publishedUrl,
            })),
          },
          referralSummary: {
            totalVisits: scopedReferrals.length,
            topEngine: topRefEngine,
            topLandingPath,
          },
          negativeReputationCount: brandReputations.filter((r) => r.sentiment === "negative" && inPeriod(r.publishedAt)).length,
        }),
      });
      if (!res.ok || !data.ok) {
        if (res.status === 403 && document.documentElement.dataset.customer) await syncAccount().catch(() => undefined);
        throw new Error(data.error || "报告生成失败");
      }

      const created = addMarketingReport({
        brandId: brand.id,
        reportType,
        periodLabel,
        title: `${brand.name} · ${coverage ? "国内 " + coverage.filter((r) => r.full).length + "/7 · " : ""}${reportType === "monthly" ? "月度营销报告" : "即时营销报告"}（${periodLabel}）`,
        executiveSummary: data.executiveSummary,
        markdownContent: data.markdownContent,
        engineRankings,
        competitorLeaderboard,
        topSourceDomains,
        providerMode: data.providerMode === "live" ? "live" : "demo",
        modelUsed: data.modelUsed,
      });

      if (typeof data.instantReportUsedCount === "number") {
        useGeoStore.setState({ instantReportUsedCount: data.instantReportUsedCount });
      } else if (!personal && reportType === "instant") {
        incrementInstantReportUsed();
      }
      setExpandedReportId(created.id);
      setFeedback(
        reportType === "monthly"
          ? `已生成「${periodLabel}」月度营销报告（含完整排名与竞对名单），可直接导出 Markdown / Word / PDF`
          : personal ? "已生成即时营销报告"
          : `已生成即时营销报告（剩余免费赠送额度 ${Math.max(0, instantQuota - useGeoStore.getState().instantReportUsedCount)}/${instantQuota} 次）`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "生成营销报告失败");
    } finally {
      setGeneratingType(null);
    }
  };

  const handleExportWord = (rep: MarketingReportRecord) => {
    downloadBlob(reportDocument(rep), `${rep.title}.doc`, "application/msword;charset=utf-8");
  };

  const handlePrint = () => {
    const rep = brandReports.find((r) => r.id === expandedReportId) || brandReports[0];
    if (!rep) return;
    const frame = document.createElement("iframe");
    frame.setAttribute("title", "打印 GEO 报告");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    frame.onload = () => {
      const printWindow = frame.contentWindow;
      if (!printWindow) { frame.remove(); return; }
      printWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
      printWindow.focus();
      printWindow.print();
    };
    frame.srcdoc = reportDocument(rep);
    document.body.appendChild(frame);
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
            即时报告按模型和问句选取最近一批实测，月报按所选月份汇总。分别统计自然发现、点名提及、来源链接及服务商检索回执。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-1 font-mono text-[var(--ink-2)] tabular-nums">
            {personal ? "即时报告不限次数" : <>即时报告赠额：<strong className="text-[var(--accent)]">{instantRemaining}</strong> / {instantQuota} 次</>}
          </span>
          <span className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-1 text-[var(--ink-2)]">
            月度营销报告：{monthlyIncluded ? <strong className="text-[var(--up)]">已包含</strong> : "需升级套餐"}
          </span>
          {!personal && <Link href="/pricing" className="text-xs font-medium text-[var(--accent)] hover:underline">
            升级配额
          </Link>}
        </div>
      </div>

      {/* Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="月报月份" type="month"
            value={monthValue}
            onChange={(e) => setMonthValue(e.target.value)}
            className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-xs text-[var(--ink-1)] outline-none"
          />
          <button
            type="button"
            disabled={generatingType !== null || !monthlyIncluded}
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
            <span>生成即时营销报告{!personal && `（余 ${instantRemaining} 次）`}</span>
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
            disabled={brandReports.length === 0}
            onClick={handlePrint}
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

      {!brandProbes.length?<div className="rounded-xl border border-dashed border-[var(--border)] px-5 py-6 text-sm">
        <strong>实测提及率与竞品声量 · 待测</strong>
        <p className="my-2">演示回答不进入正式报告。请先取得至少一份真实回答。</p>
        <Link href="/probes" className="text-[var(--accent)]">前往探测与题库 →</Link>
      </div>:
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-[var(--border)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--panel-2)]/60 px-4 py-2.5 text-xs">
            <span className="font-semibold text-[var(--ink-1)]">
              各 AI 引擎完整排名表（{engineRankings.length} 引擎）
            </span>
            <span className="text-[11px] text-[var(--ink-3)]">每个模型、问句的最近一批</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] text-[11px] text-[var(--ink-3)]">
                <tr>
                  <th className="px-3 py-2 font-medium">引擎</th>
                  <th className="px-2 py-2 text-right font-medium">样本</th>
                  <th className="px-2 py-2 text-right font-medium">提及率</th>
                  <th className="px-2 py-2 text-right font-medium">均排</th>
                  <th className="px-3 py-2 font-medium">回答链接域名</th>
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
                      {hasPeers ? `#${idx + 1}` : "—"}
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
                      {hasPeers ? `${c.sharePct}%` : "名单待确认"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>}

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
                <div key={rep.id} id={"report-" + rep.id} className="p-4 text-xs">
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
                      <a className="fg-btn-secondary inline-flex h-7 items-center px-2.5 text-[11px]" href={"#report-" + rep.id} onClick={() => setExpandedReportId(rep.id)}>工作台链接</a>
                      <button type="button" className="fg-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => downloadBlob(reportDocument(rep), rep.title + ".html", "text/html;charset=utf-8")}>下载网页版</button>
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
                    <iframe title={rep.title} className="mt-3 h-[420px] w-full rounded-xl border border-[var(--border)] bg-white" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={reportDocument(rep)} />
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
