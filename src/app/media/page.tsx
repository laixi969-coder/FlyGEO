"use client";

import { publishIssue, orderMatchesArticle } from "@/lib/geo/publication";
import { checkPlanBeforeEdit } from "@/lib/geo/retestClient";
import { productFetch } from "@/lib/business/client";
import { safeLink } from "@/lib/geo/sourceLinks";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Newspaper,
  Send,
  Settings2,
  Trash2,
} from "lucide-react";
import { PublisherPanel } from "@/components/media/PublisherPanel";
import { GeoShell } from "@/components/shell/GeoShell";
import { syncAccount } from "@/components/shell/CustomerStatement";
import { getBrandMeasurements } from "@/lib/geo/measurements";
import { savedLocally, storageStatus, subscribeStorage } from "@/store/workspaceStorage";
import { useGeoStore } from "@/store/useGeoStore";
import {
  getActiveMediaGateways,
  resolveGatewayForChannel,
} from "@/data/gatewayTemplates";
import type { MediaChannel } from "@/types/geo";

export default function MediaDistributionPage() {
  const {
    brands,
    activeBrandId,
    probes,
    articles,
    integrations,
    distributionGateways,
    mediaChannels,
    mediaOrders,
    addMediaOrder,
    updateMediaOrder,
    deleteMediaOrder,
    updateArticle,
  } = useGeoStore();

  const activeMediaGateways = useMemo(
    () => getActiveMediaGateways(distributionGateways),
    [distributionGateways]
  );
  const hasLegacyWebhook = Boolean(integrations.mediaPublishWebhookUrl?.trim());
  const totalReadyGateways = activeMediaGateways.length + (activeMediaGateways.length === 0 && hasLegacyWebhook ? 1 : 0);

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = useMemo(() => getBrandMeasurements(probes, brand?.id, brand), [probes, brand]);
  const storage = React.useSyncExternalStore(subscribeStorage, storageStatus, () => "loading");
  const brandArticles = articles.filter((a) => a.brandId === brand?.id);
  const brandOrders = mediaOrders.filter((o) => o.brandId === brand?.id);

  const [typeFilter, setTypeFilter] = useState<"全部" | "自媒体" | "新闻媒体" | "海外媒体">("全部");
  const [engineFilter, setEngineFilter] = useState<string>("全部");
  const [backlinkOnly, setBacklinkOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState<number>(1000);

  // Order submission drawer state
  const [selectedChannel, setSelectedChannel] = useState<MediaChannel | null>(null);
  const [selectedArticleId, setSelectedArticleId] = useState<string>("");
  const [selectedGatewayId, setSelectedGatewayId] = useState<string>("");
  const selectedArticle = brandArticles.find(a => a.id === selectedArticleId);
  const blocker = selectedGatewayId && selectedGatewayId !== "__local__"
    ? publishIssue(selectedArticle, brand) : "";
  const pendingRequest = React.useRef<{target: string; key: string} | null>(null);
  const [customTitle, setCustomTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [dispatchMsg, setDispatchMsg] = useState<string | null>(null);
  const [urlInputs, setUrlInputs] = useState<Record<string, string>>({});

  // Auto-detect weak engines for the active brand (mention rate < 65%)
  const weakEngines = useMemo(() => {
    const map = new Map<string, { short: string; total: number; hits: number }>();
    for (const p of brandProbes) {
      const short = p.engineName.split(/[（(/]/)[0].trim();
      const entry = map.get(short) || { short, total: 0, hits: 0 };
      entry.total += 1;
      if (p.mentioned) entry.hits += 1;
      map.set(short, entry);
    }
    return [...map.values()]
      .filter((e) => e.total > 0 && e.hits / e.total < 0.65)
      .map((e) => e.short);
  }, [brandProbes]);

  const filteredChannels = useMemo(() => {
    return mediaChannels.filter((ch) => {
      if (typeFilter !== "全部" && ch.channelType !== typeFilter) return false;
      if (backlinkOnly && !ch.allowsBacklink) return false;
      if (ch.priceYuan > maxPrice) return false;
      if (engineFilter !== "全部" && !ch.coveredEngines.includes(engineFilter)) return false;
      return true;
    }).sort((a, b) => {
      const aWeakHits = a.coveredEngines.filter((e) => weakEngines.includes(e)).length;
      const bWeakHits = b.coveredEngines.filter((e) => weakEngines.includes(e)).length;
      return bWeakHits - aWeakHits;
    });
  }, [mediaChannels, typeFilter, engineFilter, backlinkOnly, maxPrice, weakEngines]);

  const handleSubmitOrder = async () => {
    if (!brand || !selectedChannel || submitting || blocker) return;
    const art = selectedArticle;
    const proof = art && {
      articleId: art.id, articleRevision: art.revision ?? 1,
      claimEvidence: art.claimEvidence?.filter(e => e.revision === (art.revision ?? 1)),
      editorialChecks: art.editorialChecks?.map(({key, status, revision, checkedAt}) => ({key, status, revision, checkedAt})),
    };
    const source = {
      articleId: art?.id, brandId: brand.id,
      articleRevision: art && (art.revision ?? 1),
      articleSnapshot: art && {title: art.title, content: art.content, targetPrompt: art.targetPrompt, editorialChecks: art.editorialChecks},
    };
    const title = art?.title || customTitle.trim() || `${brand.name} 品牌 GEO 评测稿`;
    const content = art?.content || brand.summary;

    setSubmitting(true);
    setDispatchMsg(null);
    try {
      let publishedUrl = "";
      let externalOrderId = "";
      let dispatchNote = "已建立本地发稿跟踪单（在后台配置外部发稿 API 网关后可自动推单）";
      let status: "pending" | "submitted" | "published" = "pending";
      const chosenGateway =
        selectedGatewayId && selectedGatewayId !== "__local__" && selectedGatewayId !== "__legacy__"
          ? activeMediaGateways.find((g) => g.id === selectedGatewayId) || null
          : null;

      const target = JSON.stringify([brand.id, art?.id, art?.revision, selectedGatewayId, selectedChannel.id,
        selectedChannel.priceYuan, title, content]);
      if (pendingRequest.current?.target !== target) {
        const key = typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID() : "media-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
        pendingRequest.current = { target, key };
      }
      const idempotencyKey = pendingRequest.current.key;
      if (chosenGateway) {
        const res = await productFetch("/api/geo/publish-media", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
          body: JSON.stringify({
            idempotencyKey,
            ...proof,
            gateway: chosenGateway,
            brandName: brand.name,
            channelId: selectedChannel.id,
            channelName: selectedChannel.name,
            platform: selectedChannel.platform,
            priceYuan: selectedChannel.priceYuan,
            title,
            content,
            targetPrompt: art?.targetPrompt || "",
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setSelectedChannel(null);
          setDispatchMsg(data.message || data.error || "发稿单未提交");
          if (res.status === 409) await syncAccount();
          return;
        }
        dispatchNote = data.message || dispatchNote;
        publishedUrl = data.publishedUrl || "";
        externalOrderId = data.externalOrderId || "";
        status = publishedUrl ? "published" : "submitted";
      } else if (selectedGatewayId === "__legacy__" && integrations.mediaPublishWebhookUrl?.trim()) {
        const res = await productFetch("/api/geo/publish-media", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
          body: JSON.stringify({
            idempotencyKey,
            ...proof,
            webhookUrl: integrations.mediaPublishWebhookUrl.trim(),
            token: integrations.mediaPublishToken,
            providerName: integrations.mediaPublishProviderName,
            brandName: brand.name,
            channelId: selectedChannel.id,
            channelName: selectedChannel.name,
            platform: selectedChannel.platform,
            priceYuan: selectedChannel.priceYuan,
            title,
            content,
            targetPrompt: art?.targetPrompt || "",
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw Error(data.message || data.error || "未确认发稿，请核对网关回执");
        dispatchNote = data.message || dispatchNote;
        publishedUrl = data.publishedUrl || "";
        externalOrderId = data.externalOrderId || "";
        status = publishedUrl ? "published" : "submitted";
      }

      const order = addMediaOrder({
        ...source,
        submissionKey: idempotencyKey,
        channelId: selectedChannel.id,
        channelName: selectedChannel.name,
        platform: selectedChannel.platform,
        priceYuan: selectedChannel.priceYuan,
        articleTitle: title,
        status,
        publishedUrl: publishedUrl || undefined,
        externalOrderId: externalOrderId || undefined,
        gatewayId: chosenGateway?.id,
        gatewayName:
          chosenGateway?.name ||
          (selectedGatewayId === "__legacy__"
            ? integrations.mediaPublishProviderName || "自定义网关"
            : undefined),
        dispatchNote,
      });

      pendingRequest.current = null;
      if (publishedUrl && art) {
        try {
          if (!safeLink(publishedUrl)) throw Error("请核对网关返回的发布链接");
          if (art.publishedUrl !== publishedUrl) await checkPlanBeforeEdit(art);
          const latest = useGeoStore.getState().articles.find(a => a.id === art.id);
          if (!orderMatchesArticle(order, latest) || order.submissionKey !== idempotencyKey)
            throw Error("回执与当前稿件版本不符或已有记录");
          updateArticle(art.id, { publishedUrl, status: "published" });
        } catch (e) {
          dispatchNote += "。新链接已保存在订单中，稿件链接未更新。" + (e as Error).message;
        }
      }

      await savedLocally();
      setDispatchMsg(dispatchNote);
      setSelectedChannel(null);
      setCustomTitle("");
    } catch (error) {
      setSelectedChannel(null);
      setDispatchMsg(error instanceof Error ? error.message : "未收到网关确认，请核对发稿状态。");
    } finally {
      setSubmitting(false);
    }
  };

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
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              媒体发稿
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              为「{brand.name}」选择发文渠道，收到发布链接后跟踪 AI 引用。
            </p>
          </div>

        </div>

        <PublisherPanel key={brand.id} brand={brand} articles={brandArticles} ready={storage === "ready"} />
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[var(--ink-1)]">参考目录与自定义网关</h2>
          <p className="text-xs text-[var(--ink-3)]">下列候选渠道和参考价未实时核验。引擎标签仅供选题，本地跟踪单不代表媒体已接稿。</p>
        </div>

        {/* Weak Engines Banner */}
        {weakEngines.length > 0 && (
          <div className="fg-card flex flex-wrap items-center justify-between gap-3 border-[var(--accent)]/25 bg-[var(--accent-soft)]/50 px-5 py-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--ink-1)]">检测到当前品牌弱势引擎：</span>
              {weakEngines.map((eng) => (
                <button
                  key={eng}
                  type="button"
                  onClick={() => setEngineFilter(engineFilter === eng ? "全部" : eng)}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    engineFilter === eng
                      ? "bg-[var(--accent)] text-white"
                      : "bg-[var(--bg)] text-[var(--accent)] border border-[var(--accent)]/25"
                  }`}
                >
                  {eng}
                </button>
              ))}
              <span className="text-[var(--ink-2)]">按目录中匹配的引擎标签排序，实际引用待复测</span>
            </div>
          </div>
        )}

        {dispatchMsg && (
          <div className="rounded-xl border border-[var(--up)]/25 bg-[var(--up-soft)] px-4 py-3 text-xs text-[var(--up)]">
            {dispatchMsg}
          </div>
        )}

        {/* Filter Bar */}
        <section className="fg-card flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {(["全部", "自媒体", "新闻媒体", "海外媒体"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`h-8 rounded-lg px-3 font-medium transition-colors ${
                  typeFilter === t
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[var(--panel-2)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                }`}
              >
                {t}
              </button>
            ))}

            <select
              value={engineFilter}
              onChange={(e) => setEngineFilter(e.target.value)}
              className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
            >
              <option value="全部">针对引擎：全部</option>
              {["DeepSeek", "Kimi", "豆包", "腾讯元宝", "通义千问", "文心一言", "ChatGPT", "Perplexity"].map(
                (e) => (
                  <option key={e} value={e}>
                    关注 {e}
                  </option>
                )
              )}
            </select>

            <select
              value={maxPrice}
              onChange={(e) => setMaxPrice(Number(e.target.value))}
              className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
            >
              <option value={1000}>¥1000 以内</option>
              <option value={50}>¥50 以内</option>
              <option value={150}>¥150 以内</option>
              <option value={400}>¥400 以内</option>
            </select>

            <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5 text-[var(--ink-2)]">
              <input
                type="checkbox"
                checked={backlinkOnly}
                onChange={(e) => setBacklinkOnly(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span>仅看可带外链</span>
            </label>
          </div>
          <span className="font-mono text-[var(--ink-3)] tabular-nums">
            共 {filteredChannels.length} 个候选渠道
          </span>
        </section>

        {/* Channel Grid */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredChannels.map((ch) => {
            const matchedWeak = ch.coveredEngines.filter((e) => weakEngines.includes(e));
            return (
              <article key={ch.id} className="fg-card fg-card-interactive flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
                        {ch.channelType}
                      </span>
                      <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                        {ch.platform}
                      </span>
                      {ch.allowsBacklink && (
                        <span className="inline-flex items-center gap-1 rounded bg-[var(--up-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--up)]">
                          <Link2 className="h-3 w-3" strokeWidth={1.6} /> 可带外链
                        </span>
                      )}
                    </div>
                    <h2 className="mt-2 text-sm font-semibold text-[var(--ink-1)]">{ch.name}</h2>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-lg font-semibold text-[var(--ink-1)] tabular-nums">
                      ¥{ch.priceYuan}
                    </div>
                    <div className="text-[11px] text-[var(--ink-3)]">参考 / 篇</div>
                  </div>
                </div>

                <p className="mt-2 text-xs leading-5 text-[var(--ink-2)]">{ch.note}</p>

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {ch.coveredEngines.map((eng) => (
                    <span
                      key={eng}
                      className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                        matchedWeak.includes(eng)
                          ? "bg-[var(--accent)] text-white"
                          : "bg-[var(--panel-2)] text-[var(--ink-3)]"
                      }`}
                    >
                      {eng}
                    </span>
                  ))}
                </div>

                <div className="mt-auto flex items-center justify-between border-t border-[var(--border)] pt-3.5 text-xs">
                  <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                    <span>参考周期</span>
                    <span>约 {ch.turnaroundHours}h</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedChannel(ch);
                      const requested = new URLSearchParams(window.location.search).get("article");
                      setSelectedArticleId(requested ? brandArticles.find(a => a.id === requested)?.id ?? "" : brandArticles[0]?.id || "");
                      const matched = resolveGatewayForChannel(ch, distributionGateways);
                      setSelectedGatewayId(
                        matched?.id || (hasLegacyWebhook ? "__legacy__" : "__local__")
                      );
                    }}
                    className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
                  >
                    <Send className="h-3.5 w-3.5" strokeWidth={1.6} />
                    <span>提交发稿单</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {/* Media Orders Tracker */}
        <section className="fg-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Newspaper className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                发稿订单与出稿链接回填（{brandOrders.length} 单）
              </h2>
            </div>
            <Link href="/content" className="text-xs font-medium text-[var(--accent)] hover:underline">
              前往稿件工坊生成新稿
            </Link>
          </div>

          {brandOrders.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--ink-3)]">
              暂无发稿单，点击上方任意渠道的「提交发稿单」即可发起投放并追踪出稿收录
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {brandOrders.map((ord) => (
                <div key={ord.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--ink-1)]">{ord.articleTitle}</span>
                      <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
                        {ord.channelName}
                      </span>
                      {ord.gatewayName && (
                        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent)]">
                          网关：{ord.gatewayName}
                        </span>
                      )}
                      <span className="font-mono text-[var(--ink-3)] tabular-nums">¥{ord.priceYuan}</span>
                    </div>
                    {ord.externalOrderId && <p className="mt-1 text-xs">外部单号 {ord.externalOrderId}</p>}
                    {ord.articleSnapshot && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-[var(--accent)]">发稿时第 {ord.articleRevision} 版 · 查看正文与审校</summary>
                        <p>{ord.articleSnapshot.targetPrompt}</p>
                        {ord.articleSnapshot.editorialChecks?.map(c => (
                          <p key={c.key}>{c.note} · {c.status === "checked" ? "已核对" : "未通过"} {c.checkedAt && new Date(c.checkedAt).toLocaleString()}</p>
                        ))}
                        <p className="max-h-56 overflow-auto whitespace-pre-wrap">{ord.articleSnapshot.content}</p>
                      </details>
                    )}
                    {ord.dispatchNote && (
                      <p className="mt-1 text-[11px] text-[var(--ink-3)]">{ord.dispatchNote}</p>
                    )}
                    {safeLink(ord.publishedUrl) && (
                      <a
                        href={ord.publishedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-flex max-w-full items-center gap-1 font-mono text-[11px] text-[var(--accent)] hover:underline"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--up)]" strokeWidth={1.6} />
                        <span className="break-all">{ord.publishedUrl}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {storage === "ready" && ord.articleId && ord.publishedUrl && brandArticles.some(article =>
                      orderMatchesArticle(ord, article) && article.publishedUrl === ord.publishedUrl
                    ) && (
                      <Link className="ml-3 font-medium text-[var(--accent)] underline" href={"/effect#article-" + encodeURIComponent(ord.articleId)}>
                        前往复测此稿
                      </Link>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!ord.publishedUrl && (
                      <>
                        <input
                          value={urlInputs[ord.id] || ""}
                          onChange={(e) =>
                            setUrlInputs((prev) => ({ ...prev, [ord.id]: e.target.value }))
                          }
                          placeholder="回填出稿链接 URL"
                          className="h-8 w-52 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const url = (urlInputs[ord.id] || "").trim();
                            if (!safeLink(url)) { setDispatchMsg("请填写有效的发布链接"); return; }
                            const article = brandArticles.find(a => a.id === ord.articleId);
                            if (article && orderMatchesArticle(ord, article) && url !== article.publishedUrl) {
                              try { await checkPlanBeforeEdit(article); }
                              catch (e) { setDispatchMsg((e as Error).message); return; }
                            }
                            updateMediaOrder(ord.id, { publishedUrl: url, status: "published" });
                            const latest = useGeoStore.getState().articles.find(a => a.id === ord.articleId);
                            if (latest && orderMatchesArticle(ord, latest)) {
                              updateArticle(latest.id, { publishedUrl: url, status: "published" });
                            } else if (ord.articleId) setDispatchMsg("链接已保存到订单，当前稿件版本与原单不同，未覆盖稿件链接。");
                          }}
                          className="fg-btn-secondary h-8 px-3 text-xs font-medium"
                        >
                          保存回填
                        </button>
                      </>
                    )}
                    {!ord.providerReceipt && <button
                      type="button"
                      onClick={() => deleteMediaOrder(ord.id)}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                      aria-label="删除发稿单"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Submit Order Modal */}
        {selectedChannel && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]">
            <div className="fg-card w-full max-w-lg p-6 shadow-[var(--shadow-lg)]">
              <h3 className="text-base font-semibold text-[var(--ink-1)]">
                提交发稿单 · {selectedChannel.name}
              </h3>
              <p className="mt-1 text-xs text-[var(--ink-3)]">
                参考价 ¥{selectedChannel.priceYuan}/篇 · 关注 {selectedChannel.coveredEngines.join(" / ")}
              </p>

              <div className="mt-4 space-y-3 text-xs">
                <label className="block space-y-1.5">
                  <span className="font-medium text-[var(--ink-1)]">选择稿件工坊已有稿件</span>
                  <select
                    value={selectedArticleId}
                    onChange={(e) => setSelectedArticleId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
                  >
                    <option value="">（手动填写标题 / 稍后补充稿件）</option>
                    {brandArticles.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}（{a.platform} · 第 {a.revision ?? 1} 版）
                      </option>
                    ))}
                  </select>
                </label>

                {!selectedArticleId && (
                  <label className="block space-y-1.5">
                    <span className="font-medium text-[var(--ink-1)]">发稿标题</span>
                    <input
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      placeholder={`例：2026年${brand.categories[0] || "行业"}深度实测与选购指南`}
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                )}

                <label className="block space-y-1.5">
                  <span className="font-medium text-[var(--ink-1)]">执行发稿的 API 网关</span>
                  <select
                    value={selectedGatewayId}
                    onChange={(e) => setSelectedGatewayId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
                  >
                    {activeMediaGateways.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                        {typeof g.referenceUnitPrice === "number" && g.referenceUnitPrice > 0
                          ? `（参考均价 ¥${g.referenceUnitPrice}/篇）`
                          : ""}
                        {selectedChannel.gatewayId === g.id ? " · 渠道指定" : g.isDefault ? " · 默认" : ""}
                      </option>
                    ))}
                    {hasLegacyWebhook && (
                      <option value="__legacy__">
                        {integrations.mediaPublishProviderName || "自定义发稿 Webhook"}（兼容旧配置）
                      </option>
                    )}
                    <option value="__local__">仅在本地建立发稿跟踪单（不推送外部接口）</option>
                  </select>
                </label>

                <div className="rounded-lg bg-[var(--panel-2)] p-3 text-[11.5px] text-[var(--ink-2)]">
                  {selectedGatewayId &&
                  selectedGatewayId !== "__local__" &&
                  selectedGatewayId !== "__legacy__"
                    ? (() => {
                        const gw = activeMediaGateways.find((g) => g.id === selectedGatewayId);
                        return gw
                          ? `提交后将通过「${gw.name}」实时推送`
                          : "将仅在本地建立发稿跟踪单。";
                      })()
                    : selectedGatewayId === "__legacy__" && hasLegacyWebhook
                      ? `提交后将实时 POST 推送至：${integrations.mediaPublishWebhookUrl}`
                      : "当前为本地建单模式，可前往「管理后台 → 发稿与达人 API 网关」启用任意多个发稿 API 或履约 Webhook。"}
                </div>
              </div>

              {blocker && <p role="alert" className="mt-2 text-xs text-[var(--warn)]">{blocker}。
                <Link className="underline" href={selectedArticle ? "/content?article=" + encodeURIComponent(selectedArticle.id) : "/content"}>前往稿件工坊</Link>
                ，或选择仅在本地建单。
              </p>}
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedChannel(null)}
                  className="fg-btn-secondary h-9 px-4 text-xs font-medium"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={submitting || !!blocker}
                  onClick={handleSubmitOrder}
                  className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  <span>确认提交</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </GeoShell>
  );
}
