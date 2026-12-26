"use client";

import { hasNumberReference } from "@/lib/geo/factNumbers";
import { productFetch } from "@/lib/business/client";
import { scriptSafeJson } from "@/lib/geo/exportText";
import React, { useEffect, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, Globe, Info, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";

const CHECK_STATUS = {
  pass: { label: "通过", icon: CheckCircle2, color: "text-[var(--up)]", badge: "bg-[var(--up-soft)]" },
  warn: { label: "建议优化", icon: AlertTriangle, color: "text-[var(--warn)]", badge: "bg-[var(--warn-soft)]" },
  fail: { label: "需修复", icon: XCircle, color: "text-[var(--down)]", badge: "bg-[var(--down-soft)]" },
  unknown: { label: "无法判定", icon: Info, color: "text-[var(--ink-2)]", badge: "bg-white" },
  optional: { label: "可选", icon: Info, color: "text-[var(--accent)]", badge: "bg-[var(--accent-soft)]" },
};

const DOUYIN_CHECKS = [
  {
    id: "dy-name",
    title: "账号昵称与官方简称完全一致",
    desc: "昵称中保留核心品牌名 + 品类词（如「星澜商用咖啡机」），避免过多装饰符号导致豆包实体识别分散。",
  },
  {
    id: "dy-bio",
    title: "主页简介首行写明「品牌事实卡定义句 + 服务地域」",
    desc: "先说明服务对象、主营品类和实际覆盖地区，让访客判断是否适用。",
  },
  {
    id: "dy-pin",
    title: "置顶内容能回答「适合我吗、怎样核对、下一步做什么」",
    desc: "用字幕标注拍摄条件和对比对象。没有实际体验记录时，演示如何自行核对。",
  },
  {
    id: "dy-tag",
    title: "合集命名使用真实消费者高频提问词",
    desc: "例如「办公室咖啡机怎么选」「按杯订阅避坑指南」，提高搜索问句与主页内容的语义命中率。",
  },
  {
    id: "dy-verify",
    title: "已完成蓝 V 企业认证并挂载官网/门店 POI",
    desc: "核对经营主体和门店地址，帮助到店用户区分同名商户。",
  },
];

export default function AuditPage() {
  const { brands, activeBrandId, siteAudits, saveSiteAudit } = useGeoStore();
  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];

  const [tab, setTab] = useState<"site" | "douyin">("site");
  const [urlInput, setUrlInput] = useState(brand?.website || "");
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [dyChecked, setDyChecked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setUrlInput(brand?.website || "");
    setErrorMsg(null);
  }, [brand?.id, brand?.website]);

  useEffect(() => {
    setDyChecked({});
    setCopiedKey(null);
  }, [brand?.id]);

  const report = brand ? siteAudits[brand.id] : undefined;

  const handleRunAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brand || running) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const clean = urlInput.trim();
      const res = await productFetch("/api/geo/site-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          url: clean,
          previousReport: report || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "官网 AI 体检失败");
      if (data.report) saveSiteAudit(brand.id, data.report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "官网 AI 体检请求异常");
    } finally {
      setRunning(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      setErrorMsg("当前环境限制剪贴板写入，请手动选中复制");
    }
  };

  if (!brand) return null;

  const number = brand.factCard?.keyNumbers?.find(hasNumberReference);
  const dyBioTemplate = `${brand.name}｜${brand.region}${brand.categories[0] || ""}
${brand.factCard?.definition || brand.summary}
${number ? `${number.label} ${number.value}（${number.source}，${number.asOf}）` : ""}`.trim();

  const dyDoneCount = DOUYIN_CHECKS.filter((c) => dyChecked[c.id]).length;

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              官网与抖音主页体检
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              检查公开网页的抓取规则与正文，或按清单核对抖音主页。体检结果不能预测 AI 推荐或引用。
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-[var(--border)] bg-white p-0.5">
            <button
              onClick={() => setTab("site")}
              className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ${
                tab === "site" ? "bg-[var(--accent)] text-white" : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              官网 AI 体检
            </button>
            <button
              onClick={() => setTab("douyin")}
              className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ${
                tab === "douyin" ? "bg-[var(--accent)] text-white" : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              抖音主页 AI 体检
            </button>
          </div>
        </div>

        {tab === "site" ? (
          <div className="space-y-6">
            {/* URL Form */}
            <form
              onSubmit={handleRunAudit}
              className="flex flex-wrap items-center gap-3 fg-card p-5"
            >
              <Globe className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.5} />
              <input
                value={urlInput}
                aria-label="待检查的网页地址"
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="输入网页地址，留空查看示例"
                className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
              <button
                type="submit"
                disabled={running}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                {running ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                ) : (
                  <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
                )}
                <span>{running ? "检查中" : urlInput.trim() ? "检查网页" : "查看示例"}</span>
              </button>
              <p className="w-full text-xs text-[var(--ink-3)]">试查其他页面不会修改品牌档案。下方资料模板使用档案中的官网地址。</p>
            </form>

            {errorMsg && (
              <div className="rounded-xl border border-[var(--down)]/25 bg-[var(--down-soft)] px-4 py-2.5 text-xs text-[var(--down)]">
                {errorMsg}
              </div>
            )}

            {report ? (
              <div className="space-y-6">
                {/* Previous Audit Diff Banner */}
                {report.previousDiff && report.previousDiff.length > 0 && (
                  <section className="rounded-xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] p-4 text-xs">
                    <div className="font-medium text-[var(--accent)]">
                      与上次同 URL 体检对比变化（共 {report.previousDiff.length} 项变动）
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {report.previousDiff.map((d, idx) => (
                        <div key={idx} className="rounded-lg bg-white/90 px-3 py-2">
                          <div className="font-medium text-[var(--ink-1)]">{d.label}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--ink-2)]">
                            {d.before} → <span className="font-medium text-[var(--accent)]">{d.after}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Checks */}
                <section className="min-w-0 space-y-4 fg-card p-5 lg:col-span-7">
                  <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
                    <div className="min-w-0">
                      <div className="break-all font-mono text-xs text-[var(--ink-3)]">
                        {report.url} · {report.mode === "live" ? "实际检查地址" : "示例模式"}
                      </div>
                      <h2 className="mt-0.5 text-sm font-medium text-[var(--ink-1)]">
                        官网 AI 可读性诊断明细
                      </h2>
                    </div>
                    <div className="shrink-0 text-right">
                      {report.scoreVersion !== 2 || report.score === null ? (
                        <span className="text-sm font-medium text-[var(--ink-2)]">
                          {report.scoreVersion !== 2 ? "旧版，建议重测" : report.mode === "demo" ? "示例不评分" : "暂不评分"}
                        </span>
                      ) : (
                        <>
                          <span className="font-mono text-2xl font-medium text-[var(--ink-1)] tabular-nums">{report.score}</span>
                          <span className="ml-1 font-mono text-xs text-[var(--ink-3)]">/ 100</span>
                        </>
                      )}
                    </div>
                  </div>
                  {report.mode === "live" && report.scoreVersion === 2 && (
                    <p className="text-xs text-[var(--ink-2)]">
                      {report.score === null
                        ? "网页或抓取规则无法核实，已保留能确认的检查结果。请先处理下方标为「无法判定」的项目。"
                        : "评分按抓取规则、结构化数据、索引与摘要、直出正文、品牌与品类五项折算。llms.txt 不计分。"}
                    </p>
                  )}

                  {/* AI Search vs Training Crawler Separation Matrix */}
                  {report.crawlerPolicies && report.crawlerPolicies.length > 0 && (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[var(--ink-1)]">
                          robots.txt 爬虫用途拆分（搜索访问 ≠ 训练抓取）
                        </span>
                        <span className="text-[11px] text-[var(--ink-3)]">
                          这里仅检查文件规则，实际访问需核对日志
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {report.crawlerPolicies.map((bot) => (
                          <div
                            key={bot.agent}
                            className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-white px-3 py-2"
                          >
                            <div>
                              <div className="flex items-center gap-1.5 font-mono font-medium text-[var(--ink-1)]">
                                <span>{bot.agent}</span>
                                <span
                                  className={`rounded px-1.5 py-0.5 font-sans text-[11px] ${
                                    bot.purpose === "搜索"
                                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                                      : "bg-[var(--panel-2)] text-[var(--ink-2)]"
                                  }`}
                                >
                                  {bot.purpose}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                                bot.status === "allowed"
                                  ? "bg-[var(--up-soft)] text-[var(--up)]"
                                  : bot.status === "blocked"
                                    ? bot.purpose === "搜索"
                                      ? "bg-[var(--down-soft)] text-[var(--down)]"
                                      : "bg-[var(--warn-soft)] text-[var(--warn)]"
                                    : "bg-[var(--panel-2)] text-[var(--ink-3)]"
                              }`}
                            >
                              {bot.status === "allowed"
                                ? "放行"
                                : bot.status === "blocked"
                                  ? `第 ${bot.line || "?"} 行禁止`
                                  : "未确认"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    {report.checks.map((chk) => {
                      const { label, icon: Icon, color, badge } = CHECK_STATUS[chk.status] ?? CHECK_STATUS.unknown;
                      return (
                        <div
                          key={chk.id}
                          className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-medium text-[var(--ink-1)]">
                              <Icon className={`h-4 w-4 shrink-0 ${color}`} strokeWidth={1.75} />
                              <span>{chk.name}</span>
                            </div>
                            <span className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-medium ${color} ${badge}`}>{label}</span>
                          </div>
                          <p className="mt-1.5 text-[var(--ink-2)]">{chk.detail}</p>
                          <p className="mt-1 text-[11px] text-[var(--accent)]">
                            {chk.fixSuggestion}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {report.claimSignals && report.claimSignals.length > 0 && (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs">
                      <div className="font-medium text-[var(--ink-1)]">
                        官网正文主张来源巡检（发现 {report.claimSignals.length} 处待核表述）
                      </div>
                      <div className="mt-2 space-y-1.5 text-[11px] text-[var(--ink-2)]">
                        {report.claimSignals.slice(0, 5).map((cs, i) => (
                          <div key={i} className="flex items-center justify-between gap-2">
                            <span className="truncate">
                              [{cs.kind}] {cs.excerpt}
                            </span>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${
                                cs.hasSourceUrl
                                  ? "bg-[var(--up-soft)] text-[var(--up)]"
                                  : "bg-[var(--warn-soft)] text-[var(--warn)]"
                              }`}
                            >
                              {cs.hasSourceUrl ? "有出处线索" : "建议补来源"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* Auto-Generated Deployment Snippets */}
                <section className="min-w-0 space-y-4 fg-card p-5 lg:col-span-5">
                  <p className="text-xs text-[var(--ink-2)]">发布前请核对公开范围。结构化数据中的问答应与页面上可见的内容一致。</p>
                  <div>
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-medium text-[var(--ink-1)]">
                        1. 可选资料摘要 /llms.txt
                      </h2>
                      <button
                        onClick={() => handleCopy("llms", report.generatedLlmsTxt)}
                        className="flex items-center gap-1 text-xs text-[var(--accent)] hover:underline"
                      >
                        {copiedKey === "llms" ? (
                          <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                        ) : (
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                        )}
                        <span>{copiedKey === "llms" ? "已复制" : "复制"}</span>
                      </button>
                    </div>
                    <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3 font-mono text-[11px] text-[var(--ink-1)]">
                      {report.generatedLlmsTxt}
                    </pre>
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-medium text-[var(--ink-1)]">
                        2. Organization + FAQPage JSON-LD
                      </h2>
                      <button
                        onClick={() => handleCopy("jsonld", scriptSafeJson(report.generatedJsonLd))}
                        className="flex items-center gap-1 text-xs text-[var(--accent)] hover:underline"
                      >
                        {copiedKey === "jsonld" ? (
                          <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                        ) : (
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                        )}
                        <span>{copiedKey === "jsonld" ? "已复制" : "复制"}</span>
                      </button>
                    </div>
                    <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--ink-1)] p-3 font-mono text-[11px] text-[var(--panel-2)]">
                      {scriptSafeJson(report.generatedJsonLd)}
                    </pre>
                  </div>
                </section>
                </div>
              </div>
            ) : (
              <div className="fg-card px-6 py-14 text-center text-xs text-[var(--ink-3)]">
                输入公开页面地址，检查抓取规则、索引与摘要、结构化数据、直出正文及品牌词。留空可查看示例。
              </div>
            )}
          </div>
        ) : (
          /* Douyin Profile AI Readability Audit */
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="space-y-3 fg-card p-5 lg:col-span-7">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-medium text-[var(--ink-1)]">
                    抖音主页信息核对
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                    按实际页面逐项核对。完成清单后可同题复测，观察回答是否准确。
                  </p>
                </div>
                <span className="rounded-md bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-xs text-[var(--accent)]">
                  {dyDoneCount} / {DOUYIN_CHECKS.length} 已就绪
                </span>
              </div>

              <div className="space-y-2.5 pt-1">
                {DOUYIN_CHECKS.map((item) => (
                  <label
                    key={item.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-xs transition-colors duration-150 ${
                      dyChecked[item.id]
                        ? "border-[var(--up)]/30 bg-[var(--up-soft)]/60"
                        : "border-[var(--border)] bg-[var(--panel-2)]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(dyChecked[item.id])}
                      onChange={() =>
                        setDyChecked((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                      className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="font-medium text-[var(--ink-1)]">{item.title}</div>
                      <div className="mt-1 text-[var(--ink-3)]">{item.desc}</div>
                    </div>
                  </label>
                ))}
              </div>
            </section>

            <section className="space-y-3 fg-card p-5 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-[var(--ink-1)]">
                  抖音主页简介草稿
                </h2>
                <button
                  onClick={() => handleCopy("dybio", dyBioTemplate)}
                  className="text-xs text-[var(--accent)] hover:underline"
                >
                  {copiedKey === "dybio" ? "已复制" : "复制简介"}
                </button>
              </div>
              <p className="text-xs text-[var(--ink-3)]">
                根据品牌资料整理。发布前请确认服务范围和数字出处，发布后可在目标平台复测原问题。
              </p>
              <pre className="whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs leading-relaxed text-[var(--ink-1)]">
                {dyBioTemplate}
              </pre>
            </section>
          </div>
        )}
      </div>
    </GeoShell>
  );
}
