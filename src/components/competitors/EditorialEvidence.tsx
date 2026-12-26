"use client";
import Link from "next/link";
import { useState } from "react";
import type { editorialEvidence } from "@/lib/geo/opportunities";
import { reviewEntry } from "@/lib/geo/answerReview";

type Entries = ReturnType<typeof editorialEvidence>;

export function EditorialEvidence({
  entries,
  selection,
  onSelect,
}: {
  entries: Entries;
  selection: string;
  onSelect: (value: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const entry = entries[index] ?? entries[0];
  if (!entry) return null;
  const { row, name, quote, attitude, reason, context, tracked, citation, check } = entry;
  const marked = row.humanReview?.verdict === "incorrect_info";
  return (
    <section
      aria-label="同题推荐依据"
      className="min-w-0 space-y-2 border-y border-[var(--border-strong)] py-3 text-xs leading-5 text-[var(--ink-2)] [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-[var(--ink-1)]">同题回答里的推荐依据</h3>
        <span>共 {entries.length} 条线索</span>
      </div>
      {entries.length > 1 && (
        <select
          aria-label="选择同题回答线索"
          value={entries[index] ? index : 0}
          className="min-h-10 w-full min-w-0 max-w-full rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2"
          onChange={(event) => setIndex(Number(event.target.value))}
        >
          {entries.map((item, i) => (
            <option key={i} value={i}>
              {i + 1}. {item.name} · {item.attitude} · {reviewEntry(item.row)}
            </option>
          ))}
        </select>
      )}
      <p>
        <b>
          {name} · {attitude}
        </b>
        　{tracked ? "已跟踪竞品" : "候选工具，未确认竞品"}
      </p>
      <p>
        {reviewEntry(row)} · {new Date(row.createdAt).toLocaleDateString("zh-CN")} · {citation}
      </p>
      <blockquote className="space-y-1 whitespace-pre-wrap border-l-2 border-[var(--accent)] pl-3 text-[var(--ink-1)]">
        {context && <p>{context}</p>}
        <p className="line-clamp-5">{quote}</p>
        {reason && !quote.includes(reason) && <p className="line-clamp-3">{reason}</p>}
      </blockquote>
      <Link
        className="inline-block py-1 text-[var(--accent)] underline"
        href={"/probes#answer-" + encodeURIComponent(row.id)}
      >
        核对完整回答与来源 ↗
      </Link>
      {marked ? (
        <p className="text-[var(--down)]">这份回答已人工标错，先核对事实。</p>
      ) : check ? (
        <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md bg-[var(--panel-2)] p-2">
          <input
            className="mt-1 shrink-0"
            type="checkbox"
            checked={selection === check}
            onChange={(e) => onSelect(e.target.checked ? check : "")}
          />
          <span>选作写作建议 · {check}</span>
        </label>
      ) : (
        <p>这条线索缺少明确的正向依据，不生成建议。</p>
      )}
      {selection && selection !== check && (
        <p>
          已选建议 · {selection}　
          <button type="button" className="text-[var(--accent)] underline" onClick={() => onSelect("")}>
            移除
          </button>
        </p>
      )}
      <p className="text-[var(--ink-3)]">仅传所选核查建议，原句留在本页。同答链接或引用不能证明推荐理由成立。</p>
    </section>
  );
}
