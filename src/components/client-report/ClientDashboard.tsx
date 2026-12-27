"use client";

import { KeywordDirectory } from "./KeywordDirectory";
import {extraRows,observationSummary,questionOrigin} from "@/lib/geo/keywordDirectory";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { pairedRecommendation, type ClientReportIndex, type PublicSample, type PublicRetest, type ReportUpdate } from "@/lib/geo/clientReport";
import styles from "./ClientDashboard.module.css";

import { SampleAnswer, dateLabel } from "./SampleAnswer";
import { PriorityFinding } from "./PriorityFinding";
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
  const result=pairedRecommendation({...r,before:groups[0],after:groups[1]});
  return <article><b>复测验收 · {r.title}</b>
    <p>{dateLabel(r.date)} · {r.linked?"已关联同题行动":"未关联同题行动"} · {platform && samples(r.after).length < r.after.length ? "跨平台整轮结论（含其他平台）" : "整轮证据"} · {r.citation}
      {r.page && <> · <a href={r.page} target="_blank" rel="noreferrer">打开发布页</a></>}</p>
    <p className={styles.review}>{r.reason ? "仅作观察 · "+r.reason : "同条件可比。变化不能单独归因于发稿。"}</p>
    {result && <p><b>明确推荐 {result.previous}/{result.total} → {result.current}/{result.total}</b> · {result.delta===0?"持平":(result.delta>0?"+":"")+result.delta+" 个百分点"}</p>}
    <div className={styles.pair}>{groups.map((rows,i)=><div key={i}>
      <strong>{i?"复测":"基线"} · {rows.length ? rows.length+" 份回答" : "暂无对应回答"}</strong>
      {!!rows.length && <p>提及 {rows.filter(s=>s.mentioned).length}/{rows.length} · 明确推荐 {rows.filter(s=>s.recommendation==="明确推荐").length}/{rows.length}</p>}
      {rows.map((s,j)=><SampleAnswer key={j} s={s}/>)}
    </div>)}</div>
  </article>;
}

function Evidence({ id, revision, question, platform, platforms, allowOriginals }: { platforms: ClientReportIndex["platforms"]; id: string; revision: number; question: number; platform: string; allowOriginals: boolean }) {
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
  const missing = platforms.filter(p => (!platform || platform === p.id) && !rows.some(s => s.platform === p.id && s.channel !== "unknown"));
  return <div className={styles.evidence}>
    {retests.map((r,i)=><RetestEvidence key={i} record={r} platform={platform}/>)}
    {!!missing.length && <p className={styles.matchCount}>{missing.map(p => p.name).join("、")} · 尚无渠道明确的回答</p>}
    {visible.map(({sample,position}) => <SampleAnswer key={position} s={sample}
    snapshot={allowOriginals ? `/client-report/${id}/snapshot/${revision}/${question}/${position}` : undefined}/>)}</div>;
}

export function ClientDashboard({ id, data, history, pinned }: { id: string; data: ClientReportIndex; history: ReportUpdate[]; pinned: boolean }) {
  const router = useRouter();
  useEffect(() => {
    record(id, "open");
  }, [id]);
  const { params, href, update } = useReportQuery();
  const { platforms, coverage } = data;
  const query = params.get("q") || "";
  const platform = platforms.find(p => p.id === params.get("platform"))?.id ?? "";
  const status = params.get("status") || "", core = params.get("core") || "", origin = params.get("origin") || "";
  const [expanded,setExpanded]=useState<number>();
  const receipts=data.questions.filter(q=>q.receipt).sort((a,b)=>a.receipt!.delta-b.receipt!.delta ||
    Date.parse(b.receipt!.date)-Date.parse(a.receipt!.date));
  const [detail, setDetail] = useState<string | null>(null);
  const last = history[history.length - 1];
  useEffect(() => {
    if (pinned || data.delivery?.mode === "fixed") return;
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [router,pinned,data.delivery?.mode]);
  const natural = platforms.reduce((sum, p) => sum + p.natural, 0);
  const mentioned = platforms.reduce((sum, p) => sum + p.mentions, 0);
  const recommended = platforms.reduce((sum, p) => sum + p.recommended, 0);
  const errors = data.questions.reduce((n, q) => n + q.observations.filter(s => s.verdict === "incorrect_info").length, 0);
  const unknown = data.questions.reduce((n, q) => n + q.observations.filter(s => s.channel === "unknown").length, 0);
  const exact=params.get("exact");
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return data.questions.filter(q => {
      if (exact && String(q.index)!==exact) return false;
      if (core && q.core !== core) return false;
      if (origin === "voice" && !q.originalCount && q.origin !== "voice") return false;
      if (origin === "seed" && !q.seedCount) return false;
      if (origin && origin !== "voice" && origin !== "seed" && (q.origin || "unknown") !== origin) return false;
      if (term && ![q.text, q.core, q.longTail, q.intent].join(" ").toLocaleLowerCase().includes(term)) return false;
      const platforms = q.platforms.filter(p => !platform || p.id === platform);
      if (status === "natural") return q.enabled && q.kind === "自然发现" && platforms.some(p => p.samples);
      if (status === "pending") return q.enabled && platforms.some(p => !p.samples);
      if (status === "hit") return platforms.some(p => p.mentions);
      if (status === "sampled") return platforms.some(p => p.samples);
      if (status === "candidate") return !q.enabled;
      return true;
    });
  }, [data, query, platform, status, core, origin,exact]);
  const page = reportPage(params.get("page"), filtered.length, pageSize);
  const filter = (key: string, value: string) => {
    update({ exact:undefined,[key]: value, page: undefined, ...(["platform","core"].includes(key) ? { evidencePage: undefined } : {}) });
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
      if (q.enabled) topic.answered += q.platforms.filter(p => p.samples > 0).length;
      groups.set(q.core, topic);
    }
    return [...groups].sort((a,b) => b[1].questions - a[1].questions || a[0].localeCompare(b[0],"zh-CN"));
  }, [data.questions]);
  const directory = useMemo(()=>[
    ...data.questions.map(q=>({text:q.text,core:q.core,longTail:q.longTail,scene:q.scene,derived:q.derived,
      questionKind:q.kind==="需上文"?"follow_up" as const:q.kind?"natural" as const:undefined,
      source:questionOrigin(q),originalCount:q.originalCount??0,intent:q.intent,status:q.enabled?"已启用":"候选",
      observations:observationSummary(q.observations)})),
    ...extraRows(data.inventory)
  ],[data.questions,data.inventory]);
  const sampleCount = data.questions.reduce((sum, q) => sum + q.observations.length, 0);
  const allFilters = { exact:undefined,platform:undefined, core:undefined, origin:undefined, status:undefined, q:undefined, page:undefined, evidencePage:undefined, entry:undefined, find:undefined, scope:undefined };
  return <main className={styles.page}>
    <header className={styles.mast}><strong>{data.delivery?.issuer||"FlyGEO"}</strong><span>{data.delivery?.mode==="fixed"?"固定快照":"实时看板"}</span>{pinned && <a href={"/client-report/"+id}>第 {last.revision} 版 · 返回最新报表</a>}</header>
    <section className={styles.intro}>
      <div><h1>{data.brand}</h1><p>品牌可见度 · {platforms.length} 个平台</p></div>
      <div className={styles.updated}>更新于 {dateLabel(last.date)} 北京时间
        {data.delivery && <div>有效期至 {dateLabel(new Date(data.delivery.expires).toISOString())}</div>}
      </div>
    </section>
    <section className={styles.finding} aria-label="自然发现结论">
      <h2>用户没点名时，AI 会推荐吗？</h2>
      {natural ? <>
        <p>共 <strong>{natural}</strong> 份回答，<span><strong>{mentioned}</strong> 份提及品牌，</span><span><strong>{recommended}</strong> 份明确推荐。</span></p>
        <Link href={href({...allFilters, status:"natural"}, "questions")} prefetch={false}>核对自然问法与回答 →</Link>
      </> : <p>尚无可统计的自然问法回答。请用不含品牌名和产品名的问题建立基线。</p>}
    </section>
    {natural > 0 && <div className={styles.entries} aria-label="分入口自然推荐">
      {([["api","模型 API","api"],["official_web","官网","web"],["official_app","应用","app"]] as const).map(([id,name,entry]) => {
        const counts = platforms.flatMap(p => p.entries.filter(e => e.channel === id));
        const total = counts.reduce((n,e)=>n+e.total,0);
        const hits = counts.reduce((n,e)=>n+e.recommendations,0);
        return total ? <Link key={id} href={href({...allFilters,view:undefined,scope:"natural",entry}, "evidence")} prefetch={false}>{name}推荐 <b>{hits}/{total}</b> ↗</Link>
          : <span key={id}>{name}暂无自然样本</span>;
      })}
    </div>}
    {!!receipts.length && <section className={styles.receipts} aria-label="同题推荐变化">
      <h2>复测后，买家的问题得到什么回答？</h2>
      <p>每道自然问题仅看最新一张获授权的可比验收单。{receipts.filter(q=>q.receipt!.delta>0).length} 题增加，{receipts.filter(q=>q.receipt!.delta<0).length} 题减少，{receipts.filter(q=>q.receipt!.delta===0).length} 题持平。样本变化不代表销售增量。</p>
      {receipts.slice(0,3).map(q=>{
        const r=q.receipt!;
        return <div key={q.index}>
          <div className={styles.receiptRow}>
            <strong>{q.text}</strong>
            <span>{dateLabel(r.date)} · 明确推荐 {r.previous}/{r.total} → {r.current}/{r.total}</span>
            <button aria-expanded={expanded===q.index} onClick={()=>setExpanded(expanded===q.index?undefined:q.index)}>
              {expanded===q.index?"收起":"查看对照"} {r.delta>0?"+":""}{r.delta} 个百分点</button>
          </div>
          {expanded===q.index && <Evidence key={last.revision} id={id} revision={last.revision} question={q.index}
            platform="" platforms={platforms} allowOriginals={data.delivery?.originals!==false}/>}
        </div>;
      })}
      {receipts.length>3 && <p>优先展示推荐下降的题目，其余请展开下方问法明细。</p>}
    </section>}
    {data.priority && <PriorityFinding data={data} id={id} revision={last.revision} />}
    <nav className={styles.jumpLinks} aria-label="报表目录">
      <a href="#terms">关键词、长尾词、场景词与用户常问</a>
      <Link prefetch={false} href={href(allFilters,"questions")}>问法清单 · {data.questions.length} 道</Link>
      <Link prefetch={false} href={href({...allFilters, view:undefined},"evidence")}>回答明细 · {sampleCount} 份</Link>
      {errors > 0 && <Link prefetch={false} className={styles.notice} href={href({...allFilters, view:"error"},"evidence")}>待纠错 · {errors} 份</Link>}
      <Link prefetch={false} href={href({...allFilters, view:"pending"},"evidence")}>待补测 · {coverage.target-coverage.answered} 组</Link>
    </nav>
    <section className={styles.section}>
      <div className={styles.coverageHeading}><h2>平台实测覆盖</h2>
        <span>已测 {coverage.answered} / {coverage.target} 组</span>
      </div>
      <p className={styles.matchCount}>仅统计启用问法。API 取每个模型最近一批，官网和应用按独立会话取样。点击平台筛选下方明细。</p>
      {unknown > 0 && <p className={styles.notice}>{unknown} 份回答渠道未知，仅保留在明细中。</p>}
      <div className={styles.matrix}>
        <div className={styles.matrixHead}><span>平台 / 入口</span><span>已测问法</span><span>自然提及</span><span>明确推荐</span></div>
        {platforms.map(p => <button key={p.id} aria-pressed={platform === p.id}
          onClick={() => choose(platform === p.id ? "" : p.id)}>
          <span><b>{p.name}</b><small>{[p.api ? "API " + p.api : "", p.web ? "官网 " + p.web : "", p.app ? "应用 " + p.app : ""].filter(Boolean).join(" · ") || "待测"}</small></span>
          <span className={styles.coverageBar}>{p.answered}/{p.total}<progress aria-label={p.name+"已测问法"} value={p.answered} max={p.total || 1}/></span>
          <span>{p.natural ? p.mentions+"/"+p.natural : "—"}</span>
          <span>{p.natural ? p.recommended+"/"+p.natural : "—"}</span>
        </button>)}
      </div>
      <p className={styles.matchCount}>提及与推荐只统计未点名且不涉及产品归属的回答。“—”表示无自然问法样本。模型 API、官网和应用分别取样，结果可能不同。</p>
    </section>
    <div className={styles.section} id="terms">
      <KeywordDirectory brand={data.brand} rows={directory} period={"第 "+last.revision+" 版 · 全部获授权平台"} inspect={text=>{
        update({...allFilters,exact:String(data.questions.find(q=>q.text===text)?.index)});
        setDetail(text);
        requestAnimationFrame(()=>document.getElementById("questions")?.scrollIntoView({block:"start"}));
      }}/>
    </div>
    <section id="questions" className={styles.section}><h2>{core ? core + " · 长尾词与场景问法" : "关键词与场景问法"}</h2>
      {exact && <button className="underline" onClick={()=>filter("exact","")}>返回全部问法</button>}
      <div className={styles.filters}><input aria-label="搜索关键词与问法" type="search" placeholder="搜索核心词、长尾词、原题…" value={query} onChange={e => filter("q",e.target.value)}/>
      <select aria-label="按核心词查看长尾词和问法" value={core} onChange={e => filter("core",e.target.value)}><option value="">全部核心词</option>{topics.map(([s]) => <option key={s}>{s}</option>)}</select>
      <select aria-label="问法来源" value={origin} onChange={e => filter("origin",e.target.value)}><option value="">全部问法来源</option><option value="quick-check">访客快检</option><option value="voice">有用户原话记录</option><option value="seed">依据原话拓展</option><option value="ai">全部 AI 拓展</option><option value="manual">人工录入</option><option value="import">词表导入</option><option value="template">模板生成</option><option value="unknown">历史未标注</option></select>
      <select aria-label="筛选平台" value={platform} onChange={e => choose(e.target.value)}><option value="">全部平台</option>{platforms.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select>
      <select aria-label="筛选实测状态" value={status} onChange={e => filter("status",e.target.value)}><option value="">全部状态</option><option value="sampled">已有实测</option><option value="natural">已测自然问法</option><option value="hit">提及母品牌</option><option value="pending">仍有待测</option><option value="candidate">候选问法</option></select></div>
      <p className={styles.matchCount}>{filtered.length} 条问法{filtered.length > 0 && " · 第 " + page + " / " + Math.ceil(filtered.length/pageSize) + " 页"}</p>
      <div className={styles.table}><div className={styles.tableHead}><span>核心词 / 长尾词</span><span>场景问法</span><span>实测</span></div>
      {filtered.slice((page - 1) * pageSize, page * pageSize).map(q => {
        const bucket = q.platforms.filter(p => !platform || p.id === platform), measured = bucket.filter(p => p.samples);
        const latest = measured.reduce((d, p) => p.last > d ? p.last : d, "");
        return <div className={styles.row} key={q.text}><button className={styles.question} aria-expanded={detail === q.text} onClick={() => setDetail(detail === q.text ? null : q.text)}><span><b>{q.core || "待补核心词"}</b><small>{q.longTail || "待补长尾词"}</small></span><span>{q.text}<small>{q.kind && q.kind+" · "}{q.intent}{q.retestCount>0 && " · "+q.retestCount+" 篇复测验收"}{!q.enabled && " · 候选"}{Boolean(q.originalCount) && " · 有原话记录 " + q.originalCount + " 条"}{Boolean(q.seedCount) && " · 依据原话拓展，待验证"}</small></span>
          <span><b>{platform ? measured.length ? bucket[0].mentions + "/" + bucket[0].samples + " 份提及" : "待测" : measured.length + "/" + platforms.length + " 个平台已测"}</b><small>{latest ? dateLabel(latest) : "尚无取样时间"}</small></span></button>
          {detail === q.text && <Evidence key={last.revision} id={id} revision={last.revision} question={q.index} platform={platform} platforms={platforms} allowOriginals={data.delivery?.originals !== false}/>}</div>;
      })}{!filtered.length && <p className={styles.empty}>没有匹配的问法，可更换关键词或筛选条件。</p>}</div>
      <ReportPagination count={filtered.length} size={pageSize} page={page} pageKey="page" section="questions" label="问法"/>
    </section>
    <ReportActivity data={data} platform={platform} asOf={pinned || data.delivery?.mode === "fixed" ? last.date : undefined} />
    <ObservationDetails data={data} id={id} revision={last.revision} platform={platform} core={core} />
    <section className={styles.section}><h2>更新记录</h2>{last.answered !== coverage.answered && <p className={styles.matchCount}>历史版本保留当时的覆盖数。当前明细已扣除渠道未知的回答。</p>}<ol className={styles.history}>{history.slice(-12).reverse().map(h => <li key={h.revision}><span>{dateLabel(h.date)}</span><b>已测 {h.answered} / {h.target} 组</b><a className="underline" href={"?version="+h.revision}>查看第 {h.revision} 版</a></li>)}</ol></section>
    <footer>覆盖按启用问法逐平台去重。问法记录不代表搜索量或购买结果。{data.delivery?.originals===false?"此版未授权公开原文与来源。":"点击问法可核对取样入口、原文、来源和时间。"} <a href="/check?utm_source=客户报表" className="underline">预约品牌解读 ↗</a></footer>
  </main>;
}
