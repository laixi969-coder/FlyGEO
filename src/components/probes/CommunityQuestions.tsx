"use client";

import { productFetch } from "@/lib/business/client";
import { useState } from "react";

interface CommunityTopic {
  title: string;
  observedOn: string;
  reference: string;
}

interface Props {
  keywords: { term: string; count: number }[];
  onSelect: (keyword: string, topic: CommunityTopic) => void;
}

export function CommunityQuestions({ keywords, onSelect }: Props) {
  const [keyword, setKeyword] = useState(keywords[0]?.term || "");
  const [searched, setSearched] = useState("");
  const [running, setRunning] = useState(false);
  const [reading, setReading] = useState(false);
  const [topics, setTopics] = useState<(CommunityTopic & { id: number })[]>([]);
  const [error, setError] = useState("");
  const singleQuestionTerms = keywords.filter(item => item.count === 1);

  async function readOriginal(id: number) {
    setReading(true);
    setError("");
    try {
      const response = await productFetch("/api/geo/community-questions?topic=" + id);
      const original = await response.json();
      if (!response.ok) throw new Error(original.error || "读取原帖失败");
      onSelect(searched, original);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取原帖失败");
    } finally {
      setReading(false);
    }
  }

  async function discover(term: string) {
    const query = term.trim();
    if (!query || running || reading) return;
    setSearched(query);
    setRunning(true);
    setTopics([]);
    setError("");
    try {
      const response = await productFetch("/api/geo/community-questions?keyword=" + encodeURIComponent(query));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "暂时无法检索");
      setTopics(data.topics);
    } catch (err) {
      setError(err instanceof Error ? err.message : "暂时无法检索");
    } finally {
      setRunning(false);
    }
  }

  return <details className="text-sm">
    <summary className="cursor-pointer font-medium text-[var(--accent)]">查找公开社区提问</summary>
    <p className="mt-2 text-xs text-[var(--ink-3)]">向 SOV2EX 发送所填核心词，在 V2EX 相关帖子中查找带提问措辞的标题。打开原帖核对提问者的需求和日期后，可收录到本品牌。</p>
    {singleQuestionTerms.length > 0 && <details className="mt-2 text-xs">
      <summary className="cursor-pointer">仅有一道问法的核心词（{singleQuestionTerms.length}）</summary>
      <p className="my-2 text-[var(--ink-3)]">按题库中的启用题和候选题一起去重统计。点核心词可检索相关的公开提问。</p>
      <div className="flex flex-wrap gap-2">{singleQuestionTerms.map(({term}) =>
        <button type="button" key={term} className="rounded border border-[var(--border)] px-2 py-1" disabled={running || reading} onClick={() => { setKeyword(term); void discover(term); }}>{term}</button>
      )}</div>
    </details>}
    <form className="my-2 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void discover(keyword); }}>
      <input className="fg-input" aria-label="社区检索核心词" list="community-keywords" maxLength={100} value={keyword} onChange={event => setKeyword(event.target.value)} />
      <datalist id="community-keywords">{keywords.map(({term,count}) => <option key={term} value={term}>{count} 道问法</option>)}</datalist>
      <button className="fg-btn-primary px-3 py-1" disabled={reading || running || !keyword.trim()}>{running ? "正在检索…" : "查找提问"}</button>
    </form>
    {searched && !running && <p className="text-xs" role="status">
      {error || (topics.length ? "找到 " + topics.length + " 条可回查的线索。" : "这次结果里没有匹配的提问标题，可换一种说法。")}
      {" "}<a className="text-[var(--accent)]" href={"https://www.sov2ex.com/?q=" + encodeURIComponent(searched)} target="_blank" rel="noreferrer">打开社区搜索</a>
    </p>}
    {topics.map(topic => <div key={topic.reference} className="mt-2 flex flex-wrap items-baseline gap-x-2 text-sm">
      <a href={topic.reference} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">{topic.title}</a>
      <span className="text-xs text-[var(--ink-3)]">{topic.observedOn}</span>
      <button type="button" className="text-xs" disabled={reading} onClick={() => void readOriginal(topic.id)}>读取原帖并带入录入表</button>
    </div>)}
  </details>;
}
