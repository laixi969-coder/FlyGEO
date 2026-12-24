import { explicitRecommendation } from "@/lib/geo/questionProgress";
import type { BrandProfile,ArticleVerification, GeoArticle, ProbeResult } from "@/types/geo";
import { checkpoints, matchLabel } from "@/lib/geo/verification";
import { safeLink } from "@/lib/geo/sourceLinks";

function Evidence({ brand,item, probes }: {brand:BrandProfile; item: ArticleVerification; probes: ProbeResult[] }) {
  const e = item.evidence;
  if (!e)
    return (
      <p className="mt-2 text-[var(--warn)]">
        旧版记录 · {new Date(item.verifiedAt).toLocaleString()} · 引用证据待核
      </p>
    );
  const results = probes.filter(
    (p) => p.roundId === e.afterRound && e.samples.some((s) => s.probeId === p.id),
  );
  const previous = probes.filter(
    (p) =>
      p.roundId === e.beforeRound && p.promptText === results[0]?.promptText && p.providerMode === "live",
  );
  const count = (rows: ProbeResult[]) =>
    rows.filter((p) => explicitRecommendation(p, brand)).length + " / " + rows.length;
  return (
    <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3 leading-5">
      <div className="flex flex-wrap justify-between gap-2">
        <b className={e.kind === "provider" ? "text-[var(--up)]" : ""}>
          {matchLabel[e.kind]} · {e.samples.filter((s) => s.kind === "provider").length}/{e.samples.length}{" "}
          条有同页引用
        </b>
        <span className="text-[var(--ink-3)]">
          {e.revision && "第 " + e.revision + " 版 · "}{new Date(item.verifiedAt).toLocaleString()} · 失败 {e.failed} 条
        </span>
      </div>
      <p>
        明确推荐 · {!e.reason && previous.length > 0 ? count(previous) + " → " : ""}
        {results.length === e.samples.length && results.length ? count(results) : "原文不全，待核对"} ·
        以人工判定或原话为准
      </p>
      {e.targetUrl && <p className="break-all text-[var(--ink-3)]">登记页面 · {e.targetUrl}</p>}
      <p>
        {e.reason ? "不可比 · " + e.reason + "。本次" : "登记前 → 本次 · "}
        提及率 {e.beforeRate !== undefined && e.beforeRate + "% → "}
        {e.afterRate}% · 最佳位次{" "}
        {!e.reason && (item.beforeRank ? "#" + item.beforeRank : "无明确位次") + " → "}
        {item.afterRank ? "#" + item.afterRank : "无明确位次"}
      </p>
      {!e.reason && <p className="text-[var(--ink-3)]">{item.note}</p>}
      {e.samples.map((s) => {
        const p = results.find((r) => r.id === s.probeId);
        const url = safeLink(s.url);
        return (
          <details key={s.probeId}>
            <summary className="cursor-pointer text-[var(--accent)]">
              {s.engine} · {s.model} · {s.mentioned ? "提及" : "未提及"} · {matchLabel[s.kind]}
            </summary>
            {url && (
              <a className="break-all underline" href={url.href} target="_blank" rel="noopener noreferrer">
                {url.href} ↗
              </a>
            )}
            <p className="my-1 break-all text-[var(--ink-3)]">
              样本 {s.probeId} · 轮次 {e.afterRound}
            </p>
            <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words">
              {p?.answerText || "工作区中已无该样本原文"}
            </p>
          </details>
        );
      })}
    </div>
  );
}

export function VerificationEvidence({
  brand,article,
  probes,
  now,
}: {
  brand: BrandProfile;
  article: GeoArticle;
  probes: ProbeResult[];
  now: number;
}) {
  const history = article.verificationHistory ?? [];
  return (
    <>
      {article.linkRecordedAt ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[var(--ink-2)]">
          <span>自链接登记起</span>
          {checkpoints(article, now).map((c) => (
            <span className={c.due ? "font-medium text-[var(--warn)]" : ""} key={c.day}>
              第 {c.day} 天 ·{" "}
              {c.done ? "已测可比" : c.attempted ? (c.due ? "已测不可比，可补测" : "已测不可比，窗口已过") : c.due ? "待复测" : c.missed ? "错过" : new Date(c.at).toLocaleDateString()}
            </span>
          ))}
        </div>
      ) : (
        article.publishedUrl && (
          <p className="mt-2 text-[var(--ink-3)]">旧稿未记录登记时间。重新保存链接可从现在开始排期。</p>
        )
      )}
      {article.verification && <Evidence brand={brand} item={article.verification} probes={probes} />}
      {!article.verification && article.status === "indexed" && (
        <p className="mt-2">人工或历史标记 · 同页引用待核</p>
      )}
      {history.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer">历史复测（{history.length}）</summary>
          {[...history].reverse().map((v, i) => (
            <Evidence key={i} brand={brand} item={v} probes={probes} />
          ))}
        </details>
      )}
    </>
  );
}
