"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Coins, CreditCard, FileText, ShieldCheck } from "lucide-react";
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
    adminAuth,
  } = useGeoStore();

  const activePlan =
    pricingPlans.find((p) => p.id === currentPlanId) || pricingPlans[0];

  const estimatedProbeSpend = probes.length * creditCosts.probePerCall;
  const estimatedArticleSpend = articles.length * creditCosts.articleGeneration;
  const mediaSpendYuan = mediaOrders.reduce((sum, o) => sum + o.priceYuan, 0);

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              账户、算力点数与用量账单
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              查看当前生效套餐、点数余额、探测与撰稿用量明细及发稿支出汇总
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/pricing"
              className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium"
            >
              <span>升级套餐 / 充值点数</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>
            <Link
              href="/admin"
              className="fg-btn-secondary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-medium"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
              <span>超级管理后台</span>
            </Link>
          </div>
        </div>

        {/* Account Summary Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="fg-card p-5">
            <div className="flex items-center justify-between text-xs text-[var(--ink-3)]">
              <span>当前生效套餐</span>
              <CreditCard className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
            </div>
            <div className="mt-3 text-xl font-semibold text-[var(--ink-1)]">{activePlan?.name}</div>
            <div className="mt-1.5 font-mono text-xs text-[var(--ink-3)] tabular-nums">
              ¥{activePlan?.monthlyPrice}/月 · 最多 {activePlan?.engineLimit} 引擎 · {activePlan?.siteAuditPagesPerMonth} 页体检/月
            </div>
          </div>

          <div className="fg-card p-5">
            <div className="flex items-center justify-between text-xs text-[var(--ink-3)]">
              <span>可用算力点数余额</span>
              <Coins className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
            </div>
            <div className="mt-3 font-mono text-2xl font-semibold text-[var(--accent)] tabular-nums">
              {currentUserCredits.toLocaleString()}
            </div>
            <div className="mt-1.5 text-xs text-[var(--ink-3)]">
              主账号：{adminAuth.superAdminEmail}
            </div>
          </div>

          <div className="fg-card p-5">
            <div className="flex items-center justify-between text-xs text-[var(--ink-3)]">
              <span>累计媒体发稿预算</span>
              <FileText className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.6} />
            </div>
            <div className="mt-3 font-mono text-2xl font-semibold text-[var(--ink-1)] tabular-nums">
              ¥{mediaSpendYuan.toLocaleString()}
            </div>
            <div className="mt-1.5 font-mono text-xs text-[var(--ink-3)] tabular-nums">
              已提交 {mediaOrders.length} 笔媒体发稿单
            </div>
          </div>
        </div>

        {/* Usage Breakdown Table */}
        <section className="fg-card overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">用量账单明细</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">计费项</th>
                  <th className="px-4 py-2.5 font-medium">单价标准</th>
                  <th className="px-4 py-2.5 text-right font-medium">累计次数</th>
                  <th className="px-5 py-2.5 text-right font-medium">折算消耗</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                <tr>
                  <td className="px-5 py-3 font-medium text-[var(--ink-1)]">多引擎 AI 曝光探测</td>
                  <td className="px-4 py-3 font-mono text-[var(--ink-2)] tabular-nums">
                    {creditCosts.probePerCall} 点 / 次
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                    {probes.length}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    {estimatedProbeSpend.toLocaleString()} 点
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-3 font-medium text-[var(--ink-1)]">GEO 平台适配稿件生成</td>
                  <td className="px-4 py-3 font-mono text-[var(--ink-2)] tabular-nums">
                    {creditCosts.articleGeneration} 点 / 篇
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                    {articles.length}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    {estimatedArticleSpend.toLocaleString()} 点
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-3 font-medium text-[var(--ink-1)]">媒体发稿渠道投放</td>
                  <td className="px-4 py-3 text-[var(--ink-2)]">按渠道实时报价结算</td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--ink-1)] tabular-nums">
                    {mediaOrders.length}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    ¥{mediaSpendYuan.toLocaleString()}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </GeoShell>
  );
}
