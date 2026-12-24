"use client";

import { savedLocally, storageStatus, subscribeStorage } from "@/store/workspaceStorage";
import { publishIssue } from "@/lib/geo/publication";
import { checkPlanBeforeEdit } from "@/lib/geo/retestClient";
import { confirmedCitation, pageKey } from "@/lib/geo/verification";
import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import { scriptSafeJson } from "@/lib/geo/exportText";
import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Check, Copy, ExternalLink, Link2, Loader2, Newspaper, Trash2 } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { EDITORIAL_DIMENSIONS, inspectClaimSignals } from "@/lib/geo/diagnostics";
import { PUBLISH_PORTALS } from "@/data/mediaChannels";
import { useGeoStore } from "@/store/useGeoStore";
import type { EditorialCheck, EditorialDimensionKey, GeoArticle, GeoContentPlatform } from "@/types/geo";

const CONTENT_PLATFORMS: GeoContentPlatform[] = PUBLISH_PORTALS.map((p) => p.platform);

function platformSkill(platform: GeoContentPlatform) {
  if (platform.startsWith("官网")) return "geo-faq-schema";
  if (platform.startsWith("小红书")) return "geo-xhs-seeding";
  if (platform.startsWith("微信")) return "geo-wechat-longform";
  if (platform.startsWith("知乎")) return "geo-zhihu-authority";
  if (platform.includes("出海") || platform.includes("LinkedIn")) return "geo-overseas-en";
  return "geo-pr-baike";
}

function ContentStudioInner() {
  const searchParams = useSearchParams();
  const {
    brands,
    activeBrandId,
    prompts,
    articles,
    actionItems,
    creditCosts,
    engines,
    primaryEngineId,
    getAllSkills,
    incrementSkillUsage,
    addArticle,
    updateArticle,
    deleteArticle,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandPrompts = prompts.filter((p) => p.brandId === brand?.id);
  const brandArticles = articles.filter((a) => a.brandId === brand?.id);
  const action = actionItems.find(a => a.brandId === brand?.id && a.id === searchParams.get("action"));
  const allSkills = getAllSkills();
  const primaryEngine = engines.find((e) => e.id === primaryEngineId) || engines[0];

  const [targetPrompt, setTargetPrompt] = useState(brandPrompts[0]?.text || "");
  const [platform, setPlatform] = useState<GeoContentPlatform>("知乎深度评测");
  const [skillId, setSkillId] = useState("geo-zhihu-authority");
  const [extraNotes, setExtraNotes] = useState("");
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeArticleId, setActiveArticleId] = useState<string>(brandArticles[0]?.id || "");
  const [backfillUrl, setBackfillUrl] = useState(brandArticles[0]?.publishedUrl || "");
  const storage = React.useSyncExternalStore(subscribeStorage, storageStatus, () => "loading");
  const [savingLink, setSavingLink] = useState<string>();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const target = action?.recommendedChannel ?? searchParams.get("platform") as GeoContentPlatform;
    setTargetPrompt(action?.promptText ?? searchParams.get("prompt") ?? brandPrompts[0]?.text ?? "");
    setExtraNotes("");
    if (target && CONTENT_PLATFORMS.includes(target)) setPlatform(target);
    setSkillId(searchParams.get("skill") || platformSkill(target || platform));
    setActiveArticleId(searchParams.get("article") || brandArticles[0]?.id || "");
    setErrorMsg(null);
    // Only initialize on brand or navigation changes, never overwrite edits on a store update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, brand?.id, action?.id]);

  const activeArticle: GeoArticle | undefined =
    brandArticles.find((a) => a.id === activeArticleId) || brandArticles[0];

  useEffect(() => {
    setBackfillUrl(activeArticle?.publishedUrl || "");
  }, [activeArticle?.id, activeArticle?.publishedUrl]);

  const blocker = publishIssue(activeArticle, brand);
  const linkedAction = actionItems.find(a => a.brandId === brand?.id && a.id === activeArticle?.actionId);
  const actionBrief = action?.promptText === targetPrompt.trim()
    ? [action.reason, action.weakEngines.length ? "目标引擎 " + action.weakEngines.join("、") : ""].filter(Boolean).join(" ")
    : "";
  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brand || !targetPrompt.trim() || generating) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      const skill = allSkills.find((s) => s.id === skillId) || null;

      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          targetPrompt: targetPrompt.trim(),
          platform,
          skill,
          extraNotes: extraNotes.trim(),
          actionBrief,
          primaryEngine,
        }),
      });
      if (!res.ok) throw new Error(data.error || "生成失败");

      if (skill) incrementSkillUsage(skill.id);
      const created = addArticle({
        actionId: action?.promptText === targetPrompt.trim() ? action.id : undefined,
        brandId: brand.id,
        title: data.title,
        targetPrompt: targetPrompt.trim(),
        platform,
        skillId: skill?.id,
        content: data.content,
        schemaJsonLd: data.schemaJsonLd,
        complianceIssues: data.complianceIssues || [],
        factCardHits: data.factCardHits || [],
        forbiddenHits: data.forbiddenHits || [],
        claimSignals: data.claimSignals || [],
        status: "draft",
        providerMode: data.providerMode,
        modelUsed: data.modelUsed,
      });
      setActiveArticleId(created.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "稿件生成失败，请检查模型配置");
    } finally {
      setGenerating(false);
    }
  };

  async function saveLink(article: GeoArticle) {
    const url = backfillUrl.trim();
    if (savingLink) return;
    if (url && !pageKey(url)) {
      setErrorMsg("请填写有效的 HTTP 或 HTTPS 发布链接");
      return;
    }
    setSavingLink(article.id);
    setErrorMsg(null);
    try {
      if (url !== article.publishedUrl) await checkPlanBeforeEdit(article);
      const current = useGeoStore.getState().articles.find(a => a.id === article.id);
      if (!current || current.revision !== article.revision || current.linkRecordedAt !== article.linkRecordedAt)
        throw Error("稿件版本或发布页已变化，请重新核对。");
      updateArticle(article.id, { publishedUrl: url, status: url ? "published" : "draft" });
      await savedLocally();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "发布链接保存失败");
    } finally {
      setSavingLink(undefined);
    }
  }

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setErrorMsg("当前环境限制剪贴板写入，请手动选中复制");
    }
  };

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
            GEO 稿件工坊与发布回填闭环
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-3)]">
            围绕选购问题写稿，核对主张与来源，发布后按同一问句复测
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Composer */}
          <form
            onSubmit={handleGenerate}
            className="space-y-4 fg-card p-5 lg:col-span-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">生成新 GEO 稿件</h2>
              <span className="font-mono text-[11px] text-[var(--ink-3)]">
                引擎：{primaryEngine.shortName}
              </span>
            </div>

            {action && <p className="text-xs text-[var(--accent)]">
              {actionBrief ? "已带入行动建议 · " + actionBrief : "已修改目标问句，新稿将独立保存"}
            </p>}
            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-[var(--ink-1)]">目标攻克问句</span>
              <textarea
                required
                rows={2}
                value={targetPrompt}
                onChange={(e) => setTargetPrompt(e.target.value)}
                placeholder="输入希望提升 AI 排名的具体消费者问句"
                className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
              {brandPrompts.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {brandPrompts.slice(0, 3).map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => setTargetPrompt(p.text)}
                      className="max-w-full truncate rounded bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)] hover:bg-[var(--panel-2)] hover:text-[var(--accent)]"
                    >
                      {p.text}
                    </button>
                  ))}
                </div>
              )}
            </label>

            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-[var(--ink-1)]">发布目标平台</span>
              <select
                value={platform}
                onChange={(e) => {
                  const format = e.target.value as GeoContentPlatform;
                  setPlatform(format);
                  setSkillId(platformSkill(format));
                }}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
              >
                {CONTENT_PLATFORMS.map((pl) => (
                  <option key={pl} value={pl}>
                    {pl}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-[var(--ink-1)]">挂载 GEO Skill 规范</span>
              <select
                value={skillId}
                onChange={(e) => setSkillId(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
              >
                {allSkills.map((sk) => (
                  <option key={sk.id} value={sk.id}>
                    [{sk.category}] {sk.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-[var(--ink-1)]">补充数据 / 实测卖点（可选）</span>
              <textarea
                rows={3}
                value={extraNotes}
                onChange={(e) => setExtraNotes(e.target.value)}
                placeholder="填写获准公开的条款、样张说明或测量条件，注明出处与日期"
                className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </label>

            <p className="text-xs leading-5 text-[var(--ink-3)]">
              平台密钥每次生成预扣 {creditCosts.articleGeneration} 点，失败退回。自有密钥不扣平台点数，按服务商规则结算。本地草稿免费。
            </p>
            {errorMsg && (
              <div className="rounded-lg border border-[var(--down)]/25 bg-[var(--down-soft)] px-3 py-2 text-xs text-[var(--down)]">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={generating || !targetPrompt.trim()}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-40"
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : null}
              <span>{generating ? "生成结构化 GEO 稿件中" : "生成适配稿件与合规自检"}</span>
            </button>

            {/* Saved Articles Selector */}
            <div className="border-t border-[var(--border)] pt-4">
              <div className="mb-2 text-xs font-medium text-[var(--ink-2)]">
                稿件库（{brandArticles.length}）
              </div>
              <div className="max-h-60 space-y-1.5 overflow-y-auto">
                {brandArticles.map((art) => (
                  <div
                    key={art.id}
                    onClick={() => {
                      setActiveArticleId(art.id);
                      setBackfillUrl(art.publishedUrl || "");
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-2.5 text-xs transition-colors duration-150 ${
                      activeArticle?.id === art.id
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border)] bg-[var(--panel-2)] hover:bg-white"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--ink-1)]">{art.title}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--ink-3)]">
                        {art.platform} ·{" "}
                        {art.id === savingLink ? "正在保存发布页…" : storage === "error" ? "本机尚未保存" : art.status === "published"
                          ? "已发布回填"
                          : art.status === "indexed"
                            ? (confirmedCitation(art) ? "服务商同页引用" : "历史或人工标记 · 待核")
                            : "草稿"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        try { await checkPlanBeforeEdit(art); }
                        catch (e) { setErrorMsg((e as Error).message); return; }
                        deleteArticle(art.id);
                      }}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </form>

          {/* Right Preview, Compliance & Link Backfill */}
          <section className="flex flex-col fg-card p-6 lg:col-span-7">
            {!activeArticle ? (
              <div className="flex flex-1 items-center justify-center py-20 text-xs text-[var(--ink-3)]">
                在左侧选择问句与平台，生成你的第一篇 GEO 优化稿件
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[var(--ink-3)]">
                      <span>{activeArticle.platform}</span>
                      <span>·</span>
                      <span className="font-mono">{activeArticle.modelUsed}</span>
                    </div>
                    <h2 className="mt-1 text-base font-semibold text-[var(--ink-1)]">
                      {activeArticle.title}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(`${activeArticle.title}\n\n${activeArticle.content}`)}
                      className="fg-btn-secondary flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5 text-[var(--up)]" strokeWidth={1.75} />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
                      )}
                      <span>{copied ? "已复制" : "复制全文"}</span>
                    </button>
                    {(() => {
                      const portal = PUBLISH_PORTALS.find((p) => p.platform === activeArticle.platform);
                      return portal?.publishUrl ? (
                        <button
                          type="button"
                          disabled={!!blocker}
                          title={blocker}
                          onClick={() => {
                            handleCopy(`${activeArticle.title}\n\n${activeArticle.content}`);
                            window.open(portal.publishUrl, "_blank", "noopener,noreferrer");
                          }}
                          className="fg-btn-primary flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
                        >
                          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
                          <span>复制并前往{portal.shortLabel}发布</span>
                        </button>
                      ) : null;
                    })()}
                    <Link
                      href={"/media?article=" + encodeURIComponent(activeArticle.id)}
                      className="fg-btn-secondary flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
                    >
                      <Newspaper className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
                      <span>媒体发稿</span>
                    </Link>
                  </div>
                </div>

                {/* 核对台：Fact-Card Hits + Forbidden Words + Ad-Law Compliance */}
                <div className="space-y-2">
                  {(activeArticle.forbiddenHits?.length || 0) > 0 && (
                    <div className="rounded-lg border border-[var(--down)]/25 bg-[var(--down-soft)] p-3 text-xs text-[var(--down)]">
                      <div className="flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="h-4 w-4" strokeWidth={1.5} />
                        <span>核对台提示 · 命中「品牌事实卡」禁用表达</span>
                      </div>
                      <p className="mt-1">
                        请修改后再发布：{activeArticle.forbiddenHits?.join("、")}
                      </p>
                    </div>
                  )}

                  {(activeArticle.factCardHits?.length || 0) > 0 && (
                    <div className="rounded-lg border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]">
                      <span className="font-medium">与事实卡文字匹配，适用条件仍需核对　</span>
                      <span>{activeArticle.factCardHits?.join(" · ")}</span>
                    </div>
                  )}

                  {activeArticle.complianceIssues.length > 0 ? (
                    <div className="rounded-lg border border-[var(--warn)]/25 bg-[var(--warn-soft)] p-3 text-xs text-[var(--warn)]">
                      <div className="flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="h-4 w-4" strokeWidth={1.5} />
                        <span>发布前请核对以下表述</span>
                      </div>
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                        {activeArticle.complianceIssues.map((iss, i) => (
                          <li key={i}>{iss}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-[var(--up-soft)] px-3 py-2 text-xs text-[var(--up)]">
                        未命中当前禁用词和极限词规则
                    </div>
                  )}

                  {/* Claim Source-Gap Scanner (inspired by echogeo claim-signals) */}
                  {(() => {
                    const claims = inspectClaimSignals(activeArticle.title + "\n" + activeArticle.content);
                    const unsourced = claims.filter((c) => !c.hasSourceUrl);
                    if (unsourced.length === 0) return null;
                    return (
                      <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3 text-xs">
                        <div className="font-medium text-[var(--ink-1)]">
                          {unsourced.length} 处表述缺少可查出处，请核对原始材料，无法确认时收窄或删除该说法
                        </div>
                        <ul className="mt-1.5 space-y-1 text-[11px] text-[var(--ink-2)]">
                          {unsourced.slice(0, 4).map((c, idx) => (
                            <li key={idx} className="truncate">
                              <span className="mr-1.5 rounded bg-[var(--panel-3)] px-1.5 py-0.5 text-[11px] text-[var(--ink-1)]">
                                {c.kind}
                              </span>
                              <span>{c.excerpt}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}
                </div>

                {linkedAction && <p className="text-xs leading-5 text-[var(--ink-2)]">内部行动建议 · {linkedAction.reason}</p>}
                <ArticleEditor key={activeArticle.id + "-" + (activeArticle.revision ?? 1)} article={activeArticle} />
                {/* Article Content */}
                <div className="max-h-[420px] overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs leading-relaxed text-[var(--ink-1)]">
                  {activeArticle.content}
                </div>

                {/* Optional JSON-LD Schema */}
                {activeArticle.schemaJsonLd && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-medium text-[var(--ink-1)]">
                      <span>JSON-LD Schema 结构化代码（嵌入官网 &lt;head&gt;）</span>
                      <button
                        onClick={() => handleCopy(scriptSafeJson(activeArticle.schemaJsonLd || ""))}
                        className="text-[var(--accent)] hover:underline"
                      >
                        复制 Schema
                      </button>
                    </div>
                    <pre className="max-h-44 overflow-auto rounded-lg bg-[var(--ink-1)] p-3 font-mono text-[11px] text-[var(--panel-2)]">
                      {scriptSafeJson(activeArticle.schemaJsonLd)}
                    </pre>
                  </div>
                )}

                {/* 5-Dimension Editorial Review Checklist */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs">
                  {blocker && <p className="mb-2 text-[var(--warn)]">{blocker}，完成后才可发往外部渠道。</p>}
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--ink-1)]">
                      发布前五维人工审校单（核对台）
                    </span>
                    <span className="font-mono text-[11px] text-[var(--ink-3)]">
                      {(activeArticle.editorialChecks || []).filter((c) => c.status === "checked" && c.revision === (activeArticle.revision ?? 1) && c.checkedAt).length} / 5 已核对
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-5">
                    {EDITORIAL_DIMENSIONS.map((dim) => {
                      const current = (activeArticle.editorialChecks || []).find(
                        (c) => c.key === dim.key
                      );
                      const status = current?.revision === (activeArticle.revision ?? 1) && current.checkedAt ? current.status : "na";
                      const cycleStatus = (key: EditorialDimensionKey) => {
                        const nextStatus: EditorialCheck["status"] =
                          status === "checked" ? "revise" : status === "revise" ? "na" : "checked";
                        const rest = (activeArticle.editorialChecks || []).filter(
                          (c) => c.key !== key
                        );
                        updateArticle(activeArticle.id, {
                          editorialChecks: [
                            ...rest,
                            { key, status: nextStatus, note: dim.hint, revision: activeArticle.revision ?? 1, checkedAt: new Date().toISOString() },
                          ],
                        });
                      };
                      return (
                        <button
                          key={dim.key}
                          type="button"
                          title={dim.hint + (current?.checkedAt ? " · " + new Date(current.checkedAt).toLocaleString() : "")}
                          onClick={() => cycleStatus(dim.key)}
                          className={`rounded-lg border px-2.5 py-2 text-left transition-colors duration-150 ${
                            status === "checked"
                              ? "border-[var(--up)]/25 bg-[var(--up-soft)] text-[var(--up)]"
                              : status === "revise"
                                ? "border-[var(--down)]/25 bg-[var(--down-soft)] text-[var(--down)]"
                                : "border-[var(--border)] bg-white text-[var(--ink-2)]"
                          }`}
                        >
                          <div className="font-medium">{dim.label}</div>
                          <div className="mt-0.5 text-[11px]">
                            {status === "checked"
                              ? "已核对"
                              : status === "revise"
                                ? "需修改"
                                : "点击核对"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Link Backfill Loop */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-1)]">
                    <Link2 className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.5} />
                    <span>发布链接回填与收录复盘闭环</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <input
                      disabled={!!savingLink}
                      value={backfillUrl}
                      onChange={(e) => setBackfillUrl(e.target.value)}
                      placeholder="粘贴发布后的知乎 / 小红书 / 公众号 / 官网文章 URL"
                      className="h-9 flex-1 rounded-lg border border-[var(--border-strong)] bg-white px-3 font-mono text-xs outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      disabled={!!savingLink}
                      onClick={() => void saveLink(activeArticle)}
                      className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                    >
                      {savingLink === activeArticle.id ? "保存中…" : "保存回填链接"}
                    </button>
                    {!savingLink && storage === "ready" && activeArticle.publishedUrl && backfillUrl.trim() === activeArticle.publishedUrl && (
                      <Link href={"/effect#article-" + encodeURIComponent(activeArticle.id)} className="font-medium text-[var(--accent)] underline">
                        前往复测此稿
                      </Link>
                    )}
                    <button
                      onClick={() => updateArticle(activeArticle.id, { status: "indexed" })}
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-white px-3 text-xs font-medium text-[var(--up)] hover:bg-[var(--up-soft)]"
                    >
                      记录人工核验
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </GeoShell>
  );
}

function ArticleEditor({ article }: { article: GeoArticle }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const current = article.revision ?? 1;
  return (
    <div className="space-y-2 text-xs leading-5">
      <button type="button" className="font-medium text-[var(--accent)]" onClick={() => setEditing(!editing)}>
        第 {current} 版 · {editing ? "取消编辑" : "修改标题和正文"}
      </button>
      {editing && (
        <form className="space-y-2" onSubmit={async event => {
          event.preventDefault();
          const input = new FormData(event.currentTarget);
          const title = String(input.get("title") || "").trim();
          const content = String(input.get("content") || "").trim();
          if (!title || !content) { setError("请填写标题和正文"); return; }
          if (title === article.title && content === article.content) { setEditing(false); return; }
          setSaving(true);
          try {
            await checkPlanBeforeEdit(article);
            useGeoStore.getState().updateArticle(article.id, { title, content });
          } catch (err) { setError((err as Error).message); }
          finally { setSaving(false); }
        }}>
          <p>保存后生成新版本，需重新审校、登记发布页。旧版内容、链接与复测记录保留。</p>
          <input name="title" aria-label="编辑标题" required className="w-full rounded border p-2" defaultValue={article.title} />
          <textarea name="content" aria-label="编辑正文" required rows={12} className="w-full rounded border p-2" defaultValue={article.content} />
          <button type="submit" className="fg-btn-primary px-3 py-1" disabled={saving}>保存为第 {current + 1} 版</button>
          {error && <p role="alert" className="text-[var(--down)]">{error}</p>}
        </form>
      )}
      {article.revisions?.map(r => (
        <details key={r.revision}>
          <summary className="cursor-pointer">第 {r.revision} 版 · {r.title} · {r.publishedUrl || "未发布"}</summary>
          <p>{r.editorialChecks?.filter(c => c.status === "checked").length ?? 0} / 5 项已核对 · {new Date(r.updatedAt).toLocaleString()}</p>
          <p className="max-h-56 overflow-auto whitespace-pre-wrap">{r.content}</p>
        </details>
      ))}
    </div>
  );
}

export default function ContentPage() {
  return (
    <Suspense
      fallback={
        <GeoShell>
          <div className="p-8 text-xs text-[var(--ink-3)]">加载稿件工坊中</div>
        </GeoShell>
      }
    >
      <ContentStudioInner />
    </Suspense>
  );
}
