"use client";

import { productFetch } from "@/lib/business/client";
import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BellRing, Loader2, MessageSquareText, Plus, Sparkles, X } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import type { AlertWebhookConfig, ReputationCommentRound, ReputationItem, SentimentType } from "@/types/geo";

const PLATFORMS = ["全部", "小红书", "抖音", "知乎", "微博", "大众点评", "快手"] as const;

export default function ReputationPage() {
  const router = useRouter();
  const {
    brands,
    activeBrandId,
    reputations,
    addReputation,
    updateBrand,
    engines,
    primaryEngineId,
    pricingPlans,
    currentPlanId,
    reputationCommentRounds,
    saveReputationCommentRound,
  } = useGeoStore();
  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const currentPlan = pricingPlans.find((p) => p.id === currentPlanId) || pricingPlans[0];
  const commentQuotaPerRound = currentPlan?.commentAuditPerRound ?? 15;
  const items = reputations.filter((r) => r.brandId === brand?.id);

  const [platFilter, setPlatFilter] = useState<string>("全部");
  const [sentFilter, setSentFilter] = useState<string>("all");
  const [expandedCommentsId, setExpandedCommentsId] = useState<string | null>(null);
  const [rawCommentsByItem, setRawCommentsByItem] = useState<Record<string, string>>({});
  const [auditingCommentId, setAuditingCommentId] = useState<string | null>(null);
  const [commentAuditErr, setCommentAuditErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Enterprise Group Bot Alert Webhook (WeCom / DingTalk / Feishu)
  const [webhookOpen, setWebhookOpen] = useState(false);
  const [whProvider, setWhProvider] = useState<AlertWebhookConfig["provider"]>(
    brand?.alertWebhook?.provider || "feishu"
  );
  const [whUrl, setWhUrl] = useState(brand?.alertWebhook?.url || "");
  const [whTesting, setWhTesting] = useState(false);
  const [whFeedback, setWhFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    setWhProvider(brand?.alertWebhook?.provider || "feishu");
    setWhUrl(brand?.alertWebhook?.url || "");
    setWhFeedback(null);
  }, [brand?.id, brand?.alertWebhook]);

  const handleTestWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brand || !whUrl.trim() || whTesting) return;
    setWhTesting(true);
    setWhFeedback(null);
    updateBrand(brand.id, {
      alertWebhook: { provider: whProvider, url: whUrl.trim(), enabled: true },
    });
    try {
      const res = await productFetch("/api/geo/webhook-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: whProvider,
          url: whUrl.trim(),
          brandName: brand.name,
        }),
      });
      const data = await res.json();
      setWhFeedback({ ok: Boolean(data.ok), msg: data.message || "已完成测试" });
    } catch (err) {
      setWhFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : "测试推送失败",
      });
    } finally {
      setWhTesting(false);
    }
  };

  const handleRunCommentAudit = async (item: ReputationItem) => {
    if (!brand || auditingCommentId) return;
    setAuditingCommentId(item.id);
    setCommentAuditErr(null);
    try {
      const rawText = rawCommentsByItem[item.id] || "";
      const rawLines = rawText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, commentQuotaPerRound);

      const primaryEngine =
        engines.find((e) => e.id === primaryEngineId && e.apiKey?.trim()) ||
        engines.find((e) => e.apiKey?.trim());

      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/comment-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          reputationItem: item,
          rawComments: rawLines,
          quotaLimit: commentQuotaPerRound,
          engine: primaryEngine,
        }),
      });
      if (!res.ok || !data.ok || !data.round) {
        throw new Error(data.error || "评论区舆情分析失败");
      }
      saveReputationCommentRound(item.id, data.round as ReputationCommentRound);
    } catch (err) {
      setCommentAuditErr(err instanceof Error ? err.message : "评论区舆情分析失败");
    } finally {
      setAuditingCommentId(null);
    }
  };

  const [platform, setPlatform] = useState<ReputationItem["platform"]>("小红书");
  const [title, setTitle] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [sentiment, setSentiment] = useState<SentimentType>("negative");
  const [topicTag, setTopicTag] = useState("");

  const filtered = items.filter((r) => {
    if (platFilter !== "全部" && r.platform !== platFilter) return false;
    if (sentFilter !== "all" && r.sentiment !== sentFilter) return false;
    return true;
  });

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!brand || !title.trim()) return;
    addReputation({
      brandId: brand.id,
      platform,
      title: title.trim(),
      excerpt: excerpt.trim() || title.trim(),
      sentiment,
      aiRiskLevel: sentiment === "negative" ? "high" : sentiment === "neutral" ? "medium" : "low",
      topicTag: topicTag.trim() || "用户反馈",
      publishedAt: new Date().toISOString().slice(0, 10),
    });
    setTitle("");
    setExcerpt("");
    setTopicTag("");
    setAdding(false);
  };

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              全网社媒口碑与情绪雷达
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              追踪社媒平台中易被 AI 大模型抓取放大的品牌讨论与高风险负面槽点，及时生成事实澄清对冲稿
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setWebhookOpen(!webhookOpen)}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3.5 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
            >
              <BellRing className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.5} />
              <span>群机器人告警（企微 / 钉钉 / 飞书）</span>
            </button>
            <button
              onClick={() => setAdding(true)}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              <span>录入社媒舆情样本</span>
            </button>
          </div>
        </div>

        {webhookOpen && (
          <form
            onSubmit={handleTestWebhook}
            className="space-y-3 fg-card p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium text-[var(--ink-1)]">风险提醒推送到群</h2>
                <p className="mt-0.5 text-[var(--ink-3)]">
                  接入企业微信、钉钉或飞书群机器人 Webhook，负面与危机告警实时推送，保存即试发一条验证连通
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWebhookOpen(false)}
                className="text-[var(--ink-3)] hover:text-[var(--ink-1)]"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={whProvider}
                onChange={(e) => setWhProvider(e.target.value as AlertWebhookConfig["provider"])}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs font-medium text-[var(--ink-1)] outline-none"
              >
                <option value="feishu">飞书机器人</option>
                <option value="wecom">企业微信机器人</option>
                <option value="dingtalk">钉钉机器人</option>
              </select>
              <input
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                className="h-9 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs outline-none focus:border-[var(--accent)] focus:bg-white"
              />
              <button
                type="submit"
                disabled={whTesting || !whUrl.trim()}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                {whTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} /> : null}
                <span>保存并试发一条</span>
              </button>
            </div>
            {whFeedback && (
              <div
                className={`rounded-lg px-3 py-2 text-xs ${
                  whFeedback.ok ? "bg-[var(--up-soft)] text-[var(--up)]" : "bg-[var(--down-soft)] text-[var(--down)]"
                }`}
              >
                {whFeedback.msg}
              </div>
            )}
          </form>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {PLATFORMS.map((p) => (
              <button
                key={p}
                onClick={() => setPlatFilter(p)}
                className={`h-8 rounded-lg px-3 text-xs transition-colors duration-150 ${
                  platFilter === p
                    ? "bg-[var(--accent)] font-medium text-white"
                    : "border border-[var(--border)] bg-white text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-[var(--border)] bg-white p-0.5 text-xs">
            {[
              { id: "all", label: "全部情绪" },
              { id: "positive", label: "正面" },
              { id: "neutral", label: "中性" },
              { id: "negative", label: "负面预警" },
            ].map((s) => (
              <button
                key={s.id}
                onClick={() => setSentFilter(s.id)}
                className={`h-7 rounded-md px-3 ${
                  sentFilter === s.id
                    ? "bg-[var(--panel-2)] font-medium text-[var(--ink-1)]"
                    : "text-[var(--ink-3)]"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Feed */}
        <div className="space-y-3">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-white py-16 text-center text-xs text-[var(--ink-3)]">
              当前筛选条件下暂无口碑记录
            </div>
          ) : (
            filtered.map((item) => {
              const isExpanded = expandedCommentsId === item.id;
              const commentStats =
                item.sentiment === "negative"
                  ? {
                      pos: 18,
                      neu: 29,
                      neg: 53,
                      riskQuote:
                        "评论区高频质疑售后响应时效与收费透明度，极易被联网大模型摘录为负面依据。",
                    }
                  : item.sentiment === "positive"
                    ? {
                        pos: 74,
                        neu: 20,
                        neg: 6,
                        riskQuote:
                          "评论区整体正向反馈集中，多人询问购买渠道与具体参数，适合沉淀至官网 FAQ。",
                      }
                    : {
                        pos: 38,
                        neu: 46,
                        neg: 16,
                        riskQuote:
                          "评论区以横向对比与询价为主，建议补充客观实测参数与适用边界说明。",
                      };

              return (
                <div key={item.id} className="fg-card p-5">
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-medium text-[var(--ink-1)]">
                          {item.platform}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 font-medium ${
                            item.sentiment === "positive"
                              ? "bg-[var(--up-soft)] text-[var(--up)]"
                              : item.sentiment === "negative"
                                ? "bg-[var(--down-soft)] text-[var(--down)]"
                                : "bg-[var(--panel-2)] text-[var(--ink-2)]"
                          }`}
                        >
                          {item.sentiment === "positive"
                            ? "正面"
                            : item.sentiment === "negative"
                              ? "负面 · 高 AI 引用风险"
                              : "中性讨论"}
                        </span>
                        <span className="text-[var(--ink-3)]">#{item.topicTag}</span>
                        <span className="font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                          {item.publishedAt}
                        </span>
                      </div>
                      <h3 className="text-sm font-medium text-[var(--ink-1)]">{item.title}</h3>
                      <p className="text-xs leading-relaxed text-[var(--ink-2)]">{item.excerpt}</p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedCommentsId(isExpanded ? null : item.id)}
                        className="fg-btn-secondary inline-flex h-9 items-center gap-1.5 px-3 text-xs font-medium"
                      >
                        <MessageSquareText className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>
                          {isExpanded
                            ? "收起评论区分析"
                            : reputationCommentRounds[item.id]
                              ? `评论区分析（已析 ${reputationCommentRounds[item.id].comments.length} 条）`
                              : `评论区舆情分析（${commentQuotaPerRound} 条/轮）`}
                        </span>
                      </button>
                      {item.sentiment === "negative" && (
                        <button
                          onClick={() =>
                            router.push(
                              `/content?prompt=${encodeURIComponent(
                                `${brand?.name || ""}「${item.topicTag}」真实情况与服务升级说明`
                              )}&skill=geo-reputation-shield`
                            )
                          }
                          className="fg-btn-primary h-9 shrink-0 px-3.5 text-xs font-medium"
                        >
                          生成口碑澄清稿
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (() => {
                    const round = reputationCommentRounds[item.id];
                    const posPct = round ? round.posPct : commentStats.pos;
                    const neuPct = round ? round.neuPct : commentStats.neu;
                    const negPct = round ? round.negPct : commentStats.neg;

                    return (
                      <div className="mt-4 space-y-4 rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[var(--ink-1)]">
                              热帖评论区舆情下钻（配额：每轮 {commentQuotaPerRound} 条）
                            </span>
                            {round && (
                              <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--accent)]">
                                本轮已析 {round.comments.length} 条 · {round.providerMode === "live" ? "Live AI" : "Demo"}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                            正面 {posPct}% · 中性 {neuPct}% · 负面 {negPct}%
                          </span>
                        </div>

                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg)]">
                          <div style={{ width: `${posPct}%`, backgroundColor: "var(--up)" }} />
                          <div
                            style={{
                              width: `${neuPct}%`,
                              backgroundColor: "var(--ink-3)",
                              opacity: 0.35,
                            }}
                          />
                          <div style={{ width: `${negPct}%`, backgroundColor: "var(--down)" }} />
                        </div>

                        <p className="leading-5 text-[var(--ink-2)]">
                          {round ? round.summary : commentStats.riskQuote}
                        </p>

                        {/* Input & Trigger for Per-Round 15-Comment Audit */}
                        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
                          <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-[var(--ink-2)]">
                              粘贴真实评论区明细（每行 1 条，本轮最多解析 {commentQuotaPerRound} 条；留空则由 AI 生成本轮 {commentQuotaPerRound} 条典型热评深度拆解）
                            </span>
                            <textarea
                              rows={2}
                              value={rawCommentsByItem[item.id] || ""}
                              onChange={(e) =>
                                setRawCommentsByItem((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              placeholder="可选：从贴文评论区复制真实评论粘贴到此处，每行一条..."
                              className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-2 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                            />
                          </label>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {commentAuditErr && (
                              <span className="text-[11px] text-[var(--down)]">{commentAuditErr}</span>
                            )}
                            <button
                              type="button"
                              disabled={auditingCommentId !== null}
                              onClick={() => handleRunCommentAudit(item)}
                              className="fg-btn-primary ml-auto inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-50"
                            >
                              {auditingCommentId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {round
                                  ? `重新执行本轮分析（最多 ${commentQuotaPerRound} 条）`
                                  : `执行本轮评论区逐条分析（最多 ${commentQuotaPerRound} 条）`}
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* Detailed Per-Comment Table (up to 15 comments) */}
                        {round && round.comments.length > 0 && (
                          <div className="max-h-[340px] divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                            {round.comments.map((c, idx) => (
                              <div key={c.id} className="space-y-1 px-3.5 py-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-[var(--ink-3)]">#{idx + 1}</span>
                                    <span className="font-medium text-[var(--ink-1)]">{c.author}</span>
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                        c.sentiment === "positive"
                                          ? "bg-[var(--up-soft)] text-[var(--up)]"
                                          : c.sentiment === "negative"
                                            ? "bg-[var(--down-soft)] text-[var(--down)]"
                                            : "bg-[var(--panel-2)] text-[var(--ink-2)]"
                                      }`}
                                    >
                                      {c.sentiment === "positive"
                                        ? "正面"
                                        : c.sentiment === "negative"
                                          ? "负面"
                                          : "中性"}
                                    </span>
                                    {c.riskLevel === "high" && (
                                      <span className="rounded bg-[var(--down-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--down)]">
                                        高 AI 摘录风险
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-mono text-[10.5px] text-[var(--ink-3)] tabular-nums">
                                    赞 {c.likes}
                                  </span>
                                </div>
                                <p className="text-xs leading-5 text-[var(--ink-1)]">{c.content}</p>
                                <p className="text-[11px] text-[var(--ink-3)]">
                                  AI 影响判定：{c.aiPickupReason}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Add Modal */}
      {adding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleAdd}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border-strong)] bg-white p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">录入社媒口碑样本</h2>
              <button type="button" onClick={() => setAdding(false)}>
                <X className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.5} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as ReputationItem["platform"])}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none"
              >
                {PLATFORMS.filter((p) => p !== "全部").map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <select
                value={sentiment}
                onChange={(e) => setSentiment(e.target.value as SentimentType)}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none"
              >
                <option value="negative">负面</option>
                <option value="neutral">中性</option>
                <option value="positive">正面</option>
              </select>
            </div>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="帖子标题或评论核心观点"
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none focus:border-[var(--accent)]"
            />
            <input
              value={topicTag}
              onChange={(e) => setTopicTag(e.target.value)}
              placeholder="话题标签（如：售后时效 / 性价比）"
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none"
            />
            <textarea
              rows={3}
              value={excerpt}
              onChange={(e) => setExcerpt(e.target.value)}
              placeholder="原文摘录"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 text-xs outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="h-9 rounded-lg border border-[var(--border-strong)] px-4 text-xs text-[var(--ink-2)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white"
              >
                保存样本
              </button>
            </div>
          </form>
        </div>
      )}
    </GeoShell>
  );
}
