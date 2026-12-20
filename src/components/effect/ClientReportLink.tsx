"use client";

import { useEffect, useMemo, useState } from "react";
import {
  lookupReport,
  reportError,
  reportLinks,
  shareEvent,
  syncReport,
  manageLink,
} from "@/lib/geo/syncClientReport";
import { coverageTotals, forDelivery, makeClientReport, type ReportHandle } from "@/lib/geo/clientReport";
import { useGeoStore } from "@/store/useGeoStore";

export function ClientReportLink({ brandId }: { brandId: string }) {
  const { brands, prompts, probes } = useGeoStore();
  const [links, setLinks] = useState<ReportHandle[]>([]);
  const [busy, setBusy] = useState(true),
    [message, setMessage] = useState("");
  const [mode, setMode] = useState("fixed"),
    [days, setDays] = useState(30);
  const [issuer, setIssuer] = useState(""),
    [originals, setOriginals] = useState(false),
    [notes, setNotes] = useState(false),
    [conversations, setConversations] = useState(false);
  const [preview, setPreview] = useState(false);
  const activeBrand = brands.find((b) => b.id === brandId);
  const raw = useMemo(
    () =>
      activeBrand
        ? makeClientReport(activeBrand, prompts, probes)
        : { brand: "", questions: [] },
    [activeBrand, prompts, probes],
  );
  const options = { issuer, originals, notes, conversations: originals && conversations };
  const delivery = useMemo(() => forDelivery(raw, options), [raw, issuer, originals, notes, conversations]);
  const { answered, target } = coverageTotals(raw.questions);
  const live = links.some((l) => l.mode === "live");
  useEffect(() => {
    let mounted = true;
    const update = () => {
      if (mounted) {
        setLinks(reportLinks(brandId));
        setMessage(reportError(brandId));
      }
    };
    const event = (e: Event) => {
      if ((e as CustomEvent).detail === brandId) update();
    };
    window.addEventListener(shareEvent, event);
    lookupReport(brandId, true)
      .then(update)
      .catch((e) => {
        if (mounted) setMessage(e.message);
      })
      .finally(() => {
        if (mounted) setBusy(false);
      });
    return () => {
      mounted = false;
      window.removeEventListener(shareEvent, event);
    };
  }, [brandId]);
  async function run(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
      setMessage(success);
      setPreview(false);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "操作失败，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="client-report-link" className="fg-card space-y-4 p-5 text-sm">
      <h2 className="text-lg font-semibold">客户监测报表</h2>
      <p>
        固定版保留交付当天的数据。实时版会在本工作台改动时同步题库和实测。持有链接的人均可查看，链接由当前浏览器管理。
      </p>
      <div className="flex flex-wrap items-center gap-4" onChange={() => setPreview(false)}>
        <label>
          版本{" "}
          <select className="fg-input" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="fixed">固定快照</option>
            <option value="live">实时看板</option>
          </select>
        </label>
        <label>
          有效期{" "}
          <select className="fg-input" value={days} onChange={(e) => setDays(+e.target.value)}>
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                {n} 天
              </option>
            ))}
          </select>
        </label>
        <label>
          出品方{" "}
          <input
            className="fg-input"
            maxLength={60}
            value={issuer}
            placeholder="默认 FlyGEO"
            onChange={(e) => setIssuer(e.target.value)}
          />
        </label>
        <label>
          <input type="checkbox" checked={originals} onChange={(e) => setOriginals(e.target.checked)} />{" "}
          回答原文和来源
        </label>
        <label>
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> 人工核验备注
        </label>
        {originals && (
          <label>
            <input
              type="checkbox"
              checked={conversations}
              onChange={(e) => setConversations(e.target.checked)}
            />{" "}
            官方会话链接
          </label>
        )}
      </div>
      <p className="text-[var(--ink-2)]">
        包含全部问法（含未启用题）、关键词、取样时间、模型、提及与核验结论。仅收录国内平台实测。
        {mode === "live" && "授权范围也适用于后续新增数据。"}
        {!answered && "暂无已启用题目的实测数据，分享范围仅供核对。"}
      </p>
      {preview && (
        <div className="space-y-2 rounded-lg bg-[var(--panel-2)] p-4">
          <b>
            {issuer.trim() || "FlyGEO"} · {raw.brand} · {new Date().toLocaleDateString("zh-CN")}
          </b>
          <p>
            {raw.questions.length} 道问题 · 已测 {answered} / {target} 个启用问题与平台组合 · {days} 天后失效
          </p>
          <div className="max-h-64 overflow-y-auto break-words">
            {delivery.questions.map((q) => (
              <details key={q.text}>
                <summary className="cursor-pointer py-1">
                  {q.text} · {q.enabled ? "启用" : "候选"} · {q.samples.length} 份回答
                </summary>
                <p>
                  {q.core}　{q.longTail}　{q.intent}
                </p>
                {q.samples.map((s, i) => (
                  <p className="whitespace-pre-wrap border-t border-[var(--border)] py-2" key={i}>
                    {[
                      s.platform,
                      s.model,
                      s.date,
                      s.mentioned ? "提及" : "未提及",
                      s.answer,
                      s.review?.note,
                      s.conversation,
                      ...s.links,
                      ...s.providerLinks,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ))}
              </details>
            ))}
          </div>
        </div>
      )}
      {mode === "live" && live ? (
        <p>已有实时链接。如需更改授权，请先撤销旧链接。</p>
      ) : preview ? (
        <button
          className="fg-btn-primary px-4 py-2"
          disabled={busy}
          onClick={() =>
            run(
              () => manageLink(brandId, { action: "create", mode, days, ...options, data: delivery }),
              "已创建客户链接，尚未发送。",
            )
          }
        >
          确认创建{mode === "live" ? "实时看板" : "固定快照"}
        </button>
      ) : (
        <button
          className="fg-btn-secondary px-4 py-2"
          disabled={busy || !raw.questions.length}
          onClick={() => setPreview(true)}
        >
          预览分享内容
        </button>
      )}
      {!raw.questions.length && <p>先在题库添加监测问题，再创建分享。</p>}
      {links.map((r) => {
        const url = r.url || "/client-report/" + r.id;
        return (
          <div key={r.id} className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-3">
            <div className="grow">
              <b>
                {r.mode === "fixed" ? "固定快照" : "实时看板"} · 第 {r.revision} 版
              </b>
              　{new Date(r.date).toLocaleString("zh-CN")}
              <p className="text-xs text-[var(--ink-2)]">
                {r.expires ? new Date(r.expires).toLocaleDateString("zh-CN") + " 到期" : "旧链接 · 长期有效"}{" "}
                · {r.options?.originals === false ? "隐藏原文" : "含原文"} · {r.opens ?? 0} 个外部浏览器打开 ·{" "}
                {r.evidence ?? 0} 个查看证据
              </p>
            </div>
            <a className="text-[var(--accent)]" target="_blank" rel="noreferrer" href={url}>
              打开报表 ↗
            </a>
            <button
              disabled={busy}
              onClick={async () => {
                const href = new URL(url, location.origin).href;
                try {
                  await navigator.clipboard.writeText(href);
                  setMessage("已复制客户链接");
                } catch {
                  setMessage(href);
                }
              }}
            >
              复制链接
            </button>
            {r.mode === "live" && (
              <button disabled={busy} onClick={() => run(() => syncReport(brandId), "实时看板已同步。")}>
                同步最新实测
              </button>
            )}
            <button
              className="text-[var(--down)]"
              disabled={busy}
              onClick={() => {
                if (confirm("撤销后此链接及所有历史版本都无法继续访问。已下载的文件不受影响。"))
                  void run(() => manageLink(brandId, { action: "revoke", id: r.id }), "链接已撤销。");
              }}
            >
              撤销
            </button>
          </div>
        );
      })}
      {links.length > 0 && (
        <button
          className="text-[var(--accent)]"
          disabled={busy}
          onClick={() => run(() => lookupReport(brandId, true), "已刷新有效链接。")}
        >
          刷新有效链接与访问统计
        </button>
      )}
      {message && (
        <p className="break-all" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
