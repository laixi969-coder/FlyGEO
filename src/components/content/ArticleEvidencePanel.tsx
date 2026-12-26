"use client";

import { useState } from "react";
import type { ArticleClaimEvidence, BrandProfile, GeoArticle } from "@/types/geo";
import { articleSentences, isEvidenceRow, type ArticleSentence } from "@/lib/geo/articleEvidence";
import { matchesFactValue } from "@/lib/geo/publication";
import { hasNumberReference } from "@/lib/geo/factNumbers";
import { safeLink } from "@/lib/geo/sourceLinks";
import { savedLocally } from "@/store/workspaceStorage";
import { useGeoStore } from "@/store/useGeoStore";

const field = "block mt-1 w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--panel)] p-2 text-xs text-[var(--ink-1)]";

export function ArticleEvidencePanel({ article, brand }: { article: GeoArticle; brand: BrandProfile }) {
  const [position, setPosition] = useState<number>();
  const [feedback, setFeedback] = useState("");
  const rows = articleSentences(article);
  const claims = rows.filter(r => r.kind);
  const pending = claims.filter(r => r.issue);
  const selected = rows.find(r => r.position === position) ?? pending[0] ?? claims[0] ?? rows[0];
  if (!selected) return null;
  return (
    <details className="min-w-0 rounded-xl border border-[var(--border)] p-3 text-xs leading-5">
      <summary className="cursor-pointer font-medium text-[var(--ink-1)]">
        逐句核对依据
        <span className={pending.length ? "ml-2 text-[var(--warn)]" : "ml-2 text-[var(--ink-3)]"}>
          {claims.length ? claims.length + " 条主张 · " + pending.length + " 条待核对" : "未识别高风险主张，可手动标记"}
        </span>
      </summary>
      <p className="mt-2 text-[var(--ink-3)]">价格、效果、比较和评价需核对原文与公开权限。规则会漏检，可选择任意句子补充。资料由编辑核实，随稿件保存和备份，不随稿发送给媒体。</p>
      <select className={field} aria-label="选择核对句子" value={selected.position} onChange={e => { setPosition(Number(e.target.value)); setFeedback(""); }}>
        {rows.map(r => <option key={r.position} value={r.position}>
          {r.position} · {r.issue || (r.kind ? "已登记" : "手动标记")} · {r.sentence.slice(0, 48)}
        </option>)}
      </select>
      <p className="my-2 break-words border-l-2 border-[var(--accent)] pl-3 text-sm leading-6">{selected.sentence}</p>
      <EvidenceForm key={selected.position + "-" + Boolean(selected.evidence)} row={selected} article={article} brand={brand} feedback={setFeedback} />
      {feedback && <p className="mt-1 text-[var(--ink-2)]" role="status">{feedback}</p>}
    </details>
  );
}

function EvidenceForm({ row, article, brand, feedback }: {
  row: ArticleSentence; article: GeoArticle; brand: BrandProfile; feedback: (message: string) => void;
}) {
  const revision = article.revision ?? 1;
  const [busy, setBusy] = useState(false);
  const text = row.sentence.replace(/[\s*]/g, "");
  const facts = (brand.factCard?.keyNumbers || []).filter(n => {
    if (!hasNumberReference(n)) return false;
    const label = n.label.replace(/\s/g, "");
    const at = text.indexOf(label);
    return at >= 0 && matchesFactValue(text.slice(at + label.length).replace(/^(?:[：:=]|为|是|约为)/, ""), n);
  });
  const suggestion = facts.length === 1 ? facts[0] : undefined;
  const evidence = row.evidence;
  const url = safeLink(evidence?.source ?? suggestion?.source);
  async function save(form: FormData, clear = false) {
    const get = (key: string) => String(form.get(key) ?? "").trim();
    const entry: ArticleClaimEvidence = {
      position: row.position, revision, sentence: row.sentence, source: get("source"), location: get("location"),
      quote: get("quote"), sourceDate: get("sourceDate"), validUntil: get("validUntil"),
      permission: get("permission") as ArticleClaimEvidence["permission"], scopeChecked: form.has("scopeChecked"),
    };
    const store = useGeoStore.getState();
    const current = store.articles.find(a => a.id === article.id);
    if (!current || (current.revision ?? 1) !== revision) return feedback("稿件版本已变化，请重新核对。");
    const history = Array.isArray(current.claimEvidence) ? current.claimEvidence.filter(isEvidenceRow) : [];
    const claimEvidence = history.filter(e => e.revision !== revision || e.position !== row.position);
    if (!clear) claimEvidence.push(entry);
    const issue = articleSentences({ ...current, claimEvidence }).find(s => s.position === row.position)?.issue;
    setBusy(true);
    try {
      if (clear || JSON.stringify(evidence) !== JSON.stringify(entry)) store.updateArticle(article.id, { claimEvidence, editorialChecks: [] });
      await savedLocally();
      feedback("第 " + row.position + " 句" + (clear ? "已撤销登记。" : issue ? "已暂存。" + issue : "依据已登记。"));
    } catch {
      feedback("本机保存失败，请重试。");
    } finally { setBusy(false); }
  }
  return (
    <form className="space-y-2 text-[var(--ink-2)]" onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
      <p className={row.issue ? "text-[var(--warn)]" : "text-[var(--ink-2)]"}>
        {row.kind ?? "手动标记"} · {row.issue || (evidence ? "已登记公开授权" : "可选")}
        {url && <a className="ml-2 text-[var(--accent)] underline" href={url.href} target="_blank" rel="noopener noreferrer">查看资料</a>}
      </p>
      {suggestion && !evidence && <p>已带入事实卡中的{suggestion.label}（{suggestion.value}）出处和月份，请与原件核对。</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label>资料名称或网址<input required name="source" maxLength={2000} className={field} defaultValue={evidence?.source ?? suggestion?.source} /></label>
        <label>原文位置<input required name="location" maxLength={300} className={field} placeholder="第 2 页第 3 行或段落标题" defaultValue={evidence?.location} /></label>
      </div>
      <label className="block">原文摘录<textarea required rows={2} name="quote" maxLength={2000} className={field} placeholder="保留对象、地区、例外及计价单位" defaultValue={evidence?.quote} /></label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label>资料日期<input required name="sourceDate" className={field} maxLength={10} placeholder="YYYY-MM 或 YYYY-MM-DD" defaultValue={evidence?.sourceDate ?? suggestion?.asOf} /></label>
        <label>有效截止日（未注明可留空）<input name="validUntil" type="date" className={field} defaultValue={evidence?.validUntil} /></label>
      </div>
      <label className="block">公开权限
        <select name="permission" className={field} defaultValue={evidence?.permission ?? "pending"}>
          <option value="pending">待确认</option><option value="internal">仅限内部使用</option><option value="public">已获公开授权</option>
        </select>
      </label>
      <label className="flex items-start gap-2"><input className="mt-1" name="scopeChecked" type="checkbox" defaultChecked={evidence?.scopeChecked} />已核对原文，确认表述保留适用范围和例外</label>
      <div className="flex flex-wrap items-center gap-2">
        <button className="fg-btn-secondary px-3 py-1.5" type="submit" disabled={busy}>保存本句依据</button>
        {evidence && <button type="button" className="text-[var(--down)]" disabled={busy} onClick={() => void save(new FormData(), true)}>撤销登记</button>}
        <span className="text-[var(--ink-3)]">变更依据后须重做五项审校</span>
      </div>
    </form>
  );
}
