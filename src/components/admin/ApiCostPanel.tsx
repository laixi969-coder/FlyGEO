"use client";

import { useEffect, useMemo, useState } from "react";
import { Settings2 } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import { compareUsage, formatCost as money, rateKey, serviceTargets, shiftCalendarDays, summarizeUsage, type UsageSummary, type UsageReceipt, type UsageTarget, type UsageRates } from "@/lib/geo/apiUsage";
import { readUsageSince } from "@/lib/geo/usageLedger";
import type { DailySamples } from "@/lib/geo/adminOverview";
import { isCustomerAccount } from "@/data/pricing";
import { MonthlyApiBudget } from "./MonthlyApiBudget";
import { CustomerOperations } from "./CustomerOperations";
import styles from "./AdminOverview.module.css";

const count = new Intl.NumberFormat("zh-CN");
const dateLabel = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
type RankedRow = ReturnType<typeof summarizeUsage>["rows"][number];
type Metric = "cost" | "tokens" | "calls";

const featureNames: Record<string, string> = {
  probe: "多引擎探测", content: "稿件生成", "brand-advisor": "建档与问句顾问",
  "brand-intake": "品牌资料导入", "comment-audit": "评论分析", "competitor-identity": "竞品识别",
  "fact-card": "事实卡生成", "keyword-decompose": "关键词拆解", "keyword-mining": "关键词挖掘",
  "keyword-radar": "关键词雷达", "marketing-report": "营销报告", "test-engine": "模型连通测试",
};

function amount(row: RankedRow, sort: Metric) {
  if (sort === "cost") return row.priced ? row.cost : -1;
  if (sort === "tokens") return row.inputsReported || row.outputsReported ? row.input + row.output : -1;
  return row.calls;
}

function RateForm({ targets, rates, names }: { targets: UsageTarget[]; rates: UsageRates; names: Map<string, string> }) {
  const [key, setKey] = useState(rateKey(targets[0]));
  const selected = targets.find(t => rateKey(t) === key) ?? targets[0];
  const [saved, setSaved] = useState("");
  const setRate = useGeoStore(s => s.setApiUsageRate);
  const audit = useGeoStore(s => s.appendAdminAuditLog);
  const service = selected.kind === "service";
  const selectedKey = rateKey(selected);
  const current = rates[selectedKey];
  return <form className={styles.rates} onChange={() => setSaved("")} onSubmit={e => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const input = Number(fields.get("input"));
    const output = service ? 0 : Number(fields.get("output"));
    if (![input, output].every(n => Number.isFinite(n) && n >= 0)) return;
    setRate(selectedKey, { input, output });
    audit("更新 API 参考单价", `${names.get(selected.provider) ?? selected.provider} · ${selected.model}`);
    setSaved("已保存，当前参考单价已应用到所选周期。");
  }}>
    <label>服务商 / 模型或接口<select value={selectedKey} onChange={e => setKey(e.target.value)}>
      {targets.map(t => <option key={rateKey(t)} value={rateKey(t)}>{names.get(t.provider) ?? t.provider} · {t.model}</option>)}
    </select></label>
    <label>{service ? "元 / 次" : "输入 · 元 / 百万 Token"}<input key={selectedKey + "in"} required type="number" step="any" min="0" name="input" defaultValue={current?.input} placeholder="待填写" /></label>
    {!service && <label>输出 · 元 / 百万 Token<input key={selectedKey + "out"} required type="number" step="any" min="0" name="output" defaultValue={current?.output} placeholder="待填写" /></label>}
    <button className="fg-btn-primary px-3 py-1.5 text-xs" type="submit">保存参考价</button>
    <p className={styles.hint} role="status">{saved || "按合同填写人民币参考价，缓存折扣、阶梯价和模型内置工具附加费以供应商账单为准。"}</p>
  </form>;
}

function CostAnalysis({ data, names }: { data: ReturnType<typeof summarizeUsage>; names: Map<string, string> }) {
  const [kind, setKind] = useState<UsageTarget["kind"]>("model");
  const [metric, setMetric] = useState<Metric>("cost");
  const [dayMetric, setDayMetric] = useState<"cost" | "calls">("cost");
  const [selectedDay, setDay] = useState(0);
  const ranked = data.rows.filter(row => row.kind === kind);
  const sort = kind === "service" && metric === "tokens" ? "calls" : metric;
  ranked.sort((a, b) => amount(b, sort) - amount(a, sort) || a.model.localeCompare(b.model));
  const subtotal = ranked.reduce((sum, row) => sum + row.cost, 0);
  const first = ranked[0];
  const peak = Math.max(0, ...data.daily.map(d => d[dayMetric]));
  const current = data.daily.find(d => d.day === selectedDay) ?? data.daily[data.daily.length - 1];
  return <div className={styles.costBody}>
    <div>
      <h4>API 每日消耗</h4>
      <div className={styles.switch} role="group" aria-label="每日消耗指标">
        <button type="button" aria-pressed={dayMetric === "cost"} onClick={() => setDayMetric("cost")}>预估费用</button>
        <button type="button" aria-pressed={dayMetric === "calls"} onClick={() => setDayMetric("calls")}>调用次数</button>
      </div>
      <div className={styles.costBars}>
        {data.daily.map(d => <button key={d.day} type="button" onClick={() => setDay(d.day)}
          onMouseEnter={() => setDay(d.day)} onFocus={() => setDay(d.day)}
          aria-label={`${dateLabel.format(d.day)}，${d.calls} 次调用，${d.priced ? money(d.cost) : "无已估算费用"}，${d.calls - d.priced} 次未估价`}>
          {dayMetric === "cost" && d.calls && !d.priced ? <b>?</b> :
            <i style={{ height: `${peak ? d[dayMetric] / peak * 100 : 0}%` }} />}
        </button>)}
      </div>
      <div className={styles.costReadout}><span>{dateLabel.format(data.daily[0].day)}</span><span>{dateLabel.format(data.daily[data.daily.length - 1].day)}</span></div>
      <p className={styles.hint}>{dateLabel.format(current.day)} · {current.calls} 次 · {current.priced ? money(current.cost) : current.calls ? "费用待估" : "无调用"}{current.calls > current.priced ? ` · ${current.calls - current.priced} 次待估` : ""}</p>
      <h4 className={styles.featureHeading}>业务费用分布</h4>
      <ul className={styles.featureList}>{data.features.map(f => <li key={f.name}>
        <div><span>{featureNames[f.name] ?? f.name}</span><b>{f.priced ? money(f.cost) : "待估价"}</b></div>
        <div className={styles.track}><i style={{ width: `${data.total.cost ? f.cost / data.total.cost * 100 : 0}%` }} /></div>
      </li>)}</ul>
    </div>
    <div>
      <h4>{kind === "model" ? "模型消耗排行" : "外部接口消耗排行"}</h4>
      <div className={styles.costControls}>
        <div className={styles.switch} role="group" aria-label="排行对象">
          <button type="button" aria-pressed={kind === "model"} onClick={() => setKind("model")}>模型</button>
          <button type="button" aria-pressed={kind === "service"} onClick={() => setKind("service")}>搜索与数据接口</button>
        </div>
        <select className={styles.sort} aria-label="排行指标" value={sort} onChange={e => setMetric(e.target.value as Metric)}>
          <option value="cost">按预估费用</option>{kind === "model" && <option value="tokens">按 Token 总量</option>}<option value="calls">按调用次数</option>
        </select>
      </div>
      {first ? <>
        {amount(first, sort) >= 0 && <p className={styles.hint} style={{ marginTop: 8 }}>
          {ranked.filter(row => amount(row, sort) === amount(first, sort)).length > 1 ? "并列首位之一" : "当前首位"} · {first.model}，{sort === "cost" ? `已估算 ${money(first.cost)}` : sort === "calls" ? `调用 ${first.calls} 次` : `已回传 ${count.format(first.input + first.output)} Token`}。
        </p>}
        <div className={styles.costTableWrap}><table className={styles.costTable}>
          <thead><tr><th>服务商 / {kind === "model" ? "模型" : "接口"}</th><th>调用</th>{kind === "model" && <><th>输入 Token</th><th>输出 Token</th></>}<th>预估费用</th><th>费用占比</th><th>待估</th></tr></thead>
          <tbody>{ranked.map(row => <tr key={rateKey(row)}><td><small>{names.get(row.provider) ?? row.provider}</small><b>{row.model}</b></td>
            <td>{count.format(row.calls)}</td>{kind === "model" && <><td>{row.inputsReported ? count.format(row.input) : "—"}</td><td>{row.outputsReported ? count.format(row.output) : "—"}</td></>}
            <td>{row.priced ? money(row.cost) : "待估价"}</td><td>{row.priced && subtotal > 0 ? <>
              {(row.cost / subtotal * 100).toFixed(1)}%<span className={styles.track}><i style={{ width: `${row.cost / subtotal * 100}%` }} /></span>
            </> : "—"}</td><td>{row.calls - row.priced}</td>
          </tr>)}</tbody>
        </table></div>
        <p className={styles.hint}>费用占比按本榜已估算金额计算。</p>
      </> : <p className={styles.costEmpty}>本期暂无此类调用回执。</p>}
    </div>
  </div>;
}

// Isolated worked example for new workspaces. These rates and receipts are never saved.
function exampleUsage(days: number[]) {
  const rates: UsageRates = {};
  const receipts = days.map((day, i) => {
    const items = ["示例模型 A", "示例模型 B"].flatMap((model, j) =>
      Array.from({ length: j ? 2 : 3 + i % 3 }, () => {
        const item = { kind: "model" as const, provider: "示例服务商", model, input: 800 * (i % 4 + 1), output: j ? 1400 : 320 };
        rates[rateKey(item)] = j ? { input: 4, output: 18 } : { input: 1, output: 3 };
        return item;
      }));
    const service = { ...serviceTargets[0], input: null, output: null };
    rates[rateKey(service)] = { input: 0.01, output: 0 };
    return { id: String(day), at: day, feature: i % 3 ? "probe" : "brand-advisor", items: [...items, service] };
  });
  return summarizeUsage(receipts, rates, days);
}

function PeriodComparison({ current, previous, until }: { current: UsageSummary; previous: UsageSummary; until: number }) {
  const change = compareUsage(current, previous);
  const a = previous.total;
  const b = current.total;
  const signed = (n: number) => (n >= 0 ? "+" : "−") + money(Math.abs(n));
  const periodLabel = dateLabel.format(previous.daily[0].day) + " 至 " + dateLabel.format(until);
  return <section className={styles.comparison}>
    <h4>与上期同期对照</h4>
    <p className={styles.hint}>上期 {periodLabel}，截至当地时间 {new Date(until).toLocaleTimeString("zh-CN", {hour: "2-digit", minute: "2-digit"})}。两期采用相同参考价。</p>
    <dl className={styles.comparisonMetrics}>
      <div><dt>上期已估费用</dt><dd>{a.priced ? money(a.cost) : "—"}</dd></div>
      <div><dt>费用变化</dt><dd>{change ? signed(change.delta) : "—"}{change?.percent != null && <small>（{change.percent > 0 ? "+" : ""}{change.percent.toFixed(1)}%）</small>}</dd></div>
      <div><dt>本期每次已估调用</dt><dd>{b.priced ? money(b.cost / b.priced) : "—"}</dd></div>
      <div><dt>本期 / 上期已计价调用</dt><dd>{b.priced}/{b.calls} · {a.priced}/{a.calls}</dd></div>
    </dl>
    <p className={styles.hint}>{!a.calls || !b.calls ? "至少一期缺少调用回执，暂无法比较费用变化。" :
      !change ? "仍有调用待估价，补全两期用量与参考价后可比较费用变化。" :
      change.delta === 0 ? "两期已估费用相同。" :
      `费用${change.delta > 0 ? "增加" : "减少"}最多的模型或接口为 ${change.driver.provider} · ${change.driver.model}（${signed(change.driver.change)}）。`}</p>
  </section>;
}

export function ApiCostPanel({ days }: { days: DailySamples[] }) {
  const [receipts, setReceipts] = useState<UsageReceipt[] | null>(null);
  const [error, setError] = useState(false);
  const [showRates, setShowRates] = useState(false);
  const [example, setExample] = useState(false);
  const rates = useGeoStore(s => s.apiUsageRates);
  const engines = useGeoStore(s => s.engines);
  const tenants = useGeoStore(s => s.adminTenants).filter(isCustomerAccount);
  const [customerId, setCustomerId] = useState("all");
  const dates = useMemo(() => days.map(d => d.day), [days]);
  const previousDates = useMemo(() => dates.map(day => shiftCalendarDays(day, -dates.length)), [dates]);
  const monthDates = useMemo(() => {
    const date = new Date(dates[dates.length - 1]);
    return Array.from({ length: date.getDate() }, (_, i) => new Date(date.getFullYear(), date.getMonth(), i + 1).getTime());
  }, [dates]);
  const start = Math.min(previousDates[0], monthDates[0]);
  useEffect(() => {
    let generation = 0;
    async function load() {
      const version = ++generation;
      try {
        const result = await readUsageSince(start);
        if (version === generation) { setReceipts(result); setError(false); }
      } catch {
        if (version === generation) setError(true);
      }
    }
    setReceipts(null);
    void load();
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("flygeo-usage");
    channel?.addEventListener("message", load);
    window.addEventListener("focus", load);
    window.addEventListener("flygeo-usage", load);
    return () => { generation++; channel?.close(); window.removeEventListener("focus", load); window.removeEventListener("flygeo-usage", load); };
  }, [start]);
  const snapshot = useMemo(() => {
    const now = Date.now();
    const all = receipts ?? [];
    const scoped = customerId === "all" ? all : all.filter(r => (r.tenantId ?? "") === customerId);
    const workspace = summarizeUsage(all, rates, dates, now);
    const previousEnd = shiftCalendarDays(now, -dates.length);
    return { workspace, month: summarizeUsage(all, rates, monthDates, now), current: scoped === all ? workspace : summarizeUsage(scoped, rates, dates, now),
      previous: summarizeUsage(scoped, rates, previousDates, previousEnd), previousEnd };
  }, [receipts, rates, dates, previousDates, monthDates, customerId]);
  const { current: real } = snapshot;
  const data = useMemo(() => example ? exampleUsage(dates) : real, [example, dates, real]);
  const selectCustomer = (id: string) => { setCustomerId(id); setExample(false); };
  const names = new Map(engines.map(e => [e.id, e.shortName]));
  const known: UsageTarget[] = engines.filter(e => e.model.trim()).map(e => ({ kind: "model", model: e.model, provider: e.id }));
  const targets = [...new Map([...snapshot.month.rows, ...snapshot.previous.rows, ...snapshot.workspace.rows, ...known, ...serviceTargets].map(t => [rateKey(t), t])).values()];
  const { total } = data;
  return <>
    <CustomerOperations usage={receipts && !error ? snapshot.workspace : null} start={dates[0]} onViewCost={selectCustomer} />
    <section id="api-costs" className={`fg-card ${styles.panel}`}>
    <header className={styles.panelHeader}><div><h3>模型与 API 成本分析</h3>
      <p className={example ? styles.exampleNote : undefined}>{example ? "示例分析 · 模拟用量与单价" : "本工作区收到的真实 API 回执 · 按当前人民币参考单价估算"}</p></div>
      {!example && <button type="button" className={styles.manage} aria-expanded={showRates} onClick={() => setShowRates(v => !v)}><Settings2 size={14} />参考单价</button>}
    </header>
    {!example && <label className={styles.scope}>成本归属
      <select className={styles.sort} value={customerId} onChange={e => selectCustomer(e.target.value)}>
        <option value="all">全部工作区</option>
        {tenants.map(t => <option key={t.id} value={t.id}>{t.companyName} · {t.email}</option>)}
        <option value="">未归属客户</option>
      </select>
      <small>归属取调用发起时的品牌关联。历史无标签、建档前调用和公共测试计入未归属。</small>
    </label>}
    {showRates && !example && <RateForm targets={targets} names={names} rates={rates} />}
    {!example && (error || !receipts) ? <p className={styles.hint}>{error ? "无法读取浏览器用量记录，请检查浏览器存储权限。" : "正在读取用量回执…"}</p> : <>
      <dl className={styles.costStats}>
        <div><dt>已估算费用</dt><dd>{total.priced ? money(total.cost) : "—"}</dd></div>
        <div><dt>API 调用次数</dt><dd>{count.format(total.calls)}</dd></div>
        <div><dt>已回传 Token</dt><dd>{total.inputsReported || total.outputsReported ? count.format(total.input + total.output) : "—"}</dd></div>
        <div><dt>待估价调用</dt><dd>{count.format(total.calls - total.priced)}</dd></div>
      </dl>
      {!example && (total.calls > 0 || snapshot.previous.total.calls > 0) &&
        <PeriodComparison current={real} previous={snapshot.previous} until={snapshot.previousEnd} />}
      {!example && customerId === "all" && <MonthlyApiBudget usage={snapshot.month.total} month={new Date(monthDates[0]).getMonth() + 1} />}
      {total.calls ? <>
        <p className={styles.hint}>已估价 {total.priced} 次，缺少完整 Token 回执 {total.missingTokens} 次，缺参考单价且用量完整 {total.calls - total.priced - total.missingTokens} 次。</p>
        <CostAnalysis data={data} names={names} />
      </> : <div className={styles.costEmpty}>本期尚无 API 回执。升级后的真实模型调用和搜索接口请求会生成记录。历史探测和演示样本不参与估算。</div>}
      {(example || (!snapshot.workspace.total.calls && customerId === "all")) && <button type="button" className={styles.manage} style={{ marginTop: 9 }}
        onClick={() => { setExample(!example); setShowRates(false); }}>{example ? "返回工作区数据" : "查看模型排行示例"} →</button>}
    </>}
  </section></>;
}
