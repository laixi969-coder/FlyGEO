"use client";

import Link from "next/link";
import { useState } from "react";
import { useGeoStore } from "@/store/useGeoStore";
import { isCustomerAccount } from "@/data/pricing";
import { formatCost, type UsageSummary } from "@/lib/geo/apiUsage";
import styles from "./AdminOverview.module.css";

const filters = ["全部客户", "待关联品牌", "本期无归属调用", "余额偏低", "本期新增"] as const;
type Filter = typeof filters[number];

export function CustomerOperations({ usage, start, onViewCost }: {
  usage: UsageSummary | null; start: number; onViewCost: (id: string) => void;
}) {
  const tenants = useGeoStore(s => s.adminTenants);
  const plans = useGeoStore(s => s.pricingPlans);
  const owners = useGeoStore(s => s.brandOwners);
  const brands = useGeoStore(s => s.brands);
  const probes = useGeoStore(s => s.probes);
  const reports = useGeoStore(s => s.marketingReports);
  const [filter, setFilter] = useState<Filter>("全部客户");
  const [query, setQuery] = useState("");
  const planById = new Map(plans.map(p => [p.id, p]));
  const brandNames = new Map<string, string[]>();
  for (const brand of brands) {
    const owner = owners[brand.id];
    if (owner) brandNames.set(owner, [...(brandNames.get(owner) ?? []), brand.name]);
  }
  const activity = (records: { brandId: string; createdAt: string; providerMode: string }[]) => {
    const counts = new Map<string, number>();
    const now = Date.now();
    for (const record of records) {
      const owner = owners[record.brandId];
      const time = Date.parse(record.createdAt);
      if (owner && record.providerMode === "live" && time >= start && time <= now) {
        counts.set(owner, (counts.get(owner) ?? 0) + 1);
      }
    }
    return counts;
  };
  const samples = activity(probes);
  const liveReports = activity(reports);
  const rows = tenants.filter(isCustomerAccount).map(tenant => {
    const plan = planById.get(tenant.planId);
    const linked = brandNames.get(tenant.id) ?? [];
    const stats = usage?.customers.get(tenant.id);
    const active = tenant.status === "active";
    const tags: Filter[] = [];
    if (active && !linked.length) tags.push("待关联品牌");
    if (active && linked.length && usage && !stats?.calls) tags.push("本期无归属调用");
    if (active && (tenant.credits <= 0 || (plan && plan.includedCredits > 0 && tenant.credits <= plan.includedCredits * 0.1))) tags.push("余额偏低");
    const created = Date.parse(tenant.createdAt);
    if (created >= start && created <= Date.now()) tags.push("本期新增");
    return { tenant, plan, linked, stats, tags };
  });
  const search = query.trim().toLowerCase();
  const visible = rows.filter(r => (filter === "全部客户" || r.tags.includes(filter)) &&
    [r.tenant.companyName, r.tenant.email, ...r.linked].some(field => field.toLowerCase().includes(search)))
    .sort((a, b) => (b.stats?.cost ?? 0) - (a.stats?.cost ?? 0) || (b.stats?.calls ?? 0) - (a.stats?.calls ?? 0));
  return <section className={`fg-card ${styles.panel}`}>
    <header className={styles.panelHeader}><div><h3>客户运营与跟进</h3><p>按当前品牌归属、账户余额和所选周期的调用回执筛选。</p></div>
      <Link href="/admin?tab=tenants#brand-ownership" className={styles.manage}>关联品牌 ↗</Link></header>
    <div className={styles.customerControls}>
      <div className={styles.filterGroup} role="group" aria-label="客户运营筛选">
        {filters.map(f => <button type="button" key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
          {f} {f === "全部客户" ? rows.length : f === "本期无归属调用" && !usage ? "—" : rows.filter(r => r.tags.includes(f)).length}
        </button>)}
      </div>
      <input type="search" className={styles.sort} aria-label="搜索客户" placeholder="搜索客户、邮箱或品牌" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    <div className={styles.costTableWrap}><table className={styles.costTable}>
      <thead><tr><th>客户 / 品牌</th><th>套餐 / 点数</th><th>实测 / 报告</th><th>本期调用</th><th>已估费用</th><th>跟进线索</th><th>操作</th></tr></thead>
      <tbody>{visible.map(({ tenant, plan, linked, stats, tags }) => <tr key={tenant.id}>
        <td><b>{tenant.companyName}</b><small>{linked.join("、") || "尚未关联品牌"}</small></td>
        <td>{plan?.name ?? "未匹配套餐"}<small>{tenant.credits.toLocaleString()} 点</small></td>
        <td>{linked.length ? `${samples.get(tenant.id) ?? 0} 条 / ${liveReports.get(tenant.id) ?? 0} 份` : "—"}</td>
        <td>{usage ? stats?.calls ?? 0 : "—"}</td>
        <td>{stats?.priced ? formatCost(stats.cost) : "—"}{stats && stats.calls > stats.priced && <small>{stats.calls - stats.priced} 次待估</small>}</td>
        <td>{tenant.status === "suspended" ? "已暂停" : tags.join(" · ") || "—"}
          {tenant.followUps?.[0] && <small title={tenant.followUps[0].note}>最近跟进 {new Date(tenant.followUps[0].at).toLocaleDateString("zh-CN")}</small>}
        </td>
        <td><a className={styles.inlineAction} href="#api-costs" onClick={() => onViewCost(tenant.id)}>看成本</a>
          <Link className={styles.inlineAction} href={`/admin?tab=billing&customer=${encodeURIComponent(tenant.id)}`}>经营明细</Link>
          <Link className={styles.inlineAction} href={`/admin?tab=tenants&customer=${encodeURIComponent(tenant.id)}`}>跟进</Link></td>
      </tr>)}</tbody>
    </table></div>
    {!visible.length && <p className={styles.costEmpty}>当前条件下没有客户。</p>}
    <p className={styles.hint}>实测与报告按当前关联品牌的已保存实测记录统计。余额偏低指启用账户余额为零或不超过套餐赠送点数的 10%。</p>
  </section>;
}
