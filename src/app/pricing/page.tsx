"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Check, Coins, ShieldCheck, Sparkles } from "lucide-react";
import { api } from "@/lib/business/client";
import { PlanEstimate } from "@/components/PlanEstimate";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import type { MarketScope } from "@/types/geo";

type BillingCycle = "monthly" | "quarterly" | "annual";

export default function PricingPage() {
  const {
    pricingPlans,
    creditPacks,
    creditCosts,
    currentPlanId,
    setCurrentPlanId,
    adjustCurrentUserCredits,
    addInboxMessage,
  } = useGeoStore();

  const [market, setMarket] = useState<MarketScope>("domestic");
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [toast, setToast] = useState<string | null>(null);

  const live = typeof document !== "undefined" && !!document.documentElement.dataset.customer;
  const personal = typeof document !== "undefined" && document.documentElement.dataset.view === "personal";
  const [applying, setApplying] = useState(false);
  async function applyFor(name: string, body: object) {
    if (applying || !window.confirm("提交「" + name + "」申请？顾问将通过账户邮箱与你联系，不会自动扣款。")) return;
    setApplying(true);
    try {
      await api("/api/v1/customer/apply", body);
      setToast("已登记「" + name + "」申请，请留意账户邮箱。");
    } catch (e) { setToast(e instanceof Error ? e.message : "申请失败，请重试。"); }
    finally { setApplying(false); document.getElementById("main-content")?.scrollTo(0, 0); }
  }

  const visiblePlans = pricingPlans.filter((p) => p.enabled && p.market === market);
  const visiblePacks = creditPacks.filter((pk) => pk.enabled);

  const getPrice = (p: (typeof pricingPlans)[number]) =>
    cycle === "monthly"
      ? p.monthlyPrice
      : cycle === "quarterly"
        ? p.quarterlyPrice
        : p.annualPrice;

  const cycleUnit = cycle === "monthly" ? "/ 月" : cycle === "quarterly" ? "/ 季" : "/ 年";

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-8 px-6 py-7 lg:px-8">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              套餐方案与算力点数定价
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              按品牌订阅（无自动续费）+ 按量算力点数透明计费
            </p>
          </div>

        </div>

        {toast && (
          <div role="status" className="rounded-xl border border-[var(--up)]/25 bg-[var(--up-soft)] px-4 py-3 text-xs font-medium text-[var(--up)]">
            {toast}
          </div>
        )}

        {/* Market & Cycle Switchers */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1">
            {(
              [
                { id: "domestic", label: "国内 AI 引擎套餐" },
                { id: "global", label: "海外出海套餐" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMarket(tab.id)}
                className={`h-8 rounded-md px-4 text-xs font-medium transition-colors ${
                  market === tab.id
                    ? "bg-[var(--accent)] text-white"
                    : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1">
            {(
              [
                { id: "monthly", label: "按月付" },
                { id: "quarterly", label: "按季付" },
                { id: "annual", label: "按年付" },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCycle(c.id)}
                className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors ${
                  cycle === c.id
                    ? "bg-[var(--panel-2)] text-[var(--ink-1)]"
                    : "text-[var(--ink-3)] hover:text-[var(--ink-1)]"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Plan Cards */}
        <section className="fg-card space-y-4 p-5">
          <h2 className="text-lg font-semibold">这一轮要用多少点？</h2>
          <PlanEstimate cost={creditCosts.probePerCall} plans={visiblePlans}/>
          <div className="grid gap-4 border-t border-[var(--border)] pt-4 text-sm leading-6 md:grid-cols-3">
            <p><a href="/check" className="block font-semibold text-[var(--accent)]">免费快检 ↗</a>按当前可用模型检查 1 个问题，确认后才发送。未开放时可先拟题。</p>
            <p><b className="block">顾问解读</b>预约后核对问题与原文。深度诊断另行确认范围、交付日期与报价。</p>
            <p><b className="block">持续监测</b>按题库和模型抽样，发布后再同题复测。申请套餐由顾问跟进，不自动扣款。</p>
          </div>
        </section>
        <div
          className={`grid grid-cols-1 gap-4 ${
            visiblePlans.length === 4 ? "md:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3"
          }`}
        >
          {visiblePlans.map((plan) => {
            const isCurrent = currentPlanId === plan.id;
            const price = getPrice(plan);
            return (
              <article
                key={plan.id}
                className={`fg-card flex flex-col p-6 ${
                  plan.highlighted ? "border-[var(--accent)] ring-1 ring-[var(--accent)]/20" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-[var(--ink-1)]">{plan.name}</h2>
                  {plan.badge && (
                    <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                      {plan.badge}
                    </span>
                  )}
                </div>

                <div className="mt-4 flex items-baseline gap-1.5">
                  <span className="font-mono text-3xl font-semibold tracking-[-0.03em] text-[var(--ink-1)] tabular-nums">
                    ¥{price.toLocaleString()}
                  </span>
                  <span className="text-xs text-[var(--ink-3)]">{cycleUnit}</span>
                </div>

                <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-[var(--ink-2)]">
                  <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-mono tabular-nums">
                    {plan.engineLimit} 引擎
                  </span>
                  <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-mono tabular-nums">
                    {plan.siteAuditPagesPerMonth} 页体检/月
                  </span>
                  <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-mono tabular-nums">
                    含 {plan.includedCredits.toLocaleString()} 点
                  </span>
                  <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[var(--accent)] tabular-nums">
                    即时报告赠 {plan.instantReportQuota ?? 3} 次
                  </span>
                  <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-mono tabular-nums">
                    评论 {plan.commentAuditPerRound ?? 15} 条/轮
                  </span>
                  <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-mono tabular-nums">
                    同一性 {plan.competitorIdentityPairs ?? 8} 对/次
                  </span>
                </div>

                <ul className="mt-5 flex-1 space-y-2.5 border-t border-[var(--border)] pt-4 text-xs text-[var(--ink-2)]">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                        strokeWidth={2}
                      />
                      <span>{feat.replace("AI 引流访客统计", "AI 引流事件统计")}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-6 pt-2">
                  <button
                    type="button"
                    disabled={personal || isCurrent || applying}
                    onClick={() => {
                      if (live) { void applyFor(plan.name + cycleUnit, { plan: plan.id, cycle }); return; }
                      setCurrentPlanId(plan.id);
                      if (plan.includedCredits > 0) {
                        adjustCurrentUserCredits(plan.includedCredits);
                      }
                      addInboxMessage({
                        category: "系统公告",
                        title: `套餐已切换为「${plan.name}」`,
                        body: `已同步发放套餐内含 ${plan.includedCredits.toLocaleString()} 算力点数，可在「账户与账单」查看明细。`,
                        href: "/account",
                      });
                      setToast(`已切换至「${plan.name}」，并到账 ${plan.includedCredits.toLocaleString()} 算力点数`);
                    }}
                    className={`flex h-9 w-full items-center justify-center rounded-lg text-xs font-medium transition-colors ${
                      isCurrent
                        ? "border border-[var(--border-strong)] bg-[var(--panel-2)] text-[var(--ink-3)] cursor-default"
                        : plan.highlighted
                          ? "fg-btn-primary"
                          : "fg-btn-secondary"
                    }`}
                  >
                    {personal ? "仅供客户申请" : isCurrent ? "当前生效方案" : live ? "申请开通" : price === 0 ? "切换至免费版" : "立即开通 / 切换"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {/* Credits Packs + Cost Schedule */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="fg-card p-6 lg:col-span-8">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">算力点数加油包</h2>
            </div>
            <p className="mt-1 text-xs text-[var(--ink-3)]">
              点数永久有效，可用于多引擎批量探测、AI 稿件生成、关键词实时扫描与收录复测
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {visiblePacks.map((pk) => (
                <div
                  key={pk.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--ink-1)]">{pk.name}</span>
                      {pk.bonusCredits > 0 && (
                        <span className="rounded bg-[var(--up-soft)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--up)]">
                          赠 +{pk.bonusCredits.toLocaleString()}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-[var(--accent)] tabular-nums">
                      {pk.credits.toLocaleString()} 点
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={personal}
                    onClick={() => {
                      if (live) { void applyFor(pk.name, { pack: pk.id }); return; }
                      const total = pk.credits + pk.bonusCredits;
                      adjustCurrentUserCredits(total);
                      setToast(`已模拟充值「${pk.name}」，账户到账 +${total.toLocaleString()} 点`);
                    }}
                    className="fg-btn-primary h-8 shrink-0 px-3.5 font-mono text-xs font-medium tabular-nums"
                  >
                    ¥{pk.priceYuan} {personal ? "客户专享" : live ? "申请充值" : "充值"}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="fg-card flex flex-col justify-between p-6 lg:col-span-4">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">算力消耗标准</h2>
              </div>
              <p className="mt-2 text-xs text-[var(--ink-2)]">平台密钥按当前标准预扣，失败退回。自带密钥由服务商计费，自动复测仅记调用，均不扣平台点数。</p>
              <dl className="mt-4 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
                  <dt className="text-[var(--ink-2)]">单次探测或手动复测</dt>
                  <dd className="font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    {creditCosts.probePerCall} 点 / 次
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
                  <dt className="text-[var(--ink-2)]">AI 平台适配稿件生成</dt>
                  <dd className="font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    {creditCosts.articleGeneration} 点 / 篇
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
                  <dt className="text-[var(--ink-2)]">服务器自动复测</dt>
                  <dd className="font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    0 点 / 次
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[var(--ink-2)]">5118 官方拓词</dt>
                  <dd className="font-mono font-semibold text-[var(--ink-1)] tabular-nums">
                    {creditCosts.keywordLiveScan} 点 / 次
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-5 rounded-lg bg-[var(--panel-2)] p-3 text-[11.5px] text-[var(--ink-2)]">
              <strong>企业定制版：</strong>
              批量品牌管理、代运营权限与私有部署 API 支持按需定制报价。
            </div>
          </section>
        </div>
      </div>
    </GeoShell>
  );
}
