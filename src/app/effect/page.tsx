"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import type { GeoArticle, ProbeResult } from "@/types/geo";

const NINE_STEP_SOP = [
  { num: "01", title: "用对话建立品牌档案", href: "/new-brand", desc: "确认市场、身份、品类词与生意简介" },
  { num: "02", title: "补齐品牌事实卡与竞品", href: "/library", desc: "锁定定义句、关键数字、适合/不适合、禁用表达" },
  { num: "03", title: "起草分层题库并首轮探测", href: "/probes", desc: "覆盖头部/中部/长尾/品牌词并并发实测" },
  { num: "04", title: "解读答案席位与竞品格局", href: "/competitors", desc: "判断本品所处位置与同屏对手" },
  { num: "05", title: "追溯 AI 引用的高权信源", href: "/sources", desc: "定位 AI 偏好的平台与域名阵地" },
  { num: "06", title: "确定本月 3–5 项行动顺序", href: "/actions", desc: "按弱势引擎匹配渠道加入本月排期" },
  { num: "07", title: "基于事实卡撰稿、核对与发布", href: "/content", desc: "核对台校验禁用词，发布后回填文章 URL" },
  { num: "08", title: "定向复测验证稿件是否被引用", href: "/effect", desc: "对比发稿前后排名，取得明确引用结论" },
  { num: "09", title: "官网/抖音体检与月度四步循环", href: "/audit", desc: "每月执行：探测 → 补稿 → 体检 → 复盘" },
];

export default function EffectPage() {
  const {
    brands,
    activeBrandId,
    probes,
    articles,
    engines,
    addProbeResults,
    recordArticleVerification,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = probes.filter((p) => p.brandId === brand?.id);
  const brandArticles = articles.filter((a) => a.brandId === brand?.id);

  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stats = useMemo(() => {
    const published = brandArticles.filter((a) => Boolean(a.publishedUrl));
    const verified = brandArticles.filter((a) => a.status === "indexed" || a.verification);
    const citedOrUp = brandArticles.filter(
      (a) => a.verification?.verdict === "cited" || a.verification?.verdict === "rank_up"
    );
    return {
      totalArticles: brandArticles.length,
      publishedCount: published.length,
      verifiedCount: verified.length,
      winCount: citedOrUp.length,
    };
  }, [brandArticles]);

  const handleVerifyArticle = async (art: GeoArticle) => {
    if (!brand || verifyingId) return;
    setVerifyingId(art.id);
    setErrorMsg(null);
    try {
      const targetEngines = engines.filter((e) => e.enabledForProbe).slice(0, 3);
      if (targetEngines.length === 0) {
        throw new Error("请先在「文字大模型配置」中至少启用 1 个探测引擎");
      }

      // Baseline rank before re-probe
      const priorMatches = brandProbes.filter((p) => p.promptText === art.targetPrompt);
      const priorRanked = priorMatches
        .map((p) => p.rank)
        .filter((r): r is number => r !== null);
      const beforeRank = priorRanked.length > 0 ? Math.min(...priorRanked) : null;

      const res = await fetch("/api/geo/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          prompts: [
            {
              id: `verify-${art.id}`,
              brandId: brand.id,
              text: art.targetPrompt,
              intent: "品类推荐",
              enabled: true,
              createdAt: new Date().toISOString(),
            },
          ],
          engines: targetEngines,
        }),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.results)) {
        throw new Error(data.error || "定向复测请求失败");
      }

      const newResults = data.results as ProbeResult[];
      addProbeResults(newResults);

      const urlDomain = (() => {
        try {
          return art.publishedUrl ? new URL(art.publishedUrl).hostname.replace(/^www\./, "") : "";
        } catch {
          return "";
        }
      })();

      const urlCited = Boolean(
        urlDomain &&
          newResults.some((r) =>
            r.citations.some((c) => c.toLowerCase().includes(urlDomain.toLowerCase()))
          )
      );
      const afterRanks = newResults
        .map((r) => r.rank)
        .filter((r): r is number => r !== null);
      const afterRank = afterRanks.length > 0 ? Math.min(...afterRanks) : null;

      const improved =
        afterRank !== null && (beforeRank === null || afterRank < beforeRank);
      const verdict = urlCited ? "cited" : improved ? "rank_up" : "not_yet";
      const engineSummary = newResults.map((r) => r.engineName).join(" / ");

      recordArticleVerification(art.id, {
        verifiedAt: new Date().toISOString(),
        engineName: engineSummary,
        beforeRank,
        afterRank,
        urlCited,
        verdict,
        note:
          verdict === "cited"
            ? `复测命中信源域名（${urlDomain}），最优位次 #${afterRank ?? "—"}。`
            : verdict === "rank_up"
              ? `品牌推荐位次提升（${beforeRank ? `#${beforeRank}` : "未提及"} → #${afterRank}）。`
              : `本次复测暂未检测到显著跃升（当前最优 ${afterRank ? `#${afterRank}` : "未提及"}），建议补充 1–2 篇高权信源或等待搜索引擎索引刷新。`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "复测验证失败");
    } finally {
      setVerifyingId(null);
    }
  };

  if (!brand) return null;

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[26px] font-medium leading-[1.2] tracking-[-0.015em] text-[#0f172a]">
            稿件效果验证与月度复盘 SOP
          </h1>
          <p className="mt-1 text-sm text-[#6b7487]">
            为每一篇已发布回填链接的 GEO 稿件执行定向复测，对比发稿前后排名与引用源，形成完整商业闭环
          </p>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-xl border border-black/[0.08] bg-white p-4">
            <div className="text-xs text-[#6b7487]">累计 GEO 稿件</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[#0f172a] tabular-nums">
              {stats.totalArticles}
            </div>
          </div>
          <div className="rounded-xl border border-black/[0.08] bg-white p-4">
            <div className="text-xs text-[#6b7487]">已发布并回填链接</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[#1d4ed8] tabular-nums">
              {stats.publishedCount}
            </div>
          </div>
          <div className="rounded-xl border border-black/[0.08] bg-white p-4">
            <div className="text-xs text-[#6b7487]">已完成效果复测</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[#0f172a] tabular-nums">
              {stats.verifiedCount}
            </div>
          </div>
          <div className="rounded-xl border border-black/[0.08] bg-white p-4">
            <div className="text-xs text-[#6b7487]">验证被引用 / 排名提升</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[#16a34a] tabular-nums">
              {stats.winCount}
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-2.5 text-xs text-[#dc2626]">
            {errorMsg}
          </div>
        )}

        {/* Per-Article Citation Verification Table */}
        <section className="rounded-xl border border-black/[0.08] bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-[#0f172a]">
                稿件发布效果验证台（一键定向复测目标问句）
              </h2>
              <p className="mt-0.5 text-xs text-[#6b7487]">
                系统将向当前启用的 AI 引擎重新提问该稿件对应的问句，核验位次变化与信源域名引用情况
              </p>
            </div>
            <Link href="/content" className="text-xs text-[#1d4ed8] hover:underline">
              前往稿件工坊回填链接 →
            </Link>
          </div>

          <div className="mt-4 space-y-3">
            {brandArticles.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#6b7487]">
                暂无 GEO 稿件，请先在「稿件工坊」生成并发布
              </div>
            ) : (
              brandArticles.map((art) => {
                const v = art.verification;
                return (
                  <div
                    key={art.id}
                    className="rounded-xl border border-black/[0.08] bg-[#fafbfc] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-[#eef2ff] px-2 py-0.5 text-[11px] text-[#1d4ed8]">
                            {art.platform}
                          </span>
                          <span className="font-medium text-[#0f172a]">{art.title}</span>
                        </div>
                        <div className="mt-1 text-[#6b7487]">目标问句：{art.targetPrompt}</div>
                        {art.publishedUrl ? (
                          <div className="mt-1 flex items-center gap-1 font-mono text-[11px] text-[#1d4ed8]">
                            <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                            <span className="truncate">{art.publishedUrl}</span>
                          </div>
                        ) : (
                          <div className="mt-1 text-[11px] text-[#b45309]">
                            尚未回填发布链接（仍可先预复测目标问句）
                          </div>
                        )}
                      </div>

                      <button
                        onClick={() => handleVerifyArticle(art)}
                        disabled={verifyingId === art.id}
                        className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#0f172a] px-3.5 text-xs font-medium text-white hover:bg-[#1e293b] disabled:opacity-40"
                      >
                        {verifyingId === art.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                        )}
                        <span>{verifyingId === art.id ? "定向复测中" : "一键复测验证"}</span>
                      </button>
                    </div>

                    {v && (
                      <div
                        className={`mt-3 rounded-lg border px-3.5 py-2.5 ${
                          v.verdict === "cited" || v.verdict === "rank_up"
                            ? "border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d]"
                            : "border-black/[0.08] bg-white text-[#4b5565]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                          <span className="flex items-center gap-1.5">
                            <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            结论：
                            {v.verdict === "cited"
                              ? "已被 AI 引擎引用信源"
                              : v.verdict === "rank_up"
                                ? "AI 推荐位次明显提升"
                                : "暂未收录 / 建议持续观察"}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums">
                            位次：{v.beforeRank ? `#${v.beforeRank}` : "未提及"} →{" "}
                            {v.afterRank ? `#${v.afterRank}` : "未提及"} · {v.engineName}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] opacity-90">{v.note}</p>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* 9-Chapter Canonical GEO Workflow Map */}
        <section className="rounded-xl border border-black/[0.08] bg-white p-5">
          <div>
            <h2 className="text-sm font-medium text-[#0f172a]">
              标准 GEO 9 步操作闭环与月度四步循环
            </h2>
            <p className="mt-0.5 text-xs text-[#6b7487]">
              完整复刻企业级 GEO 运营工作流，点击任意章节直达对应工作台
            </p>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {NINE_STEP_SOP.map((step) => (
              <Link
                key={step.num}
                href={step.href}
                className="group rounded-xl border border-black/[0.08] bg-[#fafbfc] p-4 transition-colors duration-150 hover:border-[#1d4ed8]/40 hover:bg-white"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#1d4ed8]">
                    {step.num}
                  </span>
                  <span className="text-xs font-medium text-[#0f172a] group-hover:text-[#1d4ed8]">
                    {step.title}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#6b7487]">{step.desc}</p>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </GeoShell>
  );
}
