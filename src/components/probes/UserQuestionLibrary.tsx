"use client";

import { useMemo, useRef, useState } from "react";
import { CommunityQuestions } from "./CommunityQuestions";
import { journey, unansweredVoices } from "@/lib/geo/opportunities";
import { domesticCoverage } from "@/lib/geo/domesticCoverage";
import { questionForm } from "@/lib/geo/questionForm";
import { groupSources, decisionFor, parseSourceFile, questionKey, voiceChannels } from "@/lib/geo/userQuestions";
import { savedLocally } from "@/store/workspaceStorage";
import { useGeoStore } from "@/store/useGeoStore";
import type { UserQuestionSource, VoiceChannel } from "@/types/geo";

interface Props {
  brandId: string;
  busy: boolean;
  onExpand: (source: UserQuestionSource) => Promise<string | undefined>;
}
const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
};
export function UserQuestionLibrary({brandId,busy,onExpand}: Props) {
  const { questionSources, prompts, probes, captureQuestionSources, addPromptsBatch } = useGeoStore();
  const [core,setCore] = useState("");
  const [longTail,setLongTail] = useState("");
  const [channel,setChannel] = useState<VoiceChannel>("客服咨询");
  const [reference,setReference] = useState("");
  const [day,setDay] = useState(today);
  const [text,setText] = useState("");
  const [feedback,setFeedback] = useState("");
  const [period,setPeriod] = useState("all");
  const entry = useRef<HTMLDetailsElement>(null);
  const sources = questionSources.filter(q => q.brandId === brandId);
  const currentDay = Date.parse(today());
  const groups = groupSources(sources.filter(s => period === "all" ||
    (Date.parse(s.observedOn) <= currentDay && currentDay-Date.parse(s.observedOn) < Number(period)*86400000)));
  const candidates = unansweredVoices(groups.flatMap(g=>g.rows), prompts, brandId);
  const byText = useMemo(() => new Map(prompts.filter(q=>q.brandId===brandId).map(p=>[questionKey(p.text),p])),[prompts,brandId]);
  const keywordDepth = useMemo(() => {
    const groups = new Map<string, { term: string; questions: Set<string> }>();
    for (const prompt of prompts) {
      const term = prompt.coreKeyword?.trim();
      const text = questionKey(prompt.text);
      if (prompt.brandId !== brandId || !term || !text) continue;
      const key = questionKey(term);
      const group = groups.get(key) || { term, questions: new Set<string>() };
      group.questions.add(text);
      groups.set(key, group);
    }
    return [...groups.values()].map(({ term, questions }) => ({ term, count: questions.size }))
      .sort((a, b) => a.count - b.count || a.term.localeCompare(b.term, "zh-CN"));
  }, [prompts, brandId]);
  const measured = useMemo(() => {
    const questions = Array.from(byText.values(), prompt => ({ text: prompt.text, enabled: true }));
    const coverage = domesticCoverage(brandId, questions, probes);
    const counts = new Map<string, number>();
    for (const platform of coverage) {
      const missing = new Set(platform.missing);
      for (const question of questions) {
        if (missing.has(question.text.trim())) continue;
        const key = questionKey(question.text);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return counts;
  }, [byText, probes, brandId]);
  const save = async () => {
    try {
      const input = text.split(/\r?\n/).map(q=>q.trim()).filter(Boolean).map(q=>({text:q, core, longTail, reference, observedOn:day, channel}));
      if (!input.length) return;
      const added = captureQuestionSources(brandId,input);
      setText("");
      await savedLocally();
      setFeedback("已收录 " + added + " 条原话，跳过 " + (input.length-added) + " 条已有记录。");
    } catch(e) { setFeedback(e instanceof Error ? e.message : "保存失败"); }
  };
  const useOriginal = async (source: UserQuestionSource) => {
    const match = byText.get(questionKey(source.text));
    const contextual=questionForm(source.text).followUp;
    if(contextual && match?.coreKeyword && questionKey(match.coreKeyword)!==questionKey(source.core)){
      setFeedback("相同短句已关联其他对象。请分开补充对象，避免混合不同需求。");return;
    }
    const ids = sources.filter(s => questionKey(s.text) === questionKey(source.text) &&
      (!contextual || questionKey(s.core)===questionKey(source.core))).map(s => s.id);
    addPromptsBatch(brandId,[{ text:source.text, coreKeyword:match?.coreKeyword || source.core, longTailKeyword:match?.longTailKeyword || source.longTail,
      intent:match?.intent || "场景痛点",tier:match?.tier || "长尾",enabled:false,origin:"voice",originalSources:ids }]);
    try {
      await savedLocally();
      setFeedback(match ? "已为题库中的同一句问法关联来源。" : "已将这句原话加入候选题，可在客户报表中查看。");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "保存失败");
    }
  };
  return <section id="user-questions" className="fg-card space-y-3 p-5">
    <h2 className="font-semibold text-[var(--ink-1)]">用户原话库</h2>
    <p className="text-sm text-[var(--ink-2)]">记录客户当时怎么问、在哪里问。按核心词查看反复出现的需求，再决定哪些原题或追问进入监测。</p>
    {candidates.length>0 && <details className="text-xs">
      <summary className="cursor-pointer font-medium text-[var(--accent)]">未启用的用户原话 · {candidates.length} 题，按来源数排列</summary>
      <p className="my-2 text-[var(--ink-3)]">按渠道和来源去重，来源数不代表人数或搜索量。询价、顾虑和后续选择需分开核对。加入候选前请确认原话已脱敏并获准展示。</p>
      {candidates.map(({source,references})=>{
        const existing = byText.get(questionKey(source.text));
        return <div key={source.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] py-3">
          <div className="min-w-0 flex-1 break-words"><b>{source.text}</b>
            <p className="mt-1 text-[var(--ink-3)]">{decisionFor(source.text)?.label ?? journey(source.text)} · {references.size} 个来源 · 最近 {source.observedOn}</p>
          </div>
          <button type="button" className="text-[var(--accent)]" disabled={existing?.originalSources?.includes(source.id)} onClick={()=>useOriginal(source)}>
            {existing?.originalSources?.includes(source.id)?"已关联候选题":existing?"关联已有问句":"加入候选"}
          </button>
        </div>
      })}
    </details>}
    <CommunityQuestions keywords={keywordDepth} onSelect={(keyword, topic) => {
      setCore(keyword); setLongTail(""); setText(topic.title);
      setChannel("公开社区"); setDay(topic.observedOn); setReference(topic.reference);
      setFeedback("请核对原帖中的提问和日期，再保存。");
      if (entry.current) {
        entry.current.open = true;
        entry.current.scrollIntoView({block: "center"});
        entry.current.querySelector("textarea")?.focus({preventScroll: true});
      }
    }}/>
    <details ref={entry} className="text-sm"><summary className="cursor-pointer font-medium text-[var(--accent)]">录入用户原话</summary>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label>核心词<input className="fg-input w-full" value={core} maxLength={160} placeholder="例如：门店短视频" onChange={e=>setCore(e.target.value)}/></label>
        <label>长尾词（可选）<input className="fg-input w-full" value={longTail} maxLength={500} placeholder="例如：用菜品照片做门店短视频" onChange={e=>setLongTail(e.target.value)}/></label>
        <label>原话来自<select className="fg-input w-full" value={channel} onChange={e=>setChannel(e.target.value as VoiceChannel)}>{voiceChannels.map(v=><option key={v}>{v}</option>)}</select></label>
        <label>来源编号或帖子链接<input className="fg-input w-full" value={reference} maxLength={2000} onChange={e=>setReference(e.target.value)}/></label>
        <label>实际提问日期<input type="date" className="fg-input w-full" value={day} onChange={e=>setDay(e.target.value)}/></label>
        <label className="sm:col-span-2">用户原话<textarea className="fg-input w-full" rows={3} placeholder="同一来源每行一句，保留用户的措辞，省略姓名和联系方式。" value={text} onChange={e=>setText(e.target.value)}/></label>
      </div>
      <button type="button" className="fg-btn-primary mt-2 px-3 py-1.5" disabled={!core.trim()||!reference.trim()||!day||!text.trim()} onClick={save}>保存到原话库</button>
    </details>
    <details className="text-sm"><summary className="cursor-pointer font-medium text-[var(--accent)]">增量导入来源 CSV</summary>
      <p className="my-2 text-xs text-[var(--ink-3)]">UTF-8 表头依次可用：用户原话、核心词、长尾词、来源渠道、来源编号或链接、提问日期。来源渠道可选{voiceChannels.join("、")}。同一来源重复导入相同原话会跳过。</p>
      <input type="file" accept=".csv,.tsv,text/csv" aria-label="导入用户原话 CSV" onChange={async e=>{
        const file=e.target.files?.[0]; e.target.value=""; if (!file) return;
        try {
          const rows=parseSourceFile(await file.text());
          const count=captureQuestionSources(brandId,rows);
          await savedLocally();
          setFeedback("本次新增 " + count + " 条原话，跳过 " + (rows.length-count) + " 条重复记录。");
        } catch(err) {setFeedback(err instanceof Error ? err.message : "读取文件失败");}
      }}/>
    </details>
    {sources.length > 0 && <label className="block text-xs">按实际提问日期查看　<select className="fg-input" value={period} onChange={e=>setPeriod(e.target.value)}><option value="all">全部日期</option><option value="7">近 7 天</option><option value="30">近 30 天</option></select></label>}
    {groups.length ? groups.map(g=><details key={g.core} className="border-t border-[var(--border)] pt-2 text-sm">
      <summary className="cursor-pointer">{g.core} · {g.references} 个来源 · 最近提问 {g.latest}</summary>
      {g.rows.map(s => {
        const key=questionKey(s.text), p=byText.get(key);
        return <div className="mt-3 border-l-2 border-[var(--border)] pl-3" key={s.id}>
          <p>{s.text}</p><small>{questionForm(s.text).tags.join(" · ")} </small><small className="break-all text-[var(--ink-3)]">{s.channel} · {s.observedOn} · {s.reference}</small>
          {p && <p className="text-xs text-[var(--ink-2)]">{p.enabled ? "已启用" : "候选题"} · 七家中已有 {measured.get(key) || 0} 家返回原题回答</p>}
          <div className="mt-1 flex flex-wrap gap-3 text-xs text-[var(--accent)]">
            <button disabled={p?.originalSources?.includes(s.id)} onClick={()=>useOriginal(s)}>{p?.originalSources?.includes(s.id)?"已关联题库":p?"为已有问法关联来源":"将原话加入客户可见候选题"}</button>
            <button disabled={busy} onClick={async()=>{ setFeedback("正在根据这句原话起草候选题…"); const message=await onExpand(s); if(message) setFeedback(message); }}>用这句原话让 AI 拓展候选题</button>
          </div></div>;
      })}
    </details>) : <p className="text-xs text-[var(--ink-3)]">{sources.length ? "所选时段没有新收录的提问日期。" : "尚未收录带来源的用户原话。保存后可按来源数和最近提问日期查看。"}</p>}
    {feedback && <p className="text-sm text-[var(--ink-2)]" role="status">{feedback}</p>}
  </section>;
}
