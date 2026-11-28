"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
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

  // Protocol Comparability Guard (compares the two latest probe rounds by protocolHash)
  const roundComparison = useMemo(() => {
    const byRound = new Map<string, ProbeResult[]>();
    for (const p of brandProbes) {
      if (!p.roundId) continue;
      byRound.set(p.roundId, [...(byRound.get(p.roundId) || []), p]);
    }
    const rounds = [...byRound.entries()]
      .map(([roundId, list]) => {
        const latestAt = list.reduce(
          (acc, x) => (x.createdAt > acc ? x.createdAt : acc),
          list[0].createdAt
        );
        const mentioned = list.filter((x) => x.mentioned).length;
        return {
          roundId,
          protocolHash: list[0].protocolHash || "",
          latestAt,
          samples: list.length,
          mentionRate: Math.round((mentioned / list.length) * 100),
        };
      })
      .sort((a, b) => b.latestAt.localeCompare(a.latestAt));

    if (rounds.length < 2) {
      return {
        ready: false as const,
        roundCount: rounds.length,
        latest: rounds[0] || null,
      };
    }
    const [after, before] = rounds;
    const comparable =
      Boolean(after.protocolHash) &&
      after.protocolHash === before.protocolHash &&
      after.samples === before.samples;
    return {
      ready: true as const,
      comparable,
      before,
      after,
      delta: after.mentionRate - before.mentionRate,
    };
  }, [brandProbes]);

  const incorrectAnswerFlags = useMemo(
    () => brandProbes.filter((p) => p.humanReview?.verdict === "incorrect_info"),
    [brandProbes]
  );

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
          <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
            稿件效果验证与月度复盘 SOP
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-3)]">
            为每一篇已发布回填链接的 GEO 稿件执行定向复测，对比发稿前后排名与引用源，形成完整商业闭环
          </p>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">累计 GEO 稿件</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--ink-1)] tabular-nums">
              {stats.totalArticles}
            </div>
          </div>
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">已发布并回填链接</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--accent)] tabular-nums">
              {stats.publishedCount}
            </div>
          </div>
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">已完成效果复测</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--ink-1)] tabular-nums">
              {stats.verifiedCount}
            </div>
          </div>
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">验证被引用 / 排名提升</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--up)] tabular-nums">
              {stats.winCount}
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-[var(--down)]/25 bg-[var(--down-soft)] px-4 py-2.5 text-xs text-[var(--down)]">
            {errorMsg}
          </div>
        )}

        {/* Protocol Comparability Guard + Human-Verified Error Queue */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <section className="fg-card p-5 text-xs lg:col-span-7">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium text-[var(--ink-1)]">
                <ShieldCheck className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.5} />
                <span>评测条件可比性校验（防止假阳性复盘）</span>
              </div>
              {roundComparison.ready && (
                <span
                  className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                    roundComparison.comparable
                      ? "bg-[var(--up-soft)] text-[var(--up)]"
                      : "bg-[var(--warn-soft)] text-[var(--warn)]"
                  }`}
                >
                  {roundComparison.comparable ? "两轮条件一致 · 可对比" : "评测条件已变化 · 谨慎对比"}
                </span>
              )}
            </div>
            {!roundComparison.ready ? (
              <p className="mt-2 text-[var(--ink-3)]">
                当前记录了 {roundComparison.roundCount} 轮带条件指纹的探测。在「探测与监测题库」以相同问句、引擎与抽样次数完成第 2 轮探测后，系统将自动校核可比性并给出严格的变化结论。
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-[var(--ink-2)] tabular-nums">
                  <span>
                    基准轮：{roundComparison.before.mentionRate}%（{roundComparison.before.samples} 样本 · 指纹{" "}
                    {roundComparison.before.protocolHash.slice(0, 8)}）
                  </span>
                  <span>→</span>
                  <span>
                    最新轮：{roundComparison.after.mentionRate}%（{roundComparison.after.samples} 样本 · 指纹{" "}
                    {roundComparison.after.protocolHash.slice(0, 8)}）
                  </span>
                  <span
                    className={`font-semibold ${
                      roundComparison.delta > 0
                        ? "text-[var(--up)]"
                        : roundComparison.delta < 0
                          ? "text-[var(--down)]"
                          : "text-[var(--ink-1)]"
                    }`}
                  >
                    {roundComparison.delta >= 0 ? `+${roundComparison.delta}%` : `${roundComparison.delta}%`}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--ink-3)]">
                  {roundComparison.comparable
                    ? "两轮问句、品牌口径、启用模型与联网条件完全一致（仍需注意模型服务端更新与随机波动，单轮变动不构成因果证明）。"
                    : "两轮的监测问句、启用模型或抽样次数发生了变化，请勿据此直接断言优化成效，建议使用相同配置复测。"}
                </p>
              </div>
            )}
          </section>

          <section className="fg-card p-5 text-xs lg:col-span-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium text-[var(--ink-1)]">
                <AlertTriangle className="h-4 w-4 text-[var(--down)]" strokeWidth={1.5} />
                <span>人工核验发现的 AI 信息错误（{incorrectAnswerFlags.length}）</span>
              </div>
              <Link href="/probes" className="text-[11px] text-[var(--accent)] hover:underline">
                去核验原话 →
              </Link>
            </div>
            {incorrectAnswerFlags.length === 0 ? (
              <p className="mt-2 text-[var(--ink-3)]">
                暂无标记为「推荐信息有误」的回答。点开任意探测结果抽屉即可做 5 态人工核验，优先纠偏 AI 幻觉。
              </p>
            ) : (
              <div className="mt-2.5 space-y-2">
                {incorrectAnswerFlags.slice(0, 3).map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-[var(--down)]/25 bg-[var(--down-soft)] px-3 py-2 text-[11px]"
                  >
                    <div className="font-medium text-[var(--down)]">
                      {item.engineName} · {item.promptText}
                    </div>
                    <div className="mt-0.5 text-[var(--down)]">
                      核验备注：{item.humanReview?.note || "已标为信息有误，请补充事实卡并定向发稿纠偏"}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Per-Article Citation Verification Table */}
        <section className="fg-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                稿件发布效果验证台（一键定向复测目标问句）
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                系统将向当前启用的 AI 引擎重新提问该稿件对应的问句，核验位次变化与信源域名引用情况
              </p>
            </div>
            <Link href="/content" className="text-xs text-[var(--accent)] hover:underline">
              前往稿件工坊回填链接 →
            </Link>
          </div>

          <div className="mt-4 space-y-3">
            {brandArticles.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--ink-3)]">
                暂无 GEO 稿件，请先在「稿件工坊」生成并发布
              </div>
            ) : (
              brandArticles.map((art) => {
                const v = art.verification;
                return (
                  <div
                    key={art.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent)]">
                            {art.platform}
                          </span>
                          <span className="font-medium text-[var(--ink-1)]">{art.title}</span>
                        </div>
                        <div className="mt-1 text-[var(--ink-3)]">目标问句：{art.targetPrompt}</div>
                        {art.publishedUrl ? (
                          <div className="mt-1 flex items-center gap-1 font-mono text-[11px] text-[var(--accent)]">
                            <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                            <span className="truncate">{art.publishedUrl}</span>
                          </div>
                        ) : (
                          <div className="mt-1 text-[11px] text-[var(--warn)]">
                            尚未回填发布链接（仍可先预复测目标问句）
                          </div>
                        )}
                      </div>

                      <button
                        onClick={() => handleVerifyArticle(art)}
                        disabled={verifyingId === art.id}
                        className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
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
                            ? "border-[var(--up)]/25 bg-[var(--up-soft)] text-[var(--up)]"
                            : "border-[var(--border)] bg-white text-[var(--ink-2)]"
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
        <section className="fg-card p-5">
          <div>
            <h2 className="text-sm font-medium text-[var(--ink-1)]">
              标准 GEO 9 步操作闭环与月度四步循环
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">
              完整复刻企业级 GEO 运营工作流，点击任意章节直达对应工作台
            </p>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {NINE_STEP_SOP.map((step) => (
              <Link
                key={step.num}
                href={step.href}
                className="group rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 transition-colors duration-150 hover:border-[var(--accent)]/40 hover:bg-white"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[var(--accent)]">
                    {step.num}
                  </span>
                  <span className="text-xs font-medium text-[var(--ink-1)] group-hover:text-[var(--accent)]">
                    {step.title}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-3)]">{step.desc}</p>
              </Link>
            ))}
          </div>
        </section>

        {/* Instant & Monthly Marketing Report Generator + Export */}
        <section className="fg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                即时 / 月度营销报告导出（Markdown · PDF 打印）
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                一键汇总品牌 AI 可见度、各引擎提及率、已验证收录稿件与核心行动清单，可直接发给管理层或客户
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const total = brandProbes.length;
                  const hits = brandProbes.filter((p) => p.mentioned).length;
                  const rate = total > 0 ? Math.round((hits / total) * 100) : 0;
                  const md = [
                    `# ${brand.name} · FlyGEO 营销效果报告`,
                    `生成时间：${new Date().toLocaleString("zh-CN")}`,
                    `目标市场：${brand.market === "global" ? "海外市场" : "国内市场"} · ${brand.region}`,
                    "",
                    "## 一、核心曝光指标",
                    `- 累计多引擎探测次数：${total} 次`,
                    `- 品牌综合提及率：${rate}%`,
                    `- 已生成 GEO 优化稿件：${brandArticles.length} 篇`,
                    `- 已验证被 AI 引用/提排：${brandArticles.filter((a) => a.status === "indexed").length} 篇`,
                    "",
                    "## 二、核心监测稿件明细",
                    ...brandArticles.map(
                      (a, idx) =>
                        `${idx + 1}. [${a.platform}] ${a.title}（状态：${a.status}${a.publishedUrl ? ` · ${a.publishedUrl}` : ""}）`
                    ),
                  ].join("\n");
                  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `FlyGEO-Report-${brand.name}-${new Date().toISOString().slice(0, 10)}.md`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="fg-btn-primary h-8 px-3.5 text-xs font-medium"
              >
                导出 Markdown 报告
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="fg-btn-secondary h-8 px-3.5 text-xs font-medium"
              >
                打印 / 另存 PDF
              </button>
            </div>
          </div>
        </section>

        {/* AI Referral Visitor Attribution Snippet */}
        <section className="fg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                AI 引流访客归因脚本（1 行代码监测官网 AI 流量）
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                自动识别来自 ChatGPT、Perplexity、豆包、Kimi、DeepSeek、腾讯元宝、通义千问的官网引流访客，可与现有统计工具并行
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const snippet = `<script>(function(){var r=document.referrer||"";var m=r.match(/(chatgpt\\.com|perplexity\\.ai|doubao\\.com|kimi\\.moonshot\\.cn|deepseek\\.com|yuanbao\\.tencent\\.com|tongyi\\.aliyun\\.com|claude\\.ai|gemini\\.google\\.com)/i);if(m){window.__flygeo_ai_source=m[1];console.info("[FlyGEO AI Referral]",m[1],location.href);}})();</script>`;
                navigator.clipboard?.writeText(snippet).catch(() => undefined);
              }}
              className="fg-btn-secondary h-8 px-3 text-xs font-medium"
            >
              复制归因代码
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-[var(--ink-1)] p-3.5 font-mono text-[11px] leading-5 text-[var(--panel-2)]">
{`<script>(function(){var r=document.referrer||"";var m=r.match(/(chatgpt\\.com|perplexity\\.ai|doubao\\.com|kimi\\.moonshot\\.cn|deepseek\\.com|yuanbao\\.tencent\\.com|tongyi\\.aliyun\\.com|claude\\.ai|gemini\\.google\\.com)/i);if(m){window.__flygeo_ai_source=m[1];console.info("[FlyGEO AI Referral]",m[1],location.href);}})();</script>`}
          </pre>
        </section>
      </div>
    </GeoShell>
  );
}
