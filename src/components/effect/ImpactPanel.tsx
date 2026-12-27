"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandProfile, ProbeResult } from "@/types/geo";
import { productFetch } from "@/lib/business/client";
import {
  correctionAdvice,
  impactCsv,
  impactData,
  periods,
  points,
  surfaces,
  type Impact,
  type Period,
  type Surface,
} from "@/lib/geo/impact";
import { questionProgress } from "@/lib/geo/questionProgress";
import { beijingDay } from "@/lib/geo/clientReport";
import { downloadBlob } from "@/lib/geo/exportText";
import { answerSources } from "@/lib/geo/verification";
import { rivalRecommendations } from "@/lib/geo/analyzeAnswer";
import { KeywordDirectory } from "@/components/client-report/KeywordDirectory";
import { extraRows, extraTerms, observationSummary, promptTerms, questionOrigin } from "@/lib/geo/keywordDirectory";
import { EnterprisePanel } from "./EnterprisePanel";
import { ImpactBrief, advise, periodLabel, yuan, type Results } from "./ImpactBrief";
import s from "./ImpactPanel.module.css";

type Card = Impact["cards"][number];
type Metric = Impact["metrics"][number];
const tabs = ["买家问题", "关键词与提问", "平台与竞品", "执行进度", "经营回报", "企业复盘"] as const;
const tone = (delta: number | null) => (!delta ? "" : delta > 0 ? s.up : s.down);
const original = (row: ProbeResult) => "/probes#answer-" + encodeURIComponent(row.id);
const fraction = (r: Pick<Metric, "count" | "total">) => (r.total ? r.count + "/" + r.total : "—");
function useBusiness(id: string, days: Period, day: string) {
  const [results, setResults] = useState<Results | null>();
  useEffect(() => {
    let ticket = 0;
    async function reload() {
      const key = ++ticket;
      setResults(undefined);
      try {
        const query = new URLSearchParams({ brandId: id, summaryDays: String(days) });
        const r = await productFetch("/api/geo/referral?" + query, { cache: "no-store" });
        if (!r.ok) throw Error();
        const response = await r.json();
        if (!response.current) throw Error();
        if (key === ticket) setResults(response);
      } catch {
        if (key === ticket) setResults(null);
      }
    }
    void reload();
    window.addEventListener("flygeo:outcomes", reload);
    window.addEventListener("focus", reload);
    return () => {
      ticket++;
      window.removeEventListener("flygeo:outcomes", reload);
      window.removeEventListener("focus", reload);
    };
  }, [id, days, day]);
  return results;
}
function Compare({ metric: m }: { metric: Metric }) {
  return (
    <span className={tone(m.delta)}>
      {m.delta == null ? "暂无同条件对照" : fraction(m.before) + " → " + fraction(m.after) + " · " + points(m.delta)}
    </span>
  );
}
function Answer({ rows, title, question = false }: { rows: ProbeResult[]; title: string; question?: boolean }) {
  const [selected, setIndex] = useState<number>();
  const flagged = rows.findIndex((r) => r.humanReview?.verdict === "incorrect_info");
  const index = selected !== undefined && rows[selected] ? selected : Math.max(0, flagged);
  const row = rows[index];
  if (!row) return null;
  const links = answerSources(row);
  return (
    <div className={s.answer}>
      <div className={s.between}>
        <strong>{title}</strong>
        {rows.length > 1 && (
          <select aria-label={title + "样本"} value={index} onChange={(e) => setIndex(Number(e.target.value))}>
            {rows.map((r, j) => (
              <option key={j} value={j}>
                {j + 1}/{rows.length} · {r.recommendation}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className={s.note}>
        {beijingDay(row.createdAt)} · {row.engineName} · {row.model}
      </div>
      {question && <p className={s.original}>{row.promptText}</p>}
      <blockquote>{row.answerText}</blockquote>
      {row.humanReview?.verdict === "incorrect_info" && row.humanReview.note && (
        <p className={s.down}>内部核验记录 · {row.humanReview.note}</p>
      )}
      <div className={s.between}>
        <Link href={original(row)}>查看完整原答 ↗</Link>
        <b>
          {row.humanReview ? "人工核验 · " : ""}
          {row.recommendation}
        </b>
      </div>
      {links.providerLinks.length > 0 && (
        <details>
          <summary>平台引用 {links.providerLinks.length} 条</summary>
          {links.providerLinks.map((link) => (
            <a key={link} href={link} target="_blank" rel="noreferrer">
              {link} ↗<br />
            </a>
          ))}
        </details>
      )}
    </div>
  );
}

function Series({ card }: { card: Card }) {
  const series = card.series;
  if (series.length < 2) return null;
  const x = (i: number) => 6 + (288 * i) / (series.length - 1);
  const y = (n: number, d: number) => 56 - (48 * n) / d;
  return (
    <figure className={s.chart}>
      <figcaption>明确推荐 · 最近 {series.length} 次同条件观察</figcaption>
      <svg viewBox="0 0 300 64" aria-hidden="true" preserveAspectRatio="none">
        {[8, 32, 56].map((h) => (
          <path key={h} d={"M6 " + h + "h288"} stroke="var(--border-strong)" strokeDasharray="3 3" />
        ))}
        <polyline
          points={series.map((p, i) => x(i) + "," + y(p.count, p.total)).join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        {series.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.count, p.total)} r="3" fill="currentColor" />
        ))}
      </svg>
      <div className={s.sequence}>
        {series.map((p, i) => (
          <span key={i} title={beijingDay(p.at)}>
            {beijingDay(p.at).slice(5)}
            <br />
            <b>
              {p.count}/{p.total}
            </b>
          </span>
        ))}
      </div>
    </figure>
  );
}
function Detail({ card, brand, now }: { card: Card; brand: BrandProfile; now: number }) {
  const actions = useGeoStore((state) => state.actionItems),
    articles = useGeoStore((state) => state.articles);
  const [copy, setCopy] = useState("");
  const [fallback, setFallback] = useState("");
  const row = card.current.find((p) => p.humanReview?.verdict === "incorrect_info") ?? card.current[0];
  const next = row && questionProgress(row, actions, articles, now, card.prompt.id);
  const rival = card.current
    .filter((p) => p.humanReview?.verdict !== "incorrect_info")
    .flatMap((p) => rivalRecommendations(p, brand).map((item) => ({ p, item })))[0];
  const todo = card.errors
    ? correctionAdvice(card.kind)
    : card.kind === "需上文"
      ? "先确认用户问的是什么。保留原话，把补全对象后的问法另存为候选，单独复测。"
      : card.negatives.length
        ? "检查劝退原话和适用限制，区分真实不适用与信息错误。"
        : !row
          ? "用原题建立第一轮有效样本。"
          : card.delta !== null && card.delta < 0
            ? "复查本轮少了哪些推荐理由，优先核实价格和使用限制。"
            : !card.n && rival
              ? "核对对方被选中的使用条件，补一份自己的适用和不适用案例。"
              : card.n
                ? "下一轮保留相同设置，核对推荐理由是否仍然准确。"
                : "补一个真实案例，说明适用人群、实际步骤和限制，再按原题验证。";
  async function write(task: boolean) {
    const msg = task
      ? [card.text, card.status, todo, next?.status, card.reason].filter(Boolean).join("\n")
      : card.text;
    try {
      await navigator.clipboard.writeText(msg);
      setCopy(task ? "已复制任务，未发送。" : "已复制。请开新对话粘贴，单次回答仅供体验。");
      setFallback("");
    } catch {
      setFallback(msg);
      setCopy("请手动复制。");
    }
  }
  const paired = card.after.length > 0;
  return (
    <article className={s.detail}>
      <div className={s.between}>
        <strong>
          {card.kind}　/　{card.status}
        </strong>
        <button onClick={() => write(false)}>复制原题，自己问一次</button>
      </div>
      <h3>{card.text}</h3>
      {copy && (
        <p role="status" className={s.note}>
          {copy}
        </p>
      )}
      {fallback && <textarea readOnly aria-label="手动复制" value={fallback} onFocus={(e) => e.target.select()} />}
      <p>
        {paired ? (
          <>
            配对样本每期 {card.after.length} 份　<b className={tone(card.delta)}>{points(card.delta)}</b>
          </>
        ) : (
          card.reason
        )}
      </p>
      <Series card={card} />
      <div className={paired ? s.pair : ""}>
        {paired && <Answer rows={card.before} title="前次" />}
        <Answer rows={paired ? card.after : card.current} title={paired ? "本次" : "本期观察"} />
      </div>
      {paired && card.current.length > card.after.length && (
        <details>
          <summary>另有 {card.current.length - card.after.length} 份仅作观察</summary>
          <Answer rows={card.current.filter((p) => !card.after.includes(p))} title="未配对" />
        </details>
      )}
      {card.negatives.length > 0 && (
        <details open>
          <summary>明确不推荐 · {card.negatives.length} 份，核对是否有适用限制</summary>
          <Answer rows={card.negatives} title="劝退原话" />
        </details>
      )}
      {rival && (
        <p className={s.reason}>
          同题获荐 · {rival.item.name}　{rival.item.quote}　<Link href={original(rival.p)}>核实上下文 ↗</Link>
        </p>
      )}
      <div className={s.action}>
        <b>下一步　</b>
        {todo}
        <div className={s.between}>
          <Link href={next?.href || "/probes#question-bank"}>{next?.label || "去监测题库"} →</Link>
          <button onClick={() => write(true)}>复制团队任务</button>
        </div>
        {next && <small>{next.status}</small>}
      </div>
    </article>
  );
}
function Scenes({
  data,
  brand,
  initial,
  question,
}: {
  data: Impact;
  brand: BrandProfile;
  initial: string;
  question: string;
}) {
  const [filter, setFilter] = useState(initial);
  const [query, setQuery] = useState("");
  const [selected, select] = useState(question);
  const list = data.cards.filter(
    (c) =>
      (filter === "全部" || (filter === "重点变化" ? c.flagged : filter === c.kind || filter === c.status)) &&
      c.text.includes(query.trim()),
  );
  const card = list.find((c) => c.text === selected) ?? list[0];
  return (
    <div className={s.scenes}>
      <div>
        <div className={s.between}>
          <b>购买场景 · {list.length}</b>
          <select aria-label="按问题类型筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {[
              "全部",
              "重点变化",
              "自然发现",
              "产品归属",
              "品牌点名",
              "需上文",
              ...new Set(data.alerts.map((c) => c.status)),
            ].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        <input
          type="search"
          aria-label="查找购买场景"
          placeholder="搜索原题"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className={s.list}>
          {list.map((c) => (
            <button key={c.text} aria-pressed={card === c} onClick={() => select(c.text)}>
              <span className={c.risk ? s.down : c.delta && c.delta > 0 ? s.up : ""}>{c.status}</span>　{c.kind}
              <strong>{c.text}</strong>
              {c.current.length > 0 && (
                <small>
                  本期 {c.current.length} 份　{c.delta === null ? "仅观察" : points(c.delta)}
                </small>
              )}
            </button>
          ))}
        </div>
      </div>
      {card ? <Detail card={card} key={card.text} brand={brand} now={data.span.to} /> : <p>暂无符合条件的题目。</p>}
    </div>
  );
}
function Comparison({ data }: { data: Impact }) {
  const own = data.metrics[0];
  return (
    <div className={s.pair}>
      <div>
        <h3>平台表现</h3>
        <p className={s.note}>同一入口下分开统计。展开可查看本期每一份原答。</p>
        {data.entries.map((m) => (
          <details key={m.label} className={s.item}>
            <summary>
              {m.label}　<b>{fraction(m)}</b>
              <div className={s.bar}>
                <i style={{ width: (m.percent || 0) + "%" }} />
              </div>
              <Compare metric={m} />
            </summary>
            <Answer rows={m.rows} title="该入口" question />
          </details>
        ))}
        {!data.entries.length && <p>本期暂无自然问法样本。</p>}
      </div>
      <div>
        <h3>同一批回答里，谁获荐了？</h3>
        <p className={s.note}>按当前追踪名单回算，同一份回答可以推荐多个品牌。尚未人工判定的待判断回答不计入分母。</p>
        <div className={s.item}>
          <b>
            {data.brand} · 本品牌　{fraction(own)}
          </b>
          <br />
          <Compare metric={own} />
        </div>
        {data.rivals.map((m) => (
          <div key={m.label} className={s.item}>
            <b>
              {m.label}　{fraction(m)}
            </b>
            　
            {own.total > 0 && (
              <span>
                本品牌{m.count > own.count ? "少" : m.count < own.count ? "多" : "持平"}
                {m.count !== own.count && Math.abs(m.count - own.count) + " 份"}
              </span>
            )}
            <div className={s.bar}>
              <i style={{ width: (m.percent || 0) + "%" }} />
            </div>
            <Compare metric={m} />
            {m.reason && m.row && (
              <p className={s.reason}>
                {m.reason.quote}　<Link href={original(m.row)}>查看原话 ↗</Link>
              </p>
            )}
          </div>
        ))}
        <Link href="/competitors">管理竞品与别名 →</Link>
      </div>
    </div>
  );
}
function Business({ results }: { results: Results | null | undefined }) {
  const [cost, setCost] = useState("");
  if (!results)
    return <p role="status">{results === null ? "汇总读取失败，请检查登录状态或刷新页面。" : "正在读取经营记录…"}</p>;
  const { current: c, previous: p } = results;
  const fen = /^\d{1,9}(?:\.\d{1,2})?$/.test(cost) ? Math.round(Number(cost) * 100) : null;
  return (
    <div>
      <div className={s.grid}>
        {(
          [
            ["AI 来源访问", "visits"],
            ["关联有效咨询", "linkedLeads"],
            ["关联订单", "linkedOrders"],
            ["已填实付合计", "paidFen"],
          ] as const
        ).map(([title, k]) => (
          <div key={k}>
            <span>{title}</span>
            <strong>{k === "paidFen" ? yuan(c.paidFen) : c[k]}</strong>
            {p && <small>前期 {k === "paidFen" ? yuan(p.paidFen) : p[k]}</small>}
          </div>
        ))}
      </div>
      <p className={s.note}>
        {p && "前期 " + p.first + " 至 " + p.last + "。"}本期已填金额 {c.pricedOrders}/{c.linkedOrders} 笔，另有{" "}
        {c.unmatched} 条无法归因。按业务发生日期统计。此处涵盖全部 AI 来源，不按上方平台拆分，关联不能证明成交由 AI
        促成。
      </p>
      {!c.visits && <p>尚无已识别来源的访问。先确认网站已接入统计，零记录不能说明没有客户。</p>}
      <div className={s.cost}>
        <label>
          本期 GEO 总投入（元）{" "}
          <input
            inputMode="decimal"
            placeholder="试算，不保存"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </label>
        <span>
          每条关联咨询成本　
          <b>{fen === null || !c.linkedLeads ? "待补投入或关联咨询" : yuan(Math.round(fen / c.linkedLeads))}</b>
        </span>
      </div>
      {cost && fen === null && <p role="alert">请用非负金额，保留最多两位小数。</p>}
      <a href="#referral-outcomes">接入来源统计、登记咨询或已支付订单 →</a>
    </div>
  );
}
function Work({ data }: { data: Impact }) {
  const [limit, setLimit] = useState(10);
  return (
    <div>
      <h3>品牌执行时间线</h3>
      <p className={s.note}>按全品牌统计，登记时间可能晚于实际发布。工作量与效果分开核对。</p>
      {data.due.map((a) => (
        <p key={a.id}>
          <a href={"#article-" + encodeURIComponent(a.id)}>复测到期 · {a.title} →</a>
        </p>
      ))}
      {data.timeline.slice(0, limit).map((e, i) => (
        <div className={s.event} key={i}>
          <time>{beijingDay(e.date)}</time>
          <b>{e.kind}</b>
          <Link href={e.href}>{e.title} ↗</Link>
        </div>
      ))}
      {data.timeline.length > limit && <button onClick={() => setLimit(limit + 20)}>查看更多</button>}
      {data.timeline.length === 0 && (
        <p>
          本期暂无排期、稿件或复测记录。<Link href="/actions">查看行动清单 →</Link>
        </p>
      )}
    </div>
  );
}

function Panel({
  brand,
  compact,
  days,
  onDays,
  surface,
  onSurface,
  now,
}: {
  brand: BrandProfile;
  compact: boolean;
  days: Period;
  onDays: (n: Period) => void;
  surface?: Surface;
  onSurface: (id: Surface) => void;
  now: number;
}) {
  const probes = useGeoStore((state) => state.probes),
    prompts = useGeoStore((state) => state.prompts);
  const probeRuns = useGeoStore((state) => state.probeRuns),
    articles = useGeoStore((state) => state.articles);
  const actionItems = useGeoStore((state) => state.actionItems);
  const keywordAssets = useGeoStore((s) => s.keywordAssets),
    keywordPools = useGeoStore((s) => s.keywordPools),
    questionSources = useGeoStore((s) => s.questionSources);
  const [question, setQuestion] = useState("");
  const [selectedMetric, setMetric] = useState("");
  const [focus, setFocus] = useState("全部");
  const [tab, setTab] = useState<(typeof tabs)[number]>("买家问题");
  useEffect(() => {
    if (!compact && surface === "official_web" && new URLSearchParams(location.search).get("monitor") === "1") {
      setTab("企业复盘");
      document.getElementById("impact-tabs")?.scrollIntoView({block:"start"});
    }
  }, [compact, surface]);
  const data = useMemo(
    () =>
      impactData(
        { brand, probes, prompts, probeRuns, articles, actionItems },
        days,
        Math.max(now, Date.now()),
        surface,
      ),
    [brand, probes, prompts, probeRuns, articles, actionItems, days, now, surface],
  );
  const directory = useMemo(() => {
    if (compact) return [];
    const byText = new Map(data.cards.map((c) => [c.text, c]));
    const questions = prompts
      .filter((p) => p.brandId === brand.id)
      .map((p) => {
        const observations = byText.get(p.text.trim())?.current ?? [];
        const q = {
          origin: p.origin,
          originalCount: new Set(p.originalSources).size,
          seedCount: new Set(p.expansionSources).size,
        };
        return {
          ...promptTerms(p, brand.categories),
          questionKind: p.questionKind,
          source: questionOrigin(q),
          originalCount: q.originalCount,
          status: p.enabled ? "已启用" : "候选",
          intent: p.intent,
          observations: p.enabled
            ? observationSummary(observations.map((r) => ({ ...r, channel: r.observationChannel })))
            : "未纳入本期统计",
        };
      });
    return [
      ...questions,
      ...extraRows(extraTerms(brand.id, { keywordAssets, keywordPools, questionSources, prompts })),
    ];
  }, [compact, data.cards, brand, prompts, keywordAssets, keywordPools, questionSources]);
  const results = useBusiness(brand.id, days, beijingDay(now));
  const metric = data.metrics[0];
  const activeMetric = data.metrics.find((m) => m.label === selectedMetric);
  const signal = data.alerts[0];
  const low = metric.total > 0 && metric.total < 5;
  function showStatus(status: string, text = "") {
    setQuestion(text);
    setMetric("");
    setFocus(status);
    setTab("买家问题");
    requestAnimationFrame(() => document.getElementById("impact-tabs")?.scrollIntoView({ block: "start" }));
  }
  const more = "/effect?days=" + days + "&entry=" + data.surface + "#impact";
  const status = data.errors
    ? data.errors + " 份回答有误，建议先核对"
    : !data.cards.length
      ? "先选买家下单前最常问的问题"
      : !data.sampled
        ? "所选入口还没有本期回答"
        : !metric.total
          ? "缺少可判定的自然问法回答"
          : !data.matched
            ? "已看到推荐情况，变化待验证"
            : metric.delta === 0
              ? "同条件样本的推荐比例持平"
              : "同条件样本的推荐比例" + (metric.delta! > 0 ? "上升" : "下降");
  return (
    <section className={"fg-card " + s.panel} id="impact" aria-label="品牌优化成果">
      <div className={s.between}>
        <div className={s.overline}>品牌优化成果　/　{periodLabel(data)}</div>
        <div className={s.controls}>
          <select
            value={data.surface}
            aria-label="效果统计入口"
            onChange={(e) => onSurface(e.target.value as Surface)}
          >
            {data.counts.map((c) => (
              <option key={c.id} value={c.id}>
                {surfaces[c.id]} · {c.n} 份
              </option>
            ))}
          </select>
          <select value={days} aria-label="效果统计周期" onChange={(e) => onDays(Number(e.target.value) as Period)}>
            {periods.map((n) => (
              <option key={n} value={n}>
                {n ? "近 " + n + " 天" : "全部时间"}
              </option>
            ))}
          </select>
        </div>
      </div>
      <h2>{status}</h2>
      {compact && signal && (
        <p className={s.spotlight}>
          {signal.status}　{signal.text}
        </p>
      )}
      <p className={s.note}>
        已测 {data.sampled}/{data.cards.length} 道启用题 · 自然问法 {data.current.length} 份
        {data.current.length > metric.total ? "（待判断 " + (data.current.length - metric.total) + " 份）" : ""} ·{" "}
        {data.matched} 道可比 · 每侧 {data.after.length} 份
        {(low || (data.after.length > 0 && data.after.length < 5)) && " · 小样本，仅作观察"}
      </p>
      <div className={s.grid}>
        {data.metrics.map((m) => (
          <div key={m.label}>
            {m.evidence.length ? (
              <button
                aria-label={m.label}
                aria-expanded={selectedMetric === m.label}
                className={s.metricLink}
                onClick={() => setMetric(m.label === selectedMetric ? "" : m.label)}
              >
                {m.label}
              </button>
            ) : (
              <span>{m.label}</span>
            )}
            <strong>
              {m.percent == null ? "—" : m.total < 5 ? fraction(m) : m.percent + "%"}{" "}
              {m.total >= 5 && <small>{fraction(m)}</small>}
            </strong>
            {m.label === "官网被引用" && !m.total ? (
              <small>
                {data.surface !== "api"
                  ? "官网与应用不推测平台引用"
                  : !data.official
                    ? "请先登记品牌官网"
                    : "暂无已确认检索"}
              </small>
            ) : (
              <Compare metric={m} />
            )}
          </div>
        ))}
      </div>
      {!!activeMetric?.evidence.length && (
        <Answer
          key={activeMetric.label}
          rows={activeMetric.evidence}
          title={activeMetric.label + " · 命中原答"}
          question
        />
      )}
      <div className={s.between}>
        <p className={s.note}>
          {data.entries.length ? "有明确推荐的入口 " + data.reached + "/" + data.entries.length : "自然问法入口待测"}
          　·　人工核验 {data.reviews} 份，标错 {data.errors} 份
          {results && (
            <>
              　·　全品牌关联咨询 {results.current.linkedLeads} 条，订单 {results.current.linkedOrders} 笔
            </>
          )}
        </p>
        {compact && <Link href={more}>查看对照、竞品和经营回报 →</Link>}
      </div>
      {data.alerts.length > 0 && (
        <div className={s.notices} role="status">
          <b>重点提醒</b>{" "}
          {[...new Set(data.alerts.map((c) => c.status))].map((name) => {
            const n = data.alerts.filter((c) => c.status === name).length;
            if (!n) return null;
            return compact ? (
              <span key={name}>
                {name} {n} 题
              </span>
            ) : (
              <button key={name} onClick={() => showStatus(name)}>
                {name} {n} 题 ↓
              </button>
            );
          })}
        </div>
      )}
      {!data.sampled && <Link href="/probes#question-bank">选择原题，准备实测 →</Link>}
      {!compact && (
        <>
          <details className={s.method}>
            <summary>这些数字怎么算？</summary>
            <p>
              时间按北京日历计算，今天尚未结束。入口选择器统计期间有效历史回答。上方百分比只看未点名的启用题，缺少明确对象的追问单列。明确推荐与前三排除待判断，前三只认明确列出的序号。官网引用仅指服务商确认检索并返回该品牌官网链接。人工标错包含所有题型，不能推算整体准确率。
            </p>
            <p>
              {data.surface === "api"
                ? "API 取各题本期末轮。对比紧邻的上一轮，可早于所选时间。轮次不完整、模型或检索条件改变时取消配对。"
                : "官网与应用各自按独立会话计数。用相邻等长日历周期，同一原题、平台、地区、模式、模型、登录状态和设备各至少 3 份且数量相同才比较。全部时间只展示累计观察。"}
            </p>
            <p>
              变化只按配对样本计算，分母可能小于本期总量。本轮新获荐指配对从零到有。样本少于 5 份时主指标只显示数量，5
              份也不代表统计显著。不同题目的复测时间可能不同，不能当成全平台排名或发稿因果证明。
            </p>
          </details>
          <div className={s.verdict}>
            <b>下一笔投入</b>
            <span>{advise(data, results ?? undefined)}</span>
          </div>
          <nav id="impact-tabs" className={s.tabs} aria-label="成果明细">
            {tabs.map((name) => (
              <button
                key={name}
                aria-pressed={tab === name}
                onClick={() => {
                  setTab(name);
                  setFocus("全部");
                  setQuestion("");
                }}
              >
                {name}
              </button>
            ))}
          </nav>
          {tab === "买家问题" ? (
            <Scenes key={focus + question} data={data} brand={brand} initial={focus} question={question} />
          ) : tab === "关键词与提问" ? (
            <KeywordDirectory
              brand={brand.name}
              period={periodLabel(data) + " · " + surfaces[data.surface] + " · 词库按当前资料列出"}
              rows={directory}
              inspect={(text) => {
                if (data.cards.some((c) => c.text === text)) showStatus("全部", text);
                else location.assign("/probes#question-bank");
              }}
            />
          ) : tab === "平台与竞品" ? (
            <Comparison data={data} />
          ) : tab === "执行进度" ? (
            <Work data={data} />
          ) : tab === "企业复盘" ? (
            <EnterprisePanel brand={brand} surface={data.surface} now={Math.max(now,Date.now())} />
          ) : (
            <Business results={results} />
          )}
          {tab !== "企业复盘" && <div className={s.exports}>
            <button
              onClick={() => {
                setTab("关键词与提问");
                document.getElementById("impact-tabs")?.scrollIntoView();
              }}
            >
              查看完整词表与提问 →
            </button>
            <ImpactBrief rows={directory} data={data} results={results ?? undefined} />
            <button
              onClick={() =>
                downloadBlob(impactCsv(data), "FlyGEO-逐题变化-" + beijingDay(now) + ".csv", "text/csv;charset=utf-8")
              }
            >
              导出逐题变化 CSV
            </button>
          </div>}
        </>
      )}
    </section>
  );
}
export function ImpactPanel({ brand, compact = false }: { brand: BrandProfile; compact?: boolean }) {
  const [surface, setSurface] = useState<Surface>();
  const [days, setDays] = useState<Period>(30);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!compact) {
      const params = new URLSearchParams(location.search);
      const entry = params.get("entry");
      if (entry && Object.hasOwn(surfaces, entry)) setSurface(entry as Surface);
      const n = Number(params.get("days"));
      if (params.has("days") && periods.includes(n as Period)) setDays(n as Period);
    }
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, [compact]);
  return (
    <Panel
      key={brand.id + "/" + days + "/" + surface}
      brand={brand}
      compact={compact}
      surface={surface}
      days={days}
      onDays={setDays}
      onSurface={setSurface}
      now={now}
    />
  );
}
