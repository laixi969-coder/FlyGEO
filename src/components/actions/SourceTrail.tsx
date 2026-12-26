"use client";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { sourceChannel, tracePages } from "@/lib/geo/opportunities";
import { csvCell } from "@/lib/geo/exportText";
import type { MonitorPrompt, ProbeResult } from "@/types/geo";

export function SourceTrail({ rows, prompts }: { rows: ProbeResult[]; prompts: MonitorPrompt[] }) {
  const params = useSearchParams();
  const [question, setQuestion] = useState(prompts.find((p) => p.id === params.get("prompt"))?.text ?? "");
  const [rival, setRival] = useState("");
  const [model, setModel] = useState("");
  const [mode, setMode] = useState("全部链接");
  const [limit, setLimit] = useState(10);
  const targets = useMemo(
    () =>
      tracePages(
        rows
          .filter(
            (p) =>
              (!question || p.promptText === question) &&
              (!rival || p.competitorsMentioned.includes(rival)) &&
              (!model || model === p.model) &&
              (mode !== "竞品出现而本品缺席" || (!p.mentioned && p.competitorsMentioned.length)),
          )
          .map((p) => (mode === "仅服务商引用" ? { ...p, citations: [] } : p)),
      ),
    [rows, question, rival, model, mode],
  );
  const select = (label: string, value: string, values: string[], set: (s: string) => void) => (
    <select
      aria-label={label}
      className="h-9 max-w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2"
      value={value}
      onChange={(e) => {
        set(e.target.value);
        setLimit(10);
      }}
    >
      <option value="">{label}</option>
      {[...new Set([value, ...values].filter(Boolean))].map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
  function download() {
    const lines = [
      ["页面", "证据类型", "竞品同现", "本品提及", "问句", "引擎", "模型", "取样渠道", "时间", "回答编号"],
      ...targets.flatMap((t) =>
        t.hits.map(({ row: r, provider, url }) => [
          url,
          provider ? "服务商引用" : "回答链接",
          r.competitorsMentioned.join("、"),
          r.mentioned ? "是" : "否",
          r.promptText,
          r.engineName,
          r.model,
          r.providerMode === "demo" ? "演示" : (r.observationChannel ?? "未知"),
          r.createdAt,
          r.id,
        ]),
      ),
    ];
    const blob = new Blob(["\uFEFF", lines.map((l) => l.map(csvCell).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "FlyGEO-信源追踪.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <section className="fg-card p-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-medium">
          竞品信源追踪 · {targets.length} 个页面 {rows[0]?.providerMode === "demo" && "（演示）"}
        </h2>
        <button disabled={!targets.length} className="text-[var(--accent)] disabled:opacity-50" onClick={download}>
          导出筛选明细 CSV ↓
        </button>
      </div>
      <p className="mt-1 leading-5 text-[var(--ink-3)]">
        按已保留的历史回答追踪具体页面，每条回答内同页只记一次。竞品与链接同现，不能证明该页面提及竞品或促成推荐。
      </p>
      <div className="my-4 grid gap-2 sm:grid-cols-3">
        {select(
          "全部竞品",
          rival,
          rows.flatMap((p) => p.competitorsMentioned),
          setRival,
        )}
        {select(
          "全部模型",
          model,
          rows.map((r) => r.model),
          setModel,
        )}
        {select(
          "全部问句",
          question,
          rows.map((r) => r.promptText),
          setQuestion,
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {["全部链接", "仅服务商引用", "竞品出现而本品缺席"].map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => {
              setMode(m);
              setLimit(10);
            }}
            className="rounded px-2.5 py-1.5 aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)]"
          >
            {m}
          </button>
        ))}
      </div>
      {!targets.length && (
        <p className="py-8 text-center text-[var(--ink-3)]">
          当前条件没有信源记录。可放宽筛选或补测带引用的模型。
        </p>
      )}
      <div className="mt-3 divide-y divide-[var(--border)]">
        {targets.slice(0, limit).map((t) => (
          <details className="py-3" key={t.key}>
            <summary className="cursor-pointer leading-6">
              <span className="break-all font-medium">{t.key}</span>
              <div className="flex flex-wrap gap-x-5 text-[var(--ink-2)]">
                <span>
                  {t.hits.length} 条回答 · 服务商引用 {t.providers} 条
                </span>
                <span className={t.gaps ? "text-[var(--warn)]" : ""}>竞品出现但本品缺席 {t.gaps} 条</span>
                <span>{t.rivals.join("、") || "未识别竞品"}</span>
                <span className="text-[var(--accent)]">展开原话与链接</span>
              </div>
            </summary>
            {t.hits.map(({ row: r, provider, url }) => (
              <div className="mt-3 space-y-2 break-words bg-[var(--panel-2)] p-3 leading-5" key={r.id}>
                <p className="font-medium">{r.promptText}</p>
                <p>
                  {r.engineName} · {r.model} · {new Date(r.createdAt).toLocaleString()} ·{" "}
                  {r.observationChannel === "official_app" ? "官方应用补录" : r.observationChannel === "official_web" ? "官网补录" : provider ? "服务商引用" : "回答链接"} ·{" "}
                  {r.mentioned ? "已提及本品" : "未提及本品"} · 竞品 {r.competitorsMentioned.join("、") || "无"}
                </p>
                <p className="max-h-48 overflow-auto whitespace-pre-wrap">{r.answerText}</p>
                <div className="flex flex-wrap gap-5 text-[var(--accent)]">
                  <a href={url} rel="noopener noreferrer" target="_blank">
                    核对原始页面 ↗
                  </a>
                  <Link
                    href={
                      "/content?" +
                      new URLSearchParams({
                        prompt: r.promptText,
                        platform: sourceChannel(new URL(t.key).hostname),
                      })
                    }
                  >
                    围绕该问句撰稿 →
                  </Link>
                </div>
              </div>
            ))}
          </details>
        ))}
      </div>
      {targets.length > limit && (
        <button onClick={() => setLimit(limit + 10)} className="text-[var(--accent)]">
          查看更多页面
        </button>
      )}
    </section>
  );
}
