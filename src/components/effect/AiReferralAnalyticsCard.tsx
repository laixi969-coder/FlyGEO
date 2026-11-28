"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Check, Copy, RefreshCw, Send } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import type { AiReferralEvent } from "@/types/geo";

export function AiReferralAnalyticsCard() {
  const {
    brands,
    activeBrandId,
    aiReferralEvents,
    addAiReferralEvent,
    mergeAiReferralEvents,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const [origin, setOrigin] = useState("https://your-flygeo-domain.com");
  const [syncing, setSyncing] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
  }, []);

  const syncFromServer = useCallback(async () => {
    if (!brand) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/geo/referral?brandId=${encodeURIComponent(brand.id)}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.events)) {
        mergeAiReferralEvents(data.events as AiReferralEvent[]);
      }
    } catch {
      // ignore offline
    } finally {
      setSyncing(false);
    }
  }, [brand, mergeAiReferralEvents]);

  useEffect(() => {
    syncFromServer();
  }, [syncFromServer]);

  const brandEvents = useMemo(
    () => aiReferralEvents.filter((e) => e.brandId === brand?.id),
    [aiReferralEvents, brand?.id]
  );

  const stats = useMemo(() => {
    const now = Date.now();
    const last7d = brandEvents.filter(
      (e) => now - new Date(e.createdAt).getTime() <= 7 * 86400000
    ).length;

    const byEngine = new Map<string, number>();
    const byLanding = new Map<string, number>();
    for (const e of brandEvents) {
      byEngine.set(e.sourceEngine, (byEngine.get(e.sourceEngine) || 0) + 1);
      byLanding.set(e.landingPath, (byLanding.get(e.landingPath) || 0) + 1);
    }

    const engineRows = [...byEngine.entries()]
      .map(([engine, count]) => ({ engine, count }))
      .sort((a, b) => b.count - a.count);
    const landingRows = [...byLanding.entries()]
      .map(([path, count]) => ({ path, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    return {
      total: brandEvents.length,
      last7d,
      topEngine: engineRows[0]?.engine || "—",
      topLanding: landingRows[0]?.path || "—",
      engineRows,
      landingRows,
    };
  }, [brandEvents]);

  if (!brand) return null;

  const snippet = `<script>(function(){var r=document.referrer||"";var m=r.match(/(chatgpt\\.com|perplexity\\.ai|doubao\\.com|kimi\\.moonshot\\.cn|deepseek\\.com|yuanbao\\.tencent\\.com|tongyi\\.aliyun\\.com|yiyan\\.baidu\\.com|claude\\.ai|gemini\\.google\\.com|metaso\\.cn)/i);if(m){var p=JSON.stringify({brandId:"${brand.id}",referrer:r,landingPath:location.pathname});var u="${origin}/api/geo/referral";if(navigator.sendBeacon){navigator.sendBeacon(u,new Blob([p],{type:"application/json"}));}else{fetch(u,{method:"POST",headers:{"Content-Type":"application/json"},body:p,keepalive:true});}}})();</script>`;

  const handleTestBeacon = async () => {
    setSimulating(true);
    setStatusNote(null);
    const sampleReferrers = [
      { referrer: "https://chat.deepseek.com/", landingPath: "/products/flagship" },
      { referrer: "https://www.doubao.com/", landingPath: "/pricing" },
      { referrer: "https://kimi.moonshot.cn/", landingPath: "/cases" },
      { referrer: "https://yuanbao.tencent.com/", landingPath: "/faq" },
      { referrer: "https://www.perplexity.ai/", landingPath: "/compare" },
    ];
    const pick = sampleReferrers[Math.floor(Math.random() * sampleReferrers.length)];
    try {
      const res = await fetch("/api/geo/referral", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandId: brand.id,
          referrer: pick.referrer,
          landingPath: pick.landingPath,
        }),
      });
      const data = await res.json();
      if (data.ok && data.event) {
        addAiReferralEvent(data.event as AiReferralEvent);
        setStatusNote(
          `上报测试成功：已接收来自「${data.event.sourceEngine}」→ ${data.event.landingPath} 的真实 Beacon 访问事件`
        );
      }
    } catch {
      setStatusNote("测试上报失败，请确认服务端运行正常");
    } finally {
      setSimulating(false);
    }
  };

  const maxEngineCount = Math.max(1, stats.engineRows[0]?.count || 1);

  return (
    <section className="fg-card space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.7} />
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">
              AI 引流访客统计与归因看板（已接真实 Beacon 上报接口）
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[var(--ink-3)]">
            部署下方 1 行归因代码至官网后，自动上报来自 DeepSeek、豆包、Kimi、腾讯元宝、通义千问、ChatGPT、Perplexity 等 AI 引擎的真实点击访客与落地页
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={simulating}
            onClick={handleTestBeacon}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-50"
          >
            <Send className="h-3 w-3 text-[var(--accent)]" />
            <span>发送 1 次真实上报测试</span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={syncFromServer}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
            <span>刷新统计</span>
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="rounded-xl border border-[var(--up)]/25 bg-[var(--up-soft)] px-4 py-2.5 text-xs text-[var(--up)]">
          {statusNote}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">累计 AI 引流访客</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[var(--ink-1)] tabular-nums">
            {stats.total}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">近 7 日 AI 访客</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[var(--accent)] tabular-nums">
            {stats.last7d}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">主力引流 AI 引擎</div>
          <div className="mt-1 truncate text-base font-semibold text-[var(--up)]">
            {stats.topEngine}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">最高转化落地页</div>
          <div className="mt-1 truncate font-mono text-xs font-semibold text-[var(--ink-1)]">
            {stats.topLanding}
          </div>
        </div>
      </div>

      {/* Breakdown by Engine + Top Landing Pages */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-2.5 rounded-xl border border-[var(--border)] p-4 text-xs">
          <div className="font-semibold text-[var(--ink-1)]">按 AI 来源引擎分布</div>
          {stats.engineRows.length === 0 ? (
            <div className="py-4 text-center text-[var(--ink-3)]">暂无 AI 引流记录</div>
          ) : (
            <div className="space-y-2">
              {stats.engineRows.map((r) => (
                <div key={r.engine} className="space-y-1">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-medium text-[var(--ink-1)]">{r.engine}</span>
                    <span className="font-mono text-[var(--ink-2)] tabular-nums">
                      {r.count} 次（{Math.round((r.count / Math.max(1, stats.total)) * 100)}%）
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--panel-2)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${Math.max(6, Math.round((r.count / maxEngineCount) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2.5 rounded-xl border border-[var(--border)] p-4 text-xs">
          <div className="font-semibold text-[var(--ink-1)]">官网落地页 Top 榜与最近访问</div>
          {stats.landingRows.length === 0 ? (
            <div className="py-4 text-center text-[var(--ink-3)]">暂无落地页记录</div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {stats.landingRows.map((l) => (
                <div key={l.path} className="flex items-center justify-between py-2">
                  <span className="truncate font-mono text-[11.5px] text-[var(--ink-1)]">
                    {l.path}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] font-medium text-[var(--accent)] tabular-nums">
                    {l.count} 访客
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Embeddable 1-line Attribution Script */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[var(--ink-2)]">
            官网 1 行 AI 引流归因代码（支持跨域 CORS + sendBeacon，复制粘贴至官网 &lt;head&gt;）
          </span>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(snippet).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 2200);
            }}
            className="fg-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-[11px] font-medium"
          >
            {copied ? <Check className="h-3 w-3 text-[var(--up)]" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? "已复制代码" : "复制归因代码"}</span>
          </button>
        </div>
        <pre className="overflow-x-auto rounded-lg bg-[var(--ink-1)] p-3.5 font-mono text-[11px] leading-5 text-[var(--panel-2)]">
          {snippet}
        </pre>
      </div>
    </section>
  );
}
