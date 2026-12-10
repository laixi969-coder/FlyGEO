"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, CalendarDays, ChartNoAxesColumn, Coins, FileText, Network, Users } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useGeoStore } from "@/store/useGeoStore";
import { buildAdminOverview, type ChartRow, type DailySamples, type OverviewPeriod } from "@/lib/geo/adminOverview";
import { ApiCostPanel } from "./ApiCostPanel";
import styles from "./AdminOverview.module.css";

const number = new Intl.NumberFormat("zh-CN");
const shortDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const dateTime = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const channelColors = ["var(--accent)", "#7898be", "#d4a065"];

function Panel({ title, note, action, children, className = "" }: {
  title: string; note: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return <section className={`fg-card ${styles.panel} ${className}`}>
    <header className={styles.panelHeader}>
      <div><h3>{title}</h3><p>{note}</p></div>
      {action}
    </header>
    {children}
  </section>;
}

function ManageLink({ tab, label }: { tab: string; label: string }) {
  return <Link className={styles.manage} href={`/admin?tab=${tab}`}>{label}<ArrowUpRight size={14} /></Link>;
}

function TrendChart({ days }: { days: DailySamples[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const peak = Math.max(1, ...days.map(d => d.live + d.demo));
  const rawStep = Math.max(1, peak / 3);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 5, 10].find(n => n * magnitude >= rawStep) ?? 10) * magnitude;
  const top = step * Math.ceil(peak / step);
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => top - i * step);
  const selected = days.find(d => d.day === hovered) ?? days[days.length - 1];
  return <div>
    <div className={styles.legend}>
      <span><i style={{ background: "var(--accent)" }} />实测</span>
      <span><i style={{ background: "var(--demo)" }} />演示</span>
      <span className={styles.chartUnit}>单位 · 条</span>
    </div>
    <div className={styles.chart} onMouseLeave={() => setHovered(null)}>
      <div className={styles.scale} aria-hidden="true">{ticks.map(n => <span key={n}>{n}</span>)}</div>
      <div className={styles.plot}>
        <div className={styles.gridLines} aria-hidden="true">{ticks.map(n => <i key={n} />)}</div>
        {days.map((d, i) => (
          <button type="button" key={d.day} className={styles.column}
            aria-label={`${shortDate.format(d.day)}，实测 ${d.live} 条，演示 ${d.demo} 条`}
            onMouseEnter={() => setHovered(d.day)} onFocus={() => setHovered(d.day)}
            onBlur={() => setHovered(null)} onClick={() => setHovered(d.day)}>
            <span className={styles.demoBar} style={{ height: `${d.demo / top * 100}%` }} />
            <span className={styles.liveBar} style={{ height: `${d.live / top * 100}%` }} />
            {(days.length === 7 || i === 0 || i === days.length - 1 || (i + 1) % 7 === 0 && i < days.length - 4) &&
              <span className={styles.xLabel}>{shortDate.format(d.day)}</span>}
          </button>
        ))}
      </div>
    </div>
    <div className={styles.readout}><b>{shortDate.format(selected.day)}</b><span>实测 {number.format(selected.live)} 条</span><span>演示 {number.format(selected.demo)} 条</span></div>
  </div>;
}

function ChannelMix({ rows }: { rows: ChartRow[] }) {
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  let offset = 0;
  const slices = rows.map((r, i) => {
    const start = offset;
    offset += total ? r.value / total * 100 : 0;
    return `${channelColors[i]} ${start}% ${offset}%`;
  });
  return <div className={styles.mix}>
    <div className={styles.donut} style={{ background: total ? `conic-gradient(${slices.join(", ")})` : "var(--panel-3)" }}>
      <div><strong>{number.format(total)}</strong><span>渠道总数</span></div>
    </div>
    <ul className={styles.mixList}>
      {rows.map((r, i) => <li key={r.label}>
        <span><i style={{ background: channelColors[i] }} />{r.label}</span>
        <strong>{r.value}</strong><small>{total ? Math.round(100 * r.value / total) + "%" : "—"}</small>
      </li>)}
    </ul>
  </div>;
}

function BarList({ rows, unit }: { rows: ChartRow[]; unit: string }) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return <ul className={styles.barList}>{rows.map(r => <li key={r.label}>
    <div><span>{r.label}</span><b>{number.format(r.value)} <small>{unit}</small></b></div>
    <div className={styles.track}><i style={{ width: `${r.value / max * 100}%` }} /></div>
  </li>)}</ul>;
}

export function AdminOverview() {
  const [period, setPeriod] = useState<OverviewPeriod>(7);
  const [today, setToday] = useState(() => new Date().toDateString());
  useEffect(() => {
    const next = new Date();
    next.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(() => setToday(new Date().toDateString()), next.getTime() - Date.now() + 1);
    return () => window.clearTimeout(timer);
  }, [today]);
  const source = useGeoStore(useShallow(s => ({
    adminTenants: s.adminTenants, pricingPlans: s.pricingPlans, probes: s.probes, engines: s.engines,
    mediaOrders: s.mediaOrders, mediaChannels: s.mediaChannels, distributionGateways: s.distributionGateways,
  })));
  const logs = useGeoStore(s => s.adminAuditLogs);
  const data = useMemo(() => buildAdminOverview(source, period, new Date()), [source, period, today]);
  const metrics = [
    { title: "客户账户", value: data.customers, icon: Users, text: `启用 ${data.active} 户 · 暂停 ${data.customers - data.active} 户`, unit: "户" },
    { title: "客户点数余额", value: data.credits, icon: Coins, text: "当前所有客户账户余额合计", unit: "点" },
    { title: "本期实测样本", value: data.live, icon: ChartNoAxesColumn, text: `另有 ${number.format(data.demo)} 条演示样本`, unit: "条" },
    { title: "本期发稿订单", value: data.orderCount, icon: FileText, text: `订单报价合计 ¥${number.format(data.orderAmount)}`, unit: "笔" },
  ];
  return <div className={styles.overview}>
    <div className={styles.heading}>
      <div><h2>运营总览</h2><p>客户与 API 费用来自业务服务，品牌运营样本取自后台工作区</p></div>
      <div className={styles.range}>
        <span><CalendarDays size={14} />{shortDate.format(data.days[0].day)} — {shortDate.format(data.days[period - 1].day)}</span>
        <div role="group" aria-label="统计周期">{([7, 30] as const).map(n =>
          <button type="button" aria-pressed={period === n} key={n} onClick={() => setPeriod(n)}>近 {n} 天</button>)}</div>
      </div>
    </div>
    <div className={styles.metrics}>
      {metrics.map(({ title, value, icon: Icon, text, unit }) => <article key={title} className={`fg-card ${styles.metric}`}>
        <div className={styles.metricTitle}><span>{title}</span><Icon size={17} strokeWidth={1.65} /></div>
        <div className={styles.metricValue}>{number.format(value)}<small>{unit}</small></div>
        <p>{text}</p>
      </article>)}
    </div>
    <ApiCostPanel days={data.days} />
    <div className={styles.charts}>
      <Panel title="探测样本趋势" note={`近 ${period} 天 · 按记录日期统计`}>
        <TrendChart days={data.days} />
      </Panel>
      <Panel title="媒体渠道构成" note="当前资源库 · 按渠道类型" action={<ManageLink tab="media" label="管理渠道" />}>
        <ChannelMix rows={data.channels} />
      </Panel>
      <Panel title="引擎样本分布" note={`近 ${period} 天 · 按样本总数排序`}>
        {data.engines.length ? <div className={styles.engineTable}>
          <table><thead><tr><th>引擎</th><th>实测</th><th>演示</th><th>样本占比</th></tr></thead>
            <tbody>{data.engines.map((engine, i) => {
              const share = (engine.live + engine.demo) / (data.live + data.demo) * 100;
              return <tr key={`${engine.label}-${i}`}><td>{engine.label}</td><td>{engine.live}</td><td>{engine.demo}</td>
                <td><div className={styles.share}><span className={styles.track}><i style={{ width: `${share}%` }} /></span>{Math.round(share)}%</div></td></tr>;
            })}</tbody>
          </table>
        </div> : <p className={styles.empty}>本期还没有探测样本。运行探测或录入官网回答后可查看引擎分布。</p>}
      </Panel>
      <Panel title="客户套餐分布" note="当前客户 · 已排除超级管理员账户" action={<ManageLink tab="tenants" label="管理客户" />}>
        <div className={styles.highlight}><strong>{number.format(data.newCustomers)}</strong><span>近 {period} 天新增客户</span></div>
        {data.plans.length ? <BarList rows={data.plans} unit="户" /> : <p className={styles.empty}>添加客户后可查看各套餐的客户数。</p>}
      </Panel>
      <Panel title="发稿履约进度" note={`近 ${period} 天创建的订单 · 当前所处状态`}>
        {data.orderCount ? <BarList rows={data.stages} unit="笔" /> :
          <div className={styles.noOrders}><FileText size={25} strokeWidth={1.45} /><b>本期暂无发稿订单</b><span>创建订单后可查看待提交、已提交、已发布和已收录的数量。</span></div>}
      </Panel>
      <Panel title="网关测试状态" note="已启用网关取最近一次测试结果" action={<ManageLink tab="gateways" label="配置网关" />}>
        <div className={styles.gatewayList}>{data.gateways.map((g, i) =>
          <div key={g.label}><span><i style={{ background: ["var(--up)", "var(--down)", "var(--warn)", "var(--ink-3)"][i] }} />{g.label}</span><b>{g.value}</b></div>)}</div>
      </Panel>
    </div>
    <Panel title="最近管理操作" note="最近 5 条工作区审计记录" action={<ManageLink tab="security" label="查看日志" />}>
      {logs.length ? <ul className={styles.audit}>{logs.slice(0, 5).map(log => <li key={log.id}>
        <Network size={14} /><b>{log.action}</b><span>{log.detail}</span>
        <time dateTime={log.createdAt}>{Number.isFinite(Date.parse(log.createdAt)) ? dateTime.format(new Date(log.createdAt)) : "时间未记录"}</time>
      </li>)}</ul> : <p className={styles.empty}>暂无管理操作记录。</p>}
    </Panel>
  </div>;
}
