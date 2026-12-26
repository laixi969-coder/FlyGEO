import Link from "next/link";
import type { diagnoseQuestions } from "@/lib/geo/opportunities";
import { reviewEntry } from "@/lib/geo/answerReview";

type Diagnosis = ReturnType<typeof diagnoseQuestions>[number];

export function RivalEvidence({ item }: { item: Diagnosis["rivalGaps"][number] }) {
  const { row, name, quote, reason, source, own, evidence, topic } = item;
  return (
    <div className="min-w-0 space-y-2 break-words border-l-2 border-[var(--accent)] pl-3">
      <p className="text-xs text-[var(--ink-2)]">
        {reviewEntry(row)} · {row.model} · {new Date(row.createdAt).toLocaleDateString("zh-CN")}
      </p>
      <p>
        <b>推荐了{name}</b>　{row.recommendation || "本品态度待核"}
        {topic && " · 原句涉及" + topic}
      </p>
      <blockquote className="whitespace-pre-wrap leading-6 text-[var(--ink-1)]">{quote}</blockquote>
      {reason && !quote.includes(reason) && <p>{reason}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        {own ? (
          <a className="text-[var(--accent)] underline" target="_blank" rel="noreferrer" href={own.url}>
            {evidence} ↗
          </a>
        ) : (
          <span>{evidence}</span>
        )}
        {source && (
          <a
            className="break-all text-[var(--accent)] underline"
            target="_blank"
            rel="noreferrer"
            href={source.url}
          >
            {source.provider ? "同答引用" : "同答网址"} · {new URL(source.url).hostname} ↗
          </a>
        )}
        <Link href={"/probes#answer-" + encodeURIComponent(row.id)} className="text-[var(--accent)]">
          核对完整回答 →
        </Link>
      </div>
    </div>
  );
}

export function RivalPriorities({ items }: { items: Diagnosis[] }) {
  const gaps = items.filter((d) => d.rivalGaps.length);
  return (
    <section className="fg-card p-5 text-sm">
      <h2 className="text-base font-semibold text-[var(--ink-1)]">哪些问题推荐了竞品，却没明确推荐我们？</h2>
      <p className="mt-2 text-xs leading-5 text-[var(--ink-2)]">
        只看启用问句，API 取各模型最新批次，官网和应用按会话计数，共 {gaps.length}{" "}
        题。先核对错误与负面说法，再补自然问法的证据。同答网址不能证明页面支持推荐理由。
      </p>
      {gaps.slice(0, 3).map((d) => (
        <article key={d.prompt.id} className="mt-4 space-y-3 border-t border-[var(--border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="min-w-0 break-words font-semibold">{d.prompt.text}</h3>
            <Link className="text-[var(--accent)]" href={"/actions?prompt=" + encodeURIComponent(d.prompt.id)}>
              核对证据并排期 →
            </Link>
          </div>
          <RivalEvidence item={d.rivalGaps[0]} />
          <p className="break-words leading-6 text-[var(--ink-2)]">{d.action.reason}</p>
        </article>
      ))}
      {gaps.length > 3 && (
        <Link href="/actions?scope=rivals" className="mt-4 block text-[var(--accent)]">
          查看全部 {gaps.length} 题 →
        </Link>
      )}
      {!gaps.length && <p className="mt-3 text-[var(--ink-2)]">暂无符合条件的回答。请先确认追踪名单和实测覆盖。</p>}
    </section>
  );
}
