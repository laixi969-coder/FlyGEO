"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { reportPlatforms, type ClientReportIndex, type PublicSample, type PublicRetest, type ReportUpdate } from "@/lib/geo/clientReport";
import styles from "./ClientDashboard.module.css";

import { SampleAnswer, dateLabel } from "./SampleAnswer";
import { ObservationDetails, ReportActivity } from "./ReportAnalysis";
import { reportPage, ReportPagination, useReportQuery } from "./ReportPagination";

function record(id: string, event: "open" | "evidence") {
  void fetch("/api/client-reports/manage/activity", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, event }),
  }).catch(() => {});
}
const pageSize = 10;
function RetestEvidence({record:r,platform}:{record:PublicRetest;platform:string}) {
  const samples=(list:PublicSample[])=>list.filter(s=>!platform||s.platform===platform);
  const groups=[samples(r.before),samples(r.after)];
  if (!groups[1].length) return null;
  return <article><b>复测验收 · {r.title}</b>
    <p>{dateLabel(r.date)} · {r.linked?"已关联同题行动":"未关联同题行动"} · 本轮整稿证据为{r.citation}
      {r.page && <> · <a href={r.page} target="_blank" rel="noreferrer">打开发布页</a></>}</p>
    <p className={styles.review}>{r.reason ? "仅作观察 · "+r.reason : "同条件可比。变化不能单独归因于发稿。"}</p>
    <div className={styles.pair}>{groups.map((rows,i)=><div key={i}>
      <strong>{i?"复测":"基线"} · {rows.length ? rows.length+" 份回答" : "暂无对应回答"}</strong>
      {!!rows.length && <p>提及 {rows.filter(s=>s.mentioned).length}/{rows.length} · 明确推荐 {rows.filter(s=>s.recommendation==="明确推荐").length}/{rows.length}</p>}
      {rows.map((s,j)=><SampleAnswer key={j} s={s}/>)}
    </div>)}</div>
  </article>;
}

function Evidence({ id, revision, question, platform, allowOriginals }: { id: string; revision: number; question: number; platform: string; allowOriginals: boolean }) {
  const [retests,setRetests] = useState<PublicRetest[]>([]);
  const [rows, setRows] = useState<PublicSample[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setRows(null); setError(false);
    fetch("/api/client-reports/" + id + "/evidence?revision=" + revision + "&question=" + question, { signal: abort.signal })
      .then(async r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(d => {
        if (!abort.signal.aborted) {
          setRows(d.samples);
          setRetests(d.retests || []);
          if (allowOriginals && d.samples.some((s: PublicSample) => Boolean(s.answer))) record(id, "evidence");
        }
      })
      .catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => abort.abort();
  }, [id, revision, question, attempt, allowOriginals]);
  if (error) return <button onClick={() => setAttempt(a => a + 1)}>原文载入失败，重试</button>;
  if (!rows) return <p role="status">正在读取原文…</p>;
  const visible = rows.map((sample, position) => ({sample, position})).filter(row => !platform || row.sample.platform === platform);
  const missing = reportPlatforms.filter(p => (!platform || platform === p.id) && !rows.some(s => s.platform === p.id));
  return <div className={styles.evidence}>
    {retests.map((r,i)=><RetestEvidence key={i} record={r} platform={platform}/>)}
    {!!missing.length && <p className={styles.matchCount}>{missing.map(p => p.name).join("、")} · 暂无回答，未计入提及统计</p>}
    {visible.map(({sample,position}) => <SampleAnswer key={position} s={sample}
    snapshot={allowOriginals ? `/client-report/${id}/snapshot/${revision}/${question}/${position}` : undefined}/>)}</div>;
}

export function ClientDashboard({ id, data, history, pinned }: { id: string; data: ClientReportIndex; history: ReportUpdate[]; pinned: boolean }) {
  const router = useRouter();
  useEffect(() => {
    record(id, "open");
  }, [id]);
  const { params, href, update } = useReportQuery();
  const query = params.get("q") || "", platform = params.get("platform") || "";
  const status = params.get("status") || "", core = params.get("core") || "", origin = params.get("origin") || "";
  const [detail, setDetail] = useState<string | null>(null);
  const last = history[history.length - 1];
  useEffect(() => {
    if (pinned || data.delivery?.mode === "fixed") return;
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [router,pinned,data.delivery?.mode]);
  const summaries = useMemo(() => reportPlatforms.map(p => {
    const active = data.questions.filter(q => q.enabled);
    const count = active.filter(q => q.platforms.some(s => s.id === p.id && s.samples > 0)).length;
    const hits = active.filter(q => q.platforms.some(s => s.id === p.id && s.mentions > 0)).length;
    return { ...p, count, hits, total: active.length };
  }), [data]);
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return data.questions.filter(q => {
      if (core && q.core !== core) return false;
      if (origin === "voice" && !q.originalCount && q.origin !== "voice") return false;
      if (origin === "seed" && !q.seedCount) return false;
      if (origin && origin !== "voice" && origin !== "seed" && (q.origin || "unknown") !== origin) return false;
      if (term && ![q.text, q.core, q.longTail, q.intent].join(" ").toLocaleLowerCase().includes(term)) return false;
      const platforms = q.platforms.filter(p => !platform || p.id === platform);
      if (status === "pending") return q.enabled && platforms.some(p => !p.samples);
      if (status === "hit") return platforms.some(p => p.mentions);
      if (status === "sampled") return platforms.some(p => p.samples);
      if (status === "candidate") return !q.enabled;
      return true;
    });
  }, [data, query, platform, status, core, origin]);
  const page = reportPage(params.get("page"), filtered.length, pageSize);
  const filter = (key: string, value: string) => {
    update({ [key]: value, page: undefined, ...(["platform","core"].includes(key) ? { evidencePage: undefined } : {}) });
    setDetail(null);
  };
  const choose = (value: string) => filter("platform", value);
  const topics = useMemo(() => {
    const groups = new Map<string, { tails: Set<string>; questions: number; answered: number }>();
    for (const q of data.questions) {
      if (!q.core) continue;
      const topic = groups.get(q.core) || { tails: new Set<string>(), questions: 0, answered: 0 };
      if (q.longTail) topic.tails.add(q.longTail);
      topic.questions++;
      topic.answered += q.platforms.filter(p => p.samples > 0).length;
      groups.set(q.core, topic);
    }
    return [...groups].sort((a,b) => b[1].questions - a[1].questions || a[0].localeCompare(b[0],"zh-CN"));
  }, [data.questions]);
  const coreCount = new Set(data.questions.map(q => q.core).filter(Boolean)).size;
  const longCount = new Set(data.questions.map(q => q.longTail).filter(Boolean)).size;
  const sampleCount = data.questions.reduce((sum, q) => sum + q.observations.length, 0);
  const allFilters = { platform:undefined, core:undefined, origin:undefined, status:undefined, q:undefined, page:undefined, evidencePage:undefined, entry:undefined, find:undefined };
  return <main className={styles.page}>
    <header className={styles.mast}><strong>{data.delivery?.issuer||"FlyGEO"}</strong><span>{data.delivery?.mode==="fixed"?"固定快照":"实时看板"}</span>{pinned && <a href={"/client-report/"+id}>第 {last.revision} 版 · 返回最新报表</a>}</header>
    <section className={styles.intro}><div><h1>{data.brand}</h1><p>品牌在国内 AI 平台的可见度{data.delivery&&" · "+dateLabel(new Date(data.delivery.expires).toISOString())+" 到期"}</p></div><div className={styles.updated}>最近更新<br/><b>{dateLabel(last.date)} 北京时间</b></div></section>
    <div className={styles.metrics}>{[["核心关键词", coreCount], ["长尾词", longCount], ["场景问法", data.questions.length], ["已测平台与问法组合", last.answered + " / " + last.target]].map(([k,v]) => <div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>
    <nav className={styles.jumpLinks} aria-label="报表目录">
      <Link prefetch={false} href={href(allFilters,"questions")}>问法清单 · {data.questions.length} 道</Link>
      <Link prefetch={false} href={href({...allFilters, view:undefined},"evidence")}>已测回答 · {sampleCount} 份</Link>
      <Link prefetch={false} href={href({...allFilters, view:"pending"},"evidence")}>待补测 · {last.target-last.answered} 组</Link>
    </nav>
    <section className={styles.section}><h2>平台实测覆盖</h2><div className={styles.platforms}>{summaries.map(p => <button key={p.id} aria-pressed={platform === p.id} onClick={() => choose(platform === p.id ? "" : p.id)}><b>{p.name}</b><strong>{p.count}<small> / {p.total} 题</small></strong><progress value={p.count} max={p.total || 1}/><span>{p.hits} 题提及母品牌</span></button>)}</div></section>
    {topics.length > 0 && <section className={styles.section}><details>
      <summary className={styles.directoryTitle}>核心词目录（{topics.length}）</summary>
      <div className={styles.directory}>{topics.map(([name, stats]) =>
        <Link key={name} prefetch={false} href={href({core:name, page:undefined, q:undefined, origin:undefined, status:undefined, platform:undefined, evidencePage:undefined}, "questions")}>
          <b>{name}</b><span>{stats.tails.size} 个长尾词 · {stats.questions} 道问法 · 已测 {stats.answered} 组</span>
        </Link>)}</div>
    </details></section>}
    <section id="questions" className={styles.section}><h2>{core ? core + " · 长尾词与场景问法" : "关键词与场景问法"}</h2>
      <div className={styles.filters}><input aria-label="搜索关键词与问法" type="search" placeholder="搜索核心词、长尾词、原题…" value={query} onChange={e => filter("q",e.target.value)}/>
      <select aria-label="按核心词查看长尾词和问法" value={core} onChange={e => filter("core",e.target.value)}><option value="">全部核心词</option>{topics.map(([s]) => <option key={s}>{s}</option>)}</select>
      <select aria-label="问法来源" value={origin} onChange={e => filter("origin",e.target.value)}><option value="">全部问法来源</option><option value="quick-check">访客快检</option><option value="voice">有用户原话记录</option><option value="seed">依据原话拓展</option><option value="ai">全部 AI 拓展</option><option value="manual">人工录入</option><option value="import">词表导入</option><option value="template">模板生成</option><option value="unknown">历史未标注</option></select>
      <select aria-label="筛选平台" value={platform} onChange={e => choose(e.target.value)}><option value="">全部平台</option>{reportPlatforms.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select>
      <select aria-label="筛选实测状态" value={status} onChange={e => filter("status",e.target.value)}><option value="">全部状态</option><option value="sampled">已有实测</option><option value="hit">提及母品牌</option><option value="pending">仍有待测</option><option value="candidate">候选问法</option></select></div>
      <p className={styles.matchCount}>{filtered.length} 条问法{filtered.length > 0 && " · 第 " + page + " / " + Math.ceil(filtered.length/pageSize) + " 页"}</p>
      <div className={styles.table}><div className={styles.tableHead}><span>核心词 / 长尾词</span><span>场景问法</span><span>实测</span></div>
      {filtered.slice((page - 1) * pageSize, page * pageSize).map(q => {
        const bucket = q.platforms.filter(p => !platform || p.id === platform), measured = bucket.filter(p => p.samples);
        const latest = measured.reduce((d, p) => p.last > d ? p.last : d, "");
        return <div className={styles.row} key={q.text}><button className={styles.question} aria-expanded={detail === q.text} onClick={() => setDetail(detail === q.text ? null : q.text)}><span><b>{q.core || "待补核心词"}</b><small>{q.longTail || "待补长尾词"}</small></span><span>{q.text}<small>{q.kind && q.kind+" · "}{q.intent}{q.retestCount>0 && " · "+q.retestCount+" 篇复测验收"}{!q.enabled && " · 候选"}{Boolean(q.originalCount) && " · 有原话记录 " + q.originalCount + " 条"}{Boolean(q.seedCount) && " · 依据原话拓展，待验证"}</small></span>
          <span><b>{platform ? measured.length ? bucket[0].mentions + "/" + bucket[0].samples + " 份提及" : "待测" : measured.length + "/7 家有回答"}</b><small>{latest ? dateLabel(latest) : "尚无取样时间"}</small></span></button>
          {detail === q.text && <Evidence key={last.revision} id={id} revision={last.revision} question={q.index} platform={platform} allowOriginals={data.delivery?.originals !== false}/>}</div>;
      })}{!filtered.length && <p className={styles.empty}>没有匹配的问法，可更换关键词或筛选条件。</p>}</div>
      <ReportPagination count={filtered.length} size={pageSize} page={page} pageKey="page" section="questions" label="问法"/>
    </section>
    <ReportActivity data={data} platform={platform} asOf={pinned ? last.date : undefined} />
    <ObservationDetails data={data} id={id} revision={last.revision} platform={platform} core={core} />
    <section className={styles.section}><h2>更新记录</h2><ol className={styles.history}>{history.slice(-12).reverse().map(h => <li key={h.revision}><span>{dateLabel(h.date)}</span><b>已测 {h.answered} / {h.target} 组</b><a className="underline" href={"?version="+h.revision}>查看第 {h.revision} 版</a></li>)}</ol></section>
    <footer>覆盖按启用问法逐平台去重。问法记录不代表搜索量或购买结果。{data.delivery?.originals===false?"此版未授权公开原文与来源。":"点击问法可核对取样入口、原文、来源和时间。"} <a href="/check?utm_source=客户报表" className="underline">预约品牌解读 ↗</a></footer>
  </main>;
}
