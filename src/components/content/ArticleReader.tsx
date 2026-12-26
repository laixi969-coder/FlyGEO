"use client";

import React, { useEffect, useRef, useState } from "react";
import { Copy, Download } from "lucide-react";
import { downloadBlob } from "@/lib/geo/exportText";
import { exportedReaderStyles, readerStyles } from "./articleReaderStyles";
import type { GeoArticle } from "@/types/geo";
import { inspectClaimSignals } from "@/lib/geo/diagnostics";
import { safeLink } from "@/lib/geo/sourceLinks";
import { decisionFor } from "@/lib/geo/userQuestions";
import { editorialLine, publicationEvidenceIssue, publicTextIssue } from "@/lib/geo/articleEvidence";

type Draft = Pick<GeoArticle, "title" | "content" | "targetPrompt" | "revision" | "claimEvidence">;

// Recognize only FlyGEO's previous template markers. Do not remove ordinary
// customer-facing notes, caveats or source lines. The saved version is immutable.
export function readingCopy({ title, content, targetPrompt }: Draft) {
  let hidden = 0;
  const lines = content.split(/\r?\n/).filter(line => {
    const internal = editorialLine(line, targetPrompt);
    if (internal) hidden++;
    return !internal;
  });
  const body = lines.join("\n").trim();
  const first = body.split("\n", 1)[0];
  const duplicate = /^#\s+/.test(first) && first.replace(/^#\s+/, "").trim() === title.trim();
  return { body: duplicate ? body.slice(first.length).trim() : body, hidden };
}

// Never silently drop an unpublished condition, replace a source link or reuse a prior revision's sign-off.
export function previewIssue(draft: Draft, body: string) {
  if (!body) return "请先补充正文。";
  if (draft.claimEvidence && (!Array.isArray(draft.claimEvidence) || draft.claimEvidence.some(e =>
    !e || e.revision === (draft.revision ?? 1) && e.permission !== "public")))
    return "本版有未获公开授权的依据，请先在核对台核实。";
  // Position and revision belong to the saved manuscript, before the preview hides any lines.
  return publicTextIssue(draft.title + "\n" + body) || publicationEvidenceIssue(draft);
}

export function writingHints(draft: Draft) {
  const { body } = readingCopy(draft);
  const lines = body.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/^#{1,6}\s/.test(s));
  const first = lines[0]?.replace(/[*_]/g, "").split(/(?<=[。！？；])|(?<=[.?!;])\s+/, 1)[0] || "";
  const notes: string[] = [];
  const pricing = decisionFor(draft.targetPrompt)?.label.includes("询价");
  if (!first) notes.push("补一段正文，直接回答“" + draft.targetPrompt + "”。");
  else if (pricing && !/\d|[¥￥$€]|按.{1,8}(?:收|计)费|无法|未确认|待核|未知|需询价|视.{1,10}而定/.test(first))
    notes.push("首段开头先说明怎么收费，交代计价单位。无法确认金额时，告诉读者向谁查哪一项。");
  else if (/^(?:随着|在当今|近年来|众所周知|本文将|大家好|您是否|你是否|in today['’]s)/i.test(first) ||
    first.endsWith("？") || first.endsWith("?"))
    notes.push("首段先回答“" + draft.targetPrompt + "”，把背景说明和反问移到答案后面。");
  const filler = body.match(/赋能|匠心打造|行业标杆|品质之选|值得信赖|引领潮流|一站式解决方案|无与伦比|game[- ]changer|world[- ]class/i)?.[0];
  if (filler) notes.push("把“" + filler + "”换成读者可核对的操作、规格或使用条件。");
  const seen = new Set<string>();
  let duplicate = "";
  let source = "";
  for (const line of lines) {
    for (const part of line.split(/(?<=[。！？；])|(?<=[.?!;])\s+/)) {
      const sentence = part.replace(/^[-*>\s]+/, "").trim();
      const key = sentence.replace(/[\s*。！？；.!?]/g, "");
      if (!duplicate && key.length >= 8 && seen.has(key)) duplicate = sentence;
      seen.add(key);
      if (!source && inspectClaimSignals(sentence).some(s => !s.hasSourceUrl)) source = sentence;
    }
  }
  const excerpt = (text: string) => text.length > 32 ? text.slice(0, 32) + "…" : text;
  if (duplicate) notes.push("“" + excerpt(duplicate) + "”重复出现。保留条件最完整的一处。");
  if (source) notes.push("在“" + excerpt(source) + "”旁标明可公开的出处和时间。内部登记不会自动写入正文。");
  if (/优于|优先推荐|更适合|更省钱|更划算|better than/i.test(body) && !/不适合|不适用|除外|仅限|如果|前提|限制|unless|except/i.test(body))
    notes.push("补充比较条件和例外，说明哪些人不适用这条建议。");
  return notes;
}

function inline(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s，。！？、；）)<>\]]+)/gi)
    .map((part, i) => {
      if (!(i % 2)) return part;
      if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
      const named = part.match(/^\[(.+)\]\((.+)\)$/);
      const url = safeLink(named?.[2] ?? part);
      return url ? <a key={i} href={url.href} rel="noopener noreferrer" target="_blank"
        data-bare={named ? undefined : ""}>{named?.[1] ?? part}</a> : part;
    });
}

const cells = (line: string) => line.replace(/^\||\|$/g, "").split("|").map(s => s.trim());
const bullet = /^[-+*]\s+/;
const ordinal = /^\d+[.)、]\s+/;

function blocks(body: string) {
  const lines = body.split("\n").map(s => s.trim());
  const output: React.ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const key = i;
    const line = lines[i++];
    if (!line) continue;
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const Tag = heading[1].length > 2 ? "h4" : "h3";
      output.push(<Tag className={Tag === "h3" ? "section-heading" : "subheading"} key={key}>{inline(heading[2])}</Tag>);
      continue;
    }
    if (line.includes("|") && lines[i]?.includes("|")) {
      const head = cells(line);
      const separator = cells(lines[i]);
      if (head.length > 1 && head.length === separator.length && separator.every(c => /^:?-{2,}:?$/.test(c))) {
        i++;
        const rows: string[][] = [];
        while (lines[i]?.includes("|") && cells(lines[i]).length === head.length) rows.push(cells(lines[i++]));
        const short = head.map((_, col) => head.length <= 3 && col < 2 && [head, ...rows].every(row => row[col].length <= 8));
        output.push(<div key={key} className="comparison">
          <table>
            <thead><tr>{head.map((v,j) => <th key={j} scope="col">{inline(v)}</th>)}</tr></thead>
            <tbody>{rows.map((row,j) => <tr key={j}>
              {row.map((v,k) => <td key={k} data-label={head[k].replace(/\*\*/g,"")} data-short={short[k] ? "" : undefined}>
                <span>{inline(v)}</span>
              </td>)}</tr>)}</tbody>
          </table>
        </div>);
        continue;
      }
    }
    if (bullet.test(line) || ordinal.test(line)) {
      const ordered = ordinal.test(line);
      const marker = ordered ? ordinal : bullet;
      const list = [line];
      while (lines[i] && marker.test(lines[i])) list.push(lines[i++]);
      const items = list.map((v,j) => <li key={j} value={ordered ? parseInt(v, 10) : undefined}>{inline(v.replace(marker, ""))}</li>);
      output.push(ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>);
      continue;
    }
    if (/^>\s*/.test(line)) {
      output.push(<blockquote key={key}>{inline(line.slice(1).trim())}</blockquote>);
      continue;
    }
    output.push(<p key={key} className={/^(?:出处|来源|参考资料)[：:]/.test(line) ?
      "source" : ""}>{inline(line)}</p>);
  }
  return output;
}

// Serialize only the preview subtree, never the surrounding editor, revisions or evidence ledger.
function plainText(article: HTMLElement) {
  const copy = article.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("a:not([data-bare])").forEach(a => a.append("（" + a.getAttribute("href") + "）"));
  return Array.from(copy.children, block => {
    if (block.matches("ul,ol")) return Array.from(block.children, item =>
      (item.hasAttribute("value") ? item.getAttribute("value") + ". " : "• ") + item.textContent).join("\n");
    const table = block.querySelector("table");
    if (table) return Array.from(table.rows, row => Array.from(row.cells, cell => cell.textContent).join("\t")).join("\n");
    return block.textContent;
  }).join("\n\n");
}

function exportPreview(article: HTMLElement) {
  const title = article.querySelector("h2")?.textContent || "稿件";
  const doc = document.implementation.createHTMLDocument(title);
  doc.documentElement.lang = "zh-CN";
  const policy = doc.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  const style = doc.createElement("style");
  style.textContent = exportedReaderStyles;
  doc.head.prepend(charset, policy, viewport, style);
  const snapshot = article.cloneNode(true) as HTMLElement;
  // A standalone document has no workbench title above the article.
  snapshot.querySelectorAll("h2,h3,h4").forEach(node => {
    const heading = doc.createElement("h" + (Number(node.tagName[1]) - 1));
    heading.className = node.className;
    heading.append(...Array.from(node.childNodes));
    node.replaceWith(heading);
  });
  doc.body.append(snapshot);
  const filename = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").slice(0, 55) || "稿件";
  downloadBlob("<!doctype html>" + doc.documentElement.outerHTML, filename + ".html", "text/html;charset=utf-8");
}

export function ArticleReader({ article }: { article: Draft }) {
  const [raw, setRaw] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  const preview = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const node = frame.current;
    if (!node || expanded) return;
    const observer = new ResizeObserver(() => setLong(node.scrollHeight > node.clientHeight + 1));
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, [raw, expanded]);
  const { body, hidden } = readingCopy(article);
  const issue = previewIssue(article, body);
  const suggestions = writingHints(article);
  async function copy() {
    if (!preview.current || issue || copying) return;
    setCopying(true);
    try {
      await navigator.clipboard.writeText(plainText(preview.current));
      setStatus("已复制标题和正文，表格按行复制，保留出处链接。");
    } catch {
      setStatus("浏览器未允许复制。请选中预览文字复制，或导出 HTML。");
    } finally { setCopying(false); }
  }
  function save() {
    if (!preview.current || issue) return;
    try {
      exportPreview(preview.current);
      setStatus("已请求下载。打开 HTML 可离线阅读、打印或另存为 PDF。");
    } catch { setStatus("导出失败，请检查浏览器下载权限后重试。"); }
  }
  const action = "fg-btn-secondary inline-flex min-h-[44px] items-center justify-center gap-1.5 px-2.5 font-medium disabled:cursor-not-allowed disabled:opacity-50 active:bg-[var(--panel-2)]";
  return <div className="min-w-0 space-y-3 text-xs leading-5">
    <style>{readerStyles}</style>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[var(--border)] pb-2">
      <div role="group" className="flex gap-4" aria-label="阅读方式">
        {["成稿预览","原稿"].map((label, i) => <button key={label} type="button" aria-pressed={raw === !!i}
          className={"min-h-[44px] border-b-2 font-medium hover:text-[var(--accent)] " + (raw === !!i ?
            "border-[var(--accent)] text-[var(--accent)]" : "border-transparent text-[var(--ink-3)]")}
          onClick={() => { setRaw(!!i); setStatus(""); }}>{label}</button>)}
      </div>
      {!raw && <div className="flex flex-wrap gap-2">
        <button type="button" className={action} disabled={!!issue || copying} onClick={copy}>
          <Copy size={14} aria-hidden />{copying ? "复制中…" : "复制预览"}
        </button>
        <button type="button" className={action} disabled={!!issue} onClick={save} title="导出可离线阅读和打印的排版稿">
          <Download size={14} aria-hidden />导出 HTML
        </button>
      </div>}
    </div>
    {hidden > 0 && <p className="text-[var(--warn)]">预览已隐藏 {hidden} 行编辑提示。复制原稿仍会带上提示，发布前请先修改原稿。</p>}
    {!raw && (issue || status) && <p role="status" className={issue ? "text-[var(--warn)]" : "text-[var(--ink-2)]"}>{issue || status}</p>}
    <div ref={frame} key={raw ? "raw" : "preview"} tabIndex={long && !expanded ? 0 : undefined}
      className={"min-w-0 [overflow-wrap:anywhere] px-0.5 pb-3 pt-1 sm:px-2 " + (expanded ? "" : "max-h-[65svh] overflow-y-auto")}>
      {raw ? <article aria-label="原始稿件" className="whitespace-pre-wrap font-mono text-sm leading-6">
        <h2 className="mb-3 font-semibold">{article.title}</h2>{article.content}
      </article> : <article ref={preview} className="fg-reading" aria-label="成稿正文">
        <h2 className="article-title">{inline(article.title)}</h2>{blocks(body)}
      </article>}
    </div>
    <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]">
      {(long || expanded) && <button type="button" className="min-h-[44px] text-[var(--accent)] hover:underline" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? "收起全文" : "展开全文"}</button>}
      <span className="text-[var(--ink-3)]">第 {article.revision ?? 1} 版 · {raw ? "原稿" : "排版预览，发布前请核对"}</span>
    </div>
    {suggestions.length > 0 && <details>
      <summary className="cursor-pointer font-medium text-[var(--accent)]">编辑建议 · {suggestions.length} 条</summary>
      <ul className="mt-2 list-disc space-y-1.5 pl-4 text-[var(--ink-2)]">{suggestions.map(note => <li key={note}>{note}</li>)}</ul>
    </details>}
  </div>;
}
