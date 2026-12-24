"use client";

import { ADMIN_WORKSPACE_ID } from "@/data/pricing";
import { useState } from "react";
import { BrandSync } from "@/components/shell/BrandSync";
import { CreditStatement, CustomerStatement, useAccountStatement } from "@/components/shell/CustomerStatement";
import Link from "next/link";
import { ArrowRight, Coins, CreditCard, FileText } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";

export default function AccountPage() {
  const {
    pricingPlans,
    currentPlanId,
    currentUserCredits,
    creditCosts,
    probes,
    articles,
    mediaOrders,
  } = useGeoStore();

  const [creditPage, setCreditPage] = useState(1);
  const statement = useAccountStatement(creditPage);
  const workspace = statement === "workspace";
  const account = typeof statement === "object" ? statement : undefined;
  const activePlan = pricingPlans.find(p => p.id === (account?.planId ?? currentPlanId));
  const personal = account?.id === ADMIN_WORKSPACE_ID;
  const usage = account?.usage;
  const counts = workspace ? {
    probes: probes.filter(p => p.providerMode === "live").length,
    articles: articles.filter(a => a.providerMode === "live").length,
  } : usage;
  const submitted = mediaOrders.filter(o => ["submitted", "published", "cited"].includes(o.status));
  const mediaSpendYuan = submitted.reduce((sum, o) => sum + o.priceYuan, 0);

  if (!account && !workspace) {
    return (
      <GeoShell>
        <p role="status" className="p-6">
          {statement === "error" ? "账户账单读取失败，请刷新后重试。" : "正在读取账户账单…"}
        </p>
      </GeoShell>
    );
  }

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              账户、算力点数与用量账单
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              查看当前生效套餐、点数余额、探测与撰稿用量明细及本机发稿预算
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/pricing"
              className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium"
            >
              <span>{personal ? "查看客户套餐" : "升级套餐 / 充值点数"}</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>

          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="fg-card p-5">
            <div className="flex items-center justify-between text-xs text-[var(--ink-3)]">
              <span>当前生效套餐</span>
              <CreditCard className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
            </div>
            <div className="mt-3 text-xl font-semibold text-[var(--ink-1)]">{activePlan?.name ?? "套餐未配置"}</div>
            <div className="mt-1.5 font-mono text-xs text-[var(--ink-3)] tabular-nums">
              {activePlan && `¥${activePlan.monthlyPrice}/月 · 最多 ${activePlan.engineLimit} 引擎 · ${activePlan.siteAuditPagesPerMonth} 页体检/月`}
            </div>
          </div>

          <div className="fg-card p-5">
            <div className="flex items-center justify-between text-xs text-[var(--ink-3)]">
              <span>{personal ? "管理员用量" : "可用算力点数余额"}</span>
              <Coins className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
            </div>
            <div className="mt-3 font-mono text-2xl font-semibold text-[var(--accent)] tabular-nums">
              {personal ? "独立计量" : (account?.credits ?? currentUserCredits).toLocaleString()}
            </div>
            <div className="mt-1.5 text-xs text-[var(--ink-3)]">
              {personal ? "调用单独记录，不占用客户额度" : "当前账户可用余额"}
            </div>
          </div>

          <div className="fg-card p-5">
            <div className="flex items-center justify-between text-xs text-[var(--ink-3)]">
              <span>本机已提交发稿预算</span>
              <FileText className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.6} />
            </div>
            <div className="mt-3 font-mono text-2xl font-semibold text-[var(--ink-1)] tabular-nums">
              ¥{mediaSpendYuan.toLocaleString()}
            </div>
            <div className="mt-1.5 font-mono text-xs text-[var(--ink-3)] tabular-nums">
              已提交 {submitted.length} 笔媒体发稿单
            </div>
          </div>
        </div>

        {account && !personal && <BrandSync account={account.id}/>}
        {account && !personal && <CustomerStatement account={account} />}
        {account && !personal && account.creditStatement &&
          <CreditStatement statement={account.creditStatement} setPage={setCreditPage} />}
        {account && !personal ? <section className="fg-card p-5 text-sm">
          累计 API 调用 {usage?.calls ?? 0} 次，其中探测模型 {usage?.probes ?? 0} 次，撰稿模型 {usage?.articles ?? 0} 次。调用次数含自带密钥及重试，点数以结算回执为准。
        </section> : (
        <section className="fg-card overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">用量与预算估算</h2>
            <p className="mt-1 text-xs text-[var(--ink-3)]">
              {workspace ? "按本机实测与真实生成记录估算，已排除演示数据。"
                : personal ? `管理员累计 API 调用 ${usage?.calls.toLocaleString() ?? 0} 次，按平台参考单价单独统计成本。`
                : "暂无用量统计。"}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">项目</th>
                  <th className="px-4 py-2.5 font-medium">单价标准</th>
                  <th className="px-4 py-2.5 text-right font-medium">累计次数</th>
                  <th className="px-5 py-2.5 text-right font-medium">预估消耗</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                <tr>
                  <td className="px-5 py-3 font-medium text-[var(--ink-1)]">多引擎 AI 曝光探测</td>
                  <td className="px-4 py-3 font-mono text-[var(--ink-2)] tabular-nums">
                    {creditCosts.probePerCall} 点 / 次
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                    {counts?.probes ?? "—"}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    {counts ? (counts.probes * creditCosts.probePerCall).toLocaleString() + " 点" : "—"}
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-3 font-medium text-[var(--ink-1)]">GEO 平台适配稿件生成</td>
                  <td className="px-4 py-3 font-mono text-[var(--ink-2)] tabular-nums">
                    {creditCosts.articleGeneration} 点 / 篇
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                    {counts?.articles ?? "—"}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    {counts ? (counts.articles * creditCosts.articleGeneration).toLocaleString() + " 点" : "—"}
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-3 font-medium text-[var(--ink-1)]">本机已提交发稿单</td>
                  <td className="px-4 py-3 text-[var(--ink-2)]">按提交时的渠道报价估算</td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                    {submitted.length}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    ¥{mediaSpendYuan.toLocaleString()}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>)}
      </div>
    </GeoShell>
  );
}
