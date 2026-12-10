"use client";

import { useState } from "react";
import Link from "next/link";
import { useGeoStore } from "@/store/useGeoStore";
import { isCustomerAccount } from "@/data/pricing";
import type { AdminTenantRecord } from "@/types/geo";
import styles from "./AdminOverview.module.css";

export function BrandOwnership() {
  const brands = useGeoStore(s => s.brands);
  const tenants = useGeoStore(s => s.adminTenants).filter(isCustomerAccount);
  const owners = useGeoStore(s => s.brandOwners);
  const setOwner = useGeoStore(s => s.setBrandOwner);
  return <section id="brand-ownership" className="fg-card space-y-3 p-5 lg:col-span-12">
    <h2 className="text-sm font-semibold">品牌与客户归属</h2>
    <p className={styles.hint}>每个品牌可关联一个客户，一个客户可管理多个品牌。此处用于品牌运营跟进。客户的新 API 调用按服务端登录账户自动归属。</p>
    {brands.length ? <div className={styles.ownerList}>
      {brands.map(b => <label key={b.id}><span>{b.name}</span>
        <select className={styles.sort} aria-label={b.name + "的归属客户"} value={owners[b.id] ?? ""}
          onChange={e => setOwner(b.id, e.target.value)}>
          <option value="">未关联客户</option>
          {tenants.map(t => <option value={t.id} key={t.id}>{t.companyName} · {t.email}</option>)}
        </select>
      </label>)}
    </div> : <p className={styles.hint}>创建品牌档案后可关联客户。</p>}
  </section>;
}

export function CustomerFollowUp({ tenant }: { tenant: AdminTenantRecord }) {
  const [note, setNote] = useState("");
  const addFollowUp = useGeoStore(s => s.addCustomerFollowUp);
  const [latest, ...history] = tenant.followUps ?? [];
  return <section className="fg-card space-y-3 p-5 lg:col-span-12">
    <header className={styles.customerControls}><h2 className="text-sm font-semibold">客户跟进 · {tenant.companyName}</h2>
      <Link className={styles.manage} href="/admin?tab=tenants">查看全部客户</Link></header>
    <p className={styles.hint}>{latest
      ? `上次跟进 · ${new Date(latest.at).toLocaleString("zh-CN")} · ${latest.note}`
      : "尚无跟进记录。"}</p>
    {history.length > 0 && <details className={styles.hint}>
      <summary>查看更早的 {history.length} 条跟进</summary>
      <ul>{history.map((entry, i) => <li key={entry.at + i}>{new Date(entry.at).toLocaleString("zh-CN")} · {entry.note}</li>)}</ul>
    </details>}
    <form className={styles.noteForm} onSubmit={e => {
      e.preventDefault();
      const text = note.trim();
      if (!text) return;
      addFollowUp(tenant.id, text);
      setNote("");
    }}>
      <label>本次跟进记录<input className={styles.sort} value={note} onChange={e => setNote(e.target.value)}
        maxLength={500} placeholder="记录沟通结果或下一步行动" required /></label>
      <button type="submit" className="fg-btn-primary px-3 py-1.5 text-xs" disabled={!note.trim()}>保存跟进</button>
    </form>
  </section>;
}
