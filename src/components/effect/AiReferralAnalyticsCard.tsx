"use client";

import { productFetch } from "@/lib/business/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Check, Copy, RefreshCw, Send } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import { referralSnippet } from "@/lib/geo/referrals";
import { ReferralOutcomes } from "./ReferralOutcomes";
import type { outcomeStats, referralStats } from "@/lib/business/referrals";

export function AiReferralAnalyticsCard() {
  const { brands, activeBrandId } = useGeoStore();
  const brand = brands.find(b => b.id === activeBrandId) || brands[0];
  const brandId = brand?.id;
  const [month, setMonth] = useState("");
  const [data, setData] = useState<ReturnType<typeof referralStats> & {brandId: string; outcomes: ReturnType<typeof outcomeStats>}>();
  const [failure, setFailure] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusNote, setStatusNote] = useState("");
  const generation = useRef(0);
  const syncFromServer = useCallback(async () => {
    if (!brandId) return;
    const ticket = ++generation.current;
    setSyncing(true);
    setFailure(false);
    setStatusNote("");
    try {
      const query = new URLSearchParams({brandId, month});
      const res = await productFetch("/api/geo/referral?" + query, { cache: "no-store" });
      const response = await res.json();
      if (!res.ok || !response.ok) throw new Error();
      if (ticket === generation.current) setData({ ...response, brandId });
    } catch {
      if (ticket === generation.current) setFailure(true);
    } finally {
      if (ticket === generation.current) setSyncing(false);
    }
  }, [brandId, month]);

  useEffect(() => {
    void syncFromServer();
    return () => { generation.current++; };
  }, [syncFromServer]);

  if (!brand) return null;
  const current = data?.brandId === brandId && data?.month === month && !failure ? data : undefined;
  const trackingId = current?.trackingId;
  const snippet = trackingId ? referralSnippet(trackingId, window.location.origin) : "";
  const stats = {
    engineRows: current?.byEngine ?? [],
    landingRows: current?.byLanding.slice(0, 6) ?? [],
    total: current?.total ?? 0, last7d: current?.last7d ?? 0,
    topEngine: current?.byEngine[0]?.engine || "—",
    topLanding: current?.byLanding[0]?.path || "—",
  };
  const handleTestBeacon = async () => {
    const ticket = generation.current;
    setSimulating(true);
    setStatusNote("");
    try {
      const res = await productFetch("/api/geo/referral", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId: trackingId, test: true, referrer: "https://chat.deepseek.com/", landingPath: "/test" }),
      });
      const response = await res.json();
      if (!res.ok || !response.test) throw new Error();
      if (ticket === generation.current) setStatusNote("上报接口已识别测试数据。本次不保存、不计入报表。");
    } catch {
      if (ticket === generation.current) setStatusNote("测试上报失败，请检查网络或稍后重试。");
    } finally { setSimulating(false); }
  };

  const maxEngineCount = Math.max(1, stats.engineRows[0]?.count || 1);

  return (
    <section className="fg-card space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.7} />
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">
              AI 引流事件与落地页
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[var(--ink-3)]">
            按北京时间统计访问，带访问编号的重复上报只计一次。不同访问可能来自同一访客，旧版无编号上报无法去重。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs">月份 <input type="month" className="fg-input" value={month} onChange={e => setMonth(e.target.value)} /></label>
          {month && <button className="text-xs underline" onClick={() => setMonth("")}>查看累计</button>}
          <button
            type="button"
            disabled={simulating || !trackingId}
            onClick={handleTestBeacon}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-50"
          >
            <Send className="h-3 w-3 text-[var(--accent)]" />
            <span>测试上报（不计数）</span>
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

      {failure && <p role="alert">统计读取失败，请刷新重试。上报数据以服务端记录为准。</p>}
      {!current && !failure && <p role="status">正在读取事件统计…</p>}
      {current && <>
      {current.legacy > 0 && <p className="text-xs">另有 {current.legacy} 条历史记录无法区分测试与访问，未计入统计。</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">{month ? "当月" : "累计"} AI 引流事件</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[var(--ink-1)] tabular-nums">
            {stats.total}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">{month ? "当月来源数" : "近 7 日事件"}</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[var(--accent)] tabular-nums">
            {month ? stats.engineRows.length : stats.last7d}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">主力引流 AI 引擎</div>
          <div className="mt-1 truncate text-base font-semibold text-[var(--up)]">
            {stats.topEngine}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3.5">
          <div className="text-[11px] text-[var(--ink-3)]">访问事件最多的落地页</div>
          <div className="mt-1 truncate font-mono text-xs font-semibold text-[var(--ink-1)]">
            {stats.topLanding}
          </div>
        </div>
      </div>

      {current.outcomes && <ReferralOutcomes key={brandId + "/" + month} brandId={brand.id}
        month={month} stats={current.outcomes} refresh={syncFromServer} />}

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
          <div className="font-semibold text-[var(--ink-1)]">落地页访问事件</div>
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
                    {l.count} 次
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
            官网访问代码 · 取得授权后部署至 &lt;head&gt;，更新旧版后可按访问编号关联
          </span>
          <button
            type="button"
            onClick={async () => {
              try { await navigator.clipboard.writeText(snippet); }
              catch { setStatusNote("未能写入剪贴板，请手动复制下方代码。"); return; }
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
      </>}
    </section>
  );
}
