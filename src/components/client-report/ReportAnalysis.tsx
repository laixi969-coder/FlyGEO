"use client";
import { csvCell } from "@/lib/geo/exportText";
import { useMemo, useState } from "react";
import { beijingDay, reportPlatforms, verdictLabels, type ClientReportIndex } from "@/lib/geo/clientReport";
import { dateLabel, entryLabel } from "./SampleAnswer";
import styles from "./ClientDashboard.module.css";
import { reportPage, ReportPagination, useReportQuery } from "./ReportPagination";

const platformName = (id: string) => reportPlatforms.find(p => p.id === id)?.name || id;

export function ReportActivity({data,platform,asOf}: {data:ClientReportIndex;platform:string;asOf?:string}) {
  const [range, setRange] = useState(30);
  const [day, setDay] = useState("");
  const today = beijingDay(asOf || Date.now());
  const days = useMemo(() => {
    const end = Date.parse(today+"T00:00:00Z");
    const result = Array.from({length:range}, (_,i) => ({ day:new Date(end-(range-1-i)*86400000).toISOString().slice(0,10), total:0, hits:0 }));
    const byDate = new Map(result.map(r => [r.day,r]));
    for (const r of data.activity) {
      const slot = byDate.get(r.day);
      if (slot && (!platform || platform === r.platform)) {slot.total += r.total; slot.hits += r.hits;}
    }
    return result;
  }, [today,range,data.activity,platform]);
  const current = days.find(row => row.day === day) || days[days.length-1];
  const selected = days.indexOf(current);
  const max = Math.max(1,...days.map(r => r.total));
  const start = days[0].day, end = days[days.length-1].day;
  const distribution = data.platforms.filter(p => !platform || platform===p.id).map(p => {
    const rows = data.activity.filter(r => r.platform === p.id && r.day >= start && r.day <= end);
    return {name:p.name,total:rows.reduce((n,r) => n+r.total,0),hits:rows.reduce((n,r) => n+r.hits,0)};
  });
  const total = days.reduce((n,r) => n+r.total,0), hits = days.reduce((n,r) => n+r.hits,0);
  if (!data.activity.length) return <section className={styles.section}><h2>实测趋势与平台分布</h2><p className={styles.matchCount}>此版本未记录逐日实测数据。</p></section>;
  return <section className={styles.section}><div className={styles.trend}><h2>实测趋势与平台分布</h2>
    {asOf && <p className={styles.matchCount}>截至本版生成日 {today}（北京时间）</p>}
    <div className={styles.filters}><label>统计周期　<select value={range} onChange={e => setRange(Number(e.target.value))}><option value={7}>近 7 天</option><option value={30}>近 30 天</option></select></label>
      <span className={styles.statText}>{platform ? platformName(platform) : "全部平台"} · 取得 {total} 份回答，其中 {hits} 份提及母品牌</span></div>
    <div className={styles.chart} role="group" aria-label="逐日回答数，按左右方向键切换日期">{days.map((r, i) => <button key={r.day} type="button" aria-label={r.day+" 有 "+r.total+" 份回答，"+r.hits+" 份提及"} title={r.day+" · "+r.total+" 份回答 / "+r.hits+" 份提及"} aria-pressed={i===selected} tabIndex={i===selected?0:-1} onClick={() => setDay(r.day)}
      onKeyDown={event => {
        const next = event.key==="ArrowLeft" ? i-1 : event.key==="ArrowRight" ? i+1 :
          event.key==="Home" ? 0 : event.key==="End" ? days.length-1 : undefined;
        if (next === undefined) return;
        event.preventDefault();
        if (!days[next]) return;
        setDay(days[next].day);
        (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus();
      }}>
      <span style={{height:r.total ? Math.max(3,r.total/max*92)+"%" : "2px"}}><i style={{height:r.total ? (r.hits/r.total*100)+"%" : 0}}/></span></button>)}</div>
    <div className={styles.chartLegend}><span>{start}</span><span>回答总数 / 其中提及数</span><span>{end}</span></div>
    <div className={styles.dayNav}>
      <button type="button" aria-label="前一天" disabled={!selected} onClick={()=>setDay(days[selected-1].day)}>‹</button>
      <p className={styles.statText} aria-live="polite">{current.day}（北京时间）<span>{current.total} 份回答，{current.hits} 份提及母品牌。</span></p>
      <button type="button" aria-label="后一天" disabled={selected===days.length-1} onClick={()=>setDay(days[selected+1].day)}>›</button>
    </div></div>
    <div className={styles.dist}>{distribution.map(p => <div key={p.name}><b>{p.name}</b><span>{p.total} 份回答 · {total ? Math.round(p.total/total*100) : 0}%</span><span>{p.hits} 份提及</span></div>)}</div>
    <p className={styles.matchCount}>趋势按实际取样日期累计，包含历史复测。问法覆盖按平台和原题去重。</p></section>;
}
type Observation = ClientReportIndex["questions"][number]["observations"][number];
type Detail = { key:string; core:string; longTail:string; text:string; platform:string; sample?:Observation; url:string };
function exportDetails(rows:Detail[], brand:string) {
  const cells = [["核心词","长尾词","场景问法","平台","实测状态","取样入口","模型","采样时间（北京时间）","母品牌提及","推荐判断","人工核验","回答内网址数","平台标注引用数","官方会话","回答快照"],
    ...rows.map(r => [r.core,r.longTail,r.text,platformName(r.platform),r.sample ? r.sample.channel === "unknown" ? "渠道未知" : "已测" : "待测",r.sample?entryLabel(r.sample):"",r.sample?.model || "",
      r.sample?dateLabel(r.sample.date):"",r.sample?(r.sample.mentioned?"提及":"未提及"):"",r.sample?.recommendation || "",r.sample?.verdict?verdictLabels[r.sample.verdict]:"",
      r.sample?String(r.sample.sources):"",r.sample?String(r.sample.citations):"",r.sample?.conversation || "",r.url?new URL(r.url,location.origin).href:""])];
  const url=URL.createObjectURL(new Blob(["\uFEFF"+cells.map(r => r.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download=brand+"-实测与待办明细.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function ObservationDetails({data,id,revision,platform,core}: {data:ClientReportIndex;id:string;revision:number;platform:string;core:string}) {
  const { params, update } = useReportQuery();
  const view = params.get("view");
  const mode = view === "pending" || view === "error" ? view : "all";
  const source = params.get("entry") || "", term = params.get("find") || "";
  const natural = params.get("scope") === "natural";
  const allowOriginals = data.delivery?.originals !== false;
  const all=useMemo(() => {
    const result:Detail[]=[];
    for(const q of data.questions) {
      if (core && q.core !== core) continue;
      if (natural && (!q.enabled || q.kind!=="自然发现")) continue;
      const common={core:q.core,longTail:q.longTail,text:q.text};
      for(const s of q.observations) {
        if (natural && s.channel==="unknown") continue;
        if (!platform || platform===s.platform) result.push({...common,key:`obs-${q.index}-${s.position}`,platform:s.platform,sample:s,url:allowOriginals?`/client-report/${id}/snapshot/${revision}/${q.index}/${s.position}`:""});
      }
      for(const p of q.platforms) if(q.enabled && !p.samples && (!platform || p.id===platform)) result.push({...common,key:`pending-${q.index}-${p.id}`,platform:p.id,url:""});
    }
    return result.sort((a,b)=>(b.sample?.date || "").localeCompare(a.sample?.date || ""));
  },[data,id,revision,platform,core,allowOriginals,natural]);
  const groups = useMemo(() => {
    const termLower = term.trim().toLowerCase();
    const matched = all.filter(r => {
      if (termLower && ![r.core,r.longTail,r.text,platformName(r.platform)].join(" ").toLowerCase().includes(termLower)) return false;
      const s = r.sample;
      if (!s) return true;
      switch (source) {
        case "unrecorded": return s.channel==="unknown";
        case "app": return s.channel==="official_app";
        case "web": return s.channel==="official_web";
        case "unknown": return s.channel==="official_web" && !s.device;
        case "desktop": case "mobile": return s.device===source;
        case "api": return s.channel==="api";
        case "cited": return Boolean(s.citations);
        case "link": return Boolean(s.sources);
        default: return true;
      }
    });
    return {
      all: matched.filter(r => r.sample),
      pending: matched.filter(r => !r.sample),
      error: matched.filter(r => r.sample?.verdict==="incorrect_info")
    };
  },[all,source,term]);
  const tabs=[{id:"all",name:"回答明细",count:groups.all.length},{id:"pending",name:"待补测",count:groups.pending.length},
    {id:"error",name:"待纠错",count:groups.error.length}];
  const rows = groups[mode];
  const limit=12;
  const page=reportPage(params.get("evidencePage"),rows.length,limit);
  return <section id="evidence" className={styles.section}><h2>{core ? core + " · 实测与待办明细" : "实测与待办明细"}</h2>
    {natural && <div className={styles.scope}>
      <strong>仅看已启用的自然问法</strong>
      <button type="button" onClick={()=>update({scope:undefined,entry:undefined,view:undefined,platform:undefined,core:undefined,find:undefined,evidencePage:undefined})}>返回全部口径</button>
    </div>}
    <div className={styles.tabs}>{tabs.map(t=><button key={t.id} aria-pressed={mode===t.id} onClick={()=>update({view:t.id==="all"?undefined:t.id,evidencePage:undefined})}>{t.name}（{t.count}）</button>)}</div>
    <div className={styles.filters}><input type="search" aria-label="搜索实测与待办明细" placeholder="搜索明细中的关键词、问法或平台" value={term} onChange={e=>update({find:e.target.value,evidencePage:undefined})}/>
      {mode!=="pending" && <select aria-label="筛选取样入口和来源" value={source} onChange={e=>update({entry:e.target.value,evidencePage:undefined})}>
        <option value="">全部入口与来源</option><option value="api">模型 API</option><option value="unrecorded">渠道未知</option><option value="web">官网 · 全部</option><option value="app">官方应用</option><option value="desktop">电脑端 · 官网及应用</option><option value="mobile">移动端 · 官网及应用</option><option value="unknown">官网 · 设备未记录</option><option value="link">含回答内网址</option><option value="cited">含平台标注引用</option></select>}
      <button className={styles.exportBtn} disabled={!rows.length} onClick={()=>exportDetails(rows,data.brand)}>导出当前明细 CSV</button></div>
    <p className={styles.matchCount} aria-live="polite">匹配 {rows.length} 条{mode==="pending"?"待补任务":mode==="error"?"待纠错记录":"回答"}{natural && mode==="all" && " · "+rows.filter(r=>r.sample?.recommendation==="明确推荐").length+" 份明确推荐"}{rows.length > 0 && " · 第 " + page + " / " + Math.ceil(rows.length/limit) + " 页"}</p>
    {rows.slice((page-1)*limit,page*limit).map((r)=><div className={styles.detailRow} key={r.key}>
      <div><b>{r.core || "待补核心词"}</b><small>{r.longTail}</small></div><div>{r.text}<small>{platformName(r.platform)} · {r.sample?entryLabel(r.sample)+" · "+dateLabel(r.sample.date):"待补测"}</small></div>
    <div>{r.sample && <small>{r.sample.recommendation || (r.sample.mentioned ? "提及母品牌" : "未提及母品牌")} · {r.sample.sourceStatus}</small>}{r.sample?.verdict && <small>{verdictLabels[r.sample.verdict]}</small>}{r.url && <a href={r.url} target="_blank" rel="noreferrer">查看回答快照 ↗</a>}{r.sample?.conversation && <a href={r.sample.conversation} target="_blank" rel="noreferrer">官方会话 ↗</a>}</div>
    </div>)}
    {!rows.length && <p className={styles.empty}>当前筛选范围内没有记录。</p>}
    <ReportPagination count={rows.length} size={limit} page={page} pageKey="evidencePage" section="evidence" label="明细"/>
  </section>;
}
