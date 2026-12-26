"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  consensus,
  labels,
  parseBallots,
  reviewError,
  reviewSamples,
  scoreReviews,
  type Ballots,
  type Label,
  type Role,
} from "@/lib/geo/answerReview";
import { csvCell, downloadBlob } from "@/lib/geo/exportText";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandProfile, ProbeResult } from "@/types/geo";

type Props = { brand: BrandProfile; probes: ProbeResult[] };
const roles = { first: "盲标 A", second: "盲标 B", decision: "分歧仲裁", scores: "误判与漏判" } as const;

export function BlindReview(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="fg-card peer p-5 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold text-[var(--ink-1)]">
        推荐判断准吗？　双人盲标与错例复核
      </summary>
      {open && <ReviewQueue {...props} />}
    </details>
  );
}

function ReviewQueue({ brand, probes }: Props) {
  const samples = useMemo(() => reviewSamples(brand, probes), [brand, probes]);
  const storage = JSON.stringify([useGeoStore.persist.getOptions().name, "blind-v1", brand.id]);
  const [book, setBook] = useState<Ballots>({});
  const [role, setRole] = useState<keyof typeof roles>("first");
  const [entry, setEntry] = useState("");
  const [language, setLanguage] = useState("");
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    function load() {
      try {
        setBook(parseBallots(localStorage.getItem(storage)));
      } catch {
        setError("本机盲标记录不可读，已暂停写入。请检查浏览器存储。");
      }
    }
    load();
    const onStorage = (e: StorageEvent) => {
      if (e.key === storage) load();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storage]);
  if (!samples.length)
    return (
      <p className="mt-3">
        暂无可标注的实测回答。演示和渠道不明的样本不计入。
        <Link href="/probes" className="text-[var(--accent)]">
          前往监测 →
        </Link>
      </p>
    );
  const selected = samples.filter((s) => (!entry || s.entry === entry) && (!language || s.language === language));
  const summary = scoreReviews(selected, book);
  const queue = selected.filter((s) => {
    const v = book[s.key];
    if (role === "scores") return false;
    if (role === "decision") return v?.first && v.second && v.first !== v.second && Boolean(v.decision) === editing;
    return Boolean(v?.[role]) === editing;
  });
  const current = queue.length ? queue[offset % queue.length] : undefined;
  const mistakes =
    role === "scores"
      ? selected.filter((s) => {
          const expected = consensus(book[s.key]);
          return expected && expected !== "待判断" && expected !== s.prediction;
        })
      : [];
  const columns = [
    "取样入口",
    "推测语言",
    "实测",
    "可评",
    "未双标",
    "待仲裁",
    "人工待核",
    "提及误判",
    "提及漏判",
    "推荐误判",
    "推荐漏判",
    "态度不一致总数",
  ];
  function exportCounts() {
    const data = [
      columns,
      ...summary.map((g) => [
        g.entry,
        g.language,
        g.total,
        g.scored,
        g.pending,
        g.disputes,
        g.skipped,
        g.mentionFP,
        g.mentionFN,
        g.recommendationFP,
        g.recommendationFN,
        g.different,
      ]),
    ];
    downloadBlob(
      "\uFEFF" + data.map((row) => row.map(csvCell).join(",")).join("\r\n"),
      "推荐盲标统计.csv",
      "text/csv;charset=utf-8",
    );
  }
  function save(k: Role, label: Label) {
    if (!current) return;
    try {
      const fresh = parseBallots(localStorage.getItem(storage));
      const key = current.key;
      if (JSON.stringify(fresh[key]) !== JSON.stringify(book[key])) {
        setBook(fresh);
        setError("该回答在其他标签页有更新，已重新读取。请核对后再标注。");
        return;
      }
      const next = { ...fresh[key], [k]: label };
      if (k !== "decision" && fresh[key]?.[k] !== label) delete next.decision;
      fresh[key] = next;
      localStorage.setItem(storage, JSON.stringify(fresh));
      setBook(fresh);
      setError("");
      if (editing) setOffset(offset + 1);
    } catch {
      setError("标注未保存。请检查本机存储后重试。");
    }
  }
  return (
    <div className="mt-4 space-y-4 text-[var(--ink-2)]">
      <p className="text-xs leading-5">
        请两位同事在本机分别完成 A、B 轮。独立阅读原文，判断对「{brand.name}
        」的态度。仅在本机保存标记，角色由操作人选择，未核验身份。不会改写正式核验或客户报表。
      </p>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(roles) as (keyof typeof roles)[]).map((k) => (
          <button
            key={k}
            aria-pressed={role === k}
            className="rounded-md border border-[var(--border)] px-3 py-2 aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)]"
            onClick={() => {
              setRole(k);
              setOffset(0);
              setEditing(false);
            }}
          >
            {roles[k]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <select
          className="max-w-full rounded border border-[var(--border)] p-2"
          aria-label="盲标入口"
          value={entry}
          onChange={(e) => {
            setEntry(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">全部入口</option>
          {[...new Set(samples.map((s) => s.entry))].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          className="rounded border border-[var(--border)] p-2"
          aria-label="回答语言"
          value={language}
          onChange={(e) => {
            setLanguage(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">全部语言（自动识别）</option>
          {[...new Set(samples.map((s) => s.language))].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        {role !== "scores" && (
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={editing}
              onChange={(e) => {
                setEditing(e.target.checked);
                setOffset(0);
              }}
            />
            修改本轮已标样本
          </label>
        )}
      </div>
      {error && (
        <p role="alert" className="text-[var(--down)]">
          {error}
        </p>
      )}
      {role === "scores" ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b>
              已评 {summary.reduce((n, g) => n + g.scored, 0)} / {selected.length} 份 · 与当前规则不一致{" "}
              {mistakes.length} 份
            </b>
            <button disabled={!summary.length} className="text-[var(--accent)]" onClick={exportCounts}>
              导出汇总 CSV
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
              <thead>
                <tr>
                  {["入口与语言", "可评 / 总数", "待双标", "待仲裁", "待判断", "提及误 / 漏", "推荐误 / 漏"].map(
                    (t) => (
                      <th className="px-2 py-3 first:text-left" key={t}>
                        {t}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {summary.map((g) => (
                  <tr key={JSON.stringify([g.entry, g.language])} className="border-t border-[var(--border)]">
                    <th className="px-2 py-3 text-left font-medium">
                      {g.entry} · {g.language}
                    </th>
                    <td>
                      {g.scored} / {g.total}
                    </td>
                    <td>{g.pending}</td>
                    <td>{g.disputes}</td>
                    <td>{g.skipped}</td>
                    <td>{g.scored ? g.mentionFP + " / " + g.mentionFN : "—"}</td>
                    <td>{g.scored ? g.recommendationFP + " / " + g.recommendationFN : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs leading-5">
            双人一致或已仲裁且可判定才计入。误判指机器判有、人工判无，漏判相反。机器待判断不算明确推荐。提及与推荐分别计数，可能重叠。仅说明已评样本，语言按原文推测。
          </p>
          {mistakes.map((s) => (
            <details key={s.key} className="break-words border-t border-[var(--border)] pt-3">
              <summary className="cursor-pointer">
                {reviewError(consensus(book[s.key])!, s.prediction)} · {s.entry} · {s.row.promptText}
              </summary>
              <p className="my-2">
                机器 {s.prediction} · A {book[s.key].first} · B {book[s.key].second} · 人工结论{" "}
                {consensus(book[s.key])}
              </p>
              <p className="whitespace-pre-wrap">{s.row.answerText}</p>
              <Link className="text-[var(--accent)]" href={"/probes#answer-" + encodeURIComponent(s.row.id)}>
                去正式核验 →
              </Link>
            </details>
          ))}
        </>
      ) : !current ? (
        <p role="status">当前筛选下没有{editing ? "已标注" : "待处理"}的样本。</p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span role="status">
              {roles[role]} · {editing ? "已标" : "待处理"} {queue.length} 份
            </span>
            {queue.length > 1 && (
              <button className="text-[var(--accent)]" onClick={() => setOffset(offset + 1)}>
                换一条
              </button>
            )}
          </div>
          <h3 className="break-words font-semibold">{current.row.promptText}</h3>
          <p
            key={current.key}
            className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--panel-2)] p-4 leading-6"
          >
            {current.row.answerText}
          </p>
          {role === "decision" && (
            <p>
              A · {book[current.key].first}　B · {book[current.key].second}。请核对原文后选择最终结论。
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {labels.map((label) => (
              <button
                key={label}
                aria-pressed={book[current.key]?.[role] === label}
                className="rounded-lg border border-[var(--border)] px-3 py-2.5 hover:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)]"
                onClick={() => save(role, label)}
              >
                {label === "提及" ? "提及未推荐" : label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
