"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Bell,
  Check,
  Coins,
  CreditCard,
  History,
  LayoutDashboard,
  LogOut,
  Newspaper,
  PlugZap,
  Plus,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { OpenWorkspace } from "./OpenWorkspace";
import { OfficeWorkspace, useOfficeMeta } from "./workspace";
import { api } from "@/lib/business/client";
import { LegacyMigration } from "./migration";
import { LeadPanel } from "@/components/admin/LeadPanel";
import { AdminOverview } from "@/components/admin/AdminOverview";
import { CustomerBillingPanel } from "@/components/admin/CustomerBillingPanel";
import { Api5118ConfigCard } from "@/components/admin/Api5118ConfigCard";
import { DistributionGatewaysPanel } from "@/components/admin/DistributionGatewaysPanel";
import { useGeoStore } from "@/store/useGeoStore";
import { BrandOwnership, CustomerFollowUp } from "@/components/admin/TenantOperations";
import { isCustomerAccount } from "@/data/pricing";
import type { MediaChannel } from "@/types/geo";

const adminTabs = [
  { id: "overview", label: "运营总览", icon: LayoutDashboard },
  { id: "leads", label: "销售线索", icon: Users },
  { id: "billing", label: "账单与续约", icon: ReceiptText },
  { id: "plans", label: "套餐定价", icon: CreditCard },
  { id: "credits", label: "算力与扣费", icon: Coins },
  { id: "media", label: "媒体渠道", icon: Newspaper },
  { id: "gateways", label: "网关与数据源", icon: PlugZap },
  { id: "tenants", label: "客户管理", icon: Users },
  { id: "security", label: "安全与审计", icon: History },
] as const;

export default function SuperAdminPage() {
  return <Suspense fallback={<p className="p-6 text-sm">正在打开管理后台…</p>}><OfficeWorkspace><AdminWorkspace /></OfficeWorkspace></Suspense>;
}

function AdminWorkspace() {
  const {
    pricingPlans,
    updatePricingPlan,
    resetPricingDefaults,
    creditPacks,
    updateCreditPack,
    creditCosts,
    updateCreditCosts,
    mediaChannels,
    updateMediaChannel,
    addMediaChannel,
    deleteMediaChannel,
    distributionGateways,
    adminTenants,
    updateAdminTenant,
    addAdminTenant,
    adminAuditLogs,
    appendAdminAuditLog,
    addInboxMessage,
  } = useGeoStore();

  const { staffEmail, mfa, refresh: refreshOffice } = useOfficeMeta();
  const [authError, setAuthError] = useState<string | null>(null);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; uri: string; recoveryCodes: string[] } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaError, setMfaError] = useState("");
  const search = useSearchParams();
  const tabParam = search.get("tab");
  const customerId = search.get("customer");
  const focusedCustomer = adminTenants.find(t => t.id === customerId && isCustomerAccount(t));
  const activeTab = adminTabs.find(tab => tab.id === tabParam)?.id ?? "overview";
  const [notice, setNotice] = useState<string | null>(null);

  // New media channel form
  const [newChName, setNewChName] = useState("");
  const [newChPlatform, setNewChPlatform] = useState("知乎");
  const [newChType, setNewChType] = useState<MediaChannel["channelType"]>("自媒体");
  const [newChPrice, setNewChPrice] = useState(60);

  // New tenant & broadcast
  const [newTenantEmail, setNewTenantEmail] = useState("");
  const [newTenantCompany, setNewTenantCompany] = useState("");
  const [passwordFor,setPasswordFor] = useState("");
  const [tenantPassword,setTenantPassword] = useState("");
  const [broadcastTitle, setBroadcastTitle] = useState("");
  const [broadcastBody, setBroadcastBody] = useState("");

  // Change password form
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [newPwd2, setNewPwd2] = useState("");

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3200);
  };

  async function handleLogout() {
    try { await api("/api/office/logout",{}); location.replace("/login"); }
    catch { flash("退出失败，请重试。"); }
  }
  async function handleChangePassword(e:React.FormEvent) {
    e.preventDefault();
    if (newPwd !== newPwd2) { setAuthError("两次输入的密码不同。"); return; }
    try { await api("/api/office/password",{id:"staff",current:oldPwd,password:newPwd}); location.replace("/login"); }
    catch (e) { setAuthError(e instanceof Error ? e.message : "修改失败"); }
  }

  return (
    <main>
      <div className="mx-auto max-w-[1360px] space-y-5 px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[var(--ink-3)]">
              <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono font-medium text-[var(--accent)]">
                超级管理员
              </span>
              <span className="font-mono">{staffEmail || "超级管理员"}</span>
            </div>
            <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              超级管理后台
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <OpenWorkspace />
            <button
              type="button"
              onClick={handleLogout}
              className="fg-btn-secondary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-medium"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>锁定退出</span>
            </button>
          </div>
        </div>

        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--up)]/25 bg-[var(--up-soft)] px-4 py-2.5 text-xs font-medium text-[var(--up)]">
            <Check className="h-4 w-4" strokeWidth={2} />
            <span>{notice}</span>
          </div>
        )}

        {/* Admin Tabs */}
        <nav aria-label="超级管理后台栏目" className="flex gap-1 overflow-x-auto border-b border-[var(--border-strong)] text-xs">
          {adminTabs.map(({ id, label, icon: Icon }) => (
            <Link key={id} href={id === "overview" ? "/admin" : `/admin?tab=${id}`} scroll={false}
              aria-current={activeTab === id ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-3 font-medium transition-colors ${
                activeTab === id ? "border-[var(--accent)] text-[var(--accent)]" : "border-transparent text-[var(--ink-2)] hover:text-[var(--accent)]"
              }`}>
              <Icon size={15} strokeWidth={1.65} />{label}
            </Link>
          ))}
        </nav>

        {activeTab === "overview" && <AdminOverview />}
        {activeTab === "leads" && <LeadPanel />}
        {activeTab === "billing" && <CustomerBillingPanel key={customerId} initialCustomer={customerId ?? ""} />}

        {/* TAB 1: Plans Pricing */}
        {activeTab === "plans" && (
          <section className="fg-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                  订阅套餐实时改价（修改即刻同步至前台 /pricing）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  可直接调整月付/季付/年付价格、引擎上限、体检页数与赠送点数，并控制上下架状态
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetPricingDefaults();
                  appendAdminAuditLog("恢复默认定价", "已将所有套餐与点数包重置为出厂默认价");
                  flash("已恢复默认定价");
                }}
                className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>恢复默认定价</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">套餐名称</th>
                    <th className="px-3 py-2.5 font-medium">市场</th>
                    <th className="px-3 py-2.5 font-medium">月付 (¥)</th>
                    <th className="px-3 py-2.5 font-medium">季付 (¥)</th>
                    <th className="px-3 py-2.5 font-medium">年付 (¥)</th>
                    <th className="px-3 py-2.5 font-medium">引擎数</th>
                    <th className="px-3 py-2.5 font-medium">月赠点数</th>
                    <th className="px-3 py-2.5 font-medium">即时报告(次)</th>
                    <th className="px-3 py-2.5 font-medium">评论分析(条/轮)</th>
                    <th className="px-3 py-2.5 font-medium">竞对识别(对/次)</th>
                    <th className="px-4 py-2.5 text-right font-medium">上架</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {pricingPlans.map((plan) => (
                    <tr key={plan.id} className="hover:bg-[var(--panel-2)]/40">
                      <td className="px-4 py-3 font-medium text-[var(--ink-1)]">{plan.name}</td>
                      <td className="px-3 py-3 text-[var(--ink-3)]">
                        {plan.market === "domestic" ? "国内" : "海外"}
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={0}
                          value={plan.monthlyPrice}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            updatePricingPlan(plan.id, { monthlyPrice: v });
                            appendAdminAuditLog("套餐改价", `${plan.name} 月付改为 ¥${v}`);
                          }}
                          className="h-8 w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={0}
                          value={plan.quarterlyPrice}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            updatePricingPlan(plan.id, { quarterlyPrice: v });
                            appendAdminAuditLog("套餐改价", `${plan.name} 季付改为 ¥${v}`);
                          }}
                          className="h-8 w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={0}
                          value={plan.annualPrice}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            updatePricingPlan(plan.id, { annualPrice: v });
                            appendAdminAuditLog("套餐改价", `${plan.name} 年付改为 ¥${v}`);
                          }}
                          className="h-8 w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={1}
                          value={plan.engineLimit}
                          onChange={(e) =>
                            updatePricingPlan(plan.id, {
                              engineLimit: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                          className="h-8 w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={0}
                          value={plan.includedCredits}
                          onChange={(e) =>
                            updatePricingPlan(plan.id, {
                              includedCredits: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="h-8 w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={0}
                          value={plan.instantReportQuota ?? 3}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            updatePricingPlan(plan.id, { instantReportQuota: v });
                            appendAdminAuditLog("套餐权益调整", `${plan.name} 即时报告赠额改为 ${v} 次`);
                          }}
                          className="h-8 w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={5}
                          value={plan.commentAuditPerRound ?? 15}
                          onChange={(e) => {
                            const v = Math.max(5, Number(e.target.value) || 5);
                            updatePricingPlan(plan.id, { commentAuditPerRound: v });
                            appendAdminAuditLog("套餐权益调整", `${plan.name} 评论区分析改为 ${v} 条/轮`);
                          }}
                          className="h-8 w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={2}
                          value={plan.competitorIdentityPairs ?? 8}
                          onChange={(e) => {
                            const v = Math.max(2, Number(e.target.value) || 2);
                            updatePricingPlan(plan.id, { competitorIdentityPairs: v });
                            appendAdminAuditLog("套餐权益调整", `${plan.name} 竞对同一性识别改为 ${v} 对/次`);
                          }}
                          className="h-8 w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs tabular-nums outline-none focus:border-[var(--accent)]"
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <input
                          type="checkbox"
                          checked={plan.enabled}
                          onChange={(e) => {
                            updatePricingPlan(plan.id, { enabled: e.target.checked });
                            appendAdminAuditLog(
                              "套餐上下架",
                              `${plan.name} 已${e.target.checked ? "上架" : "下架"}`
                            );
                          }}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* TAB 2: Credit Packs & Per-Action Costs */}
        {activeTab === "credits" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <section className="fg-card p-5 lg:col-span-7">
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">算力加油包改价</h2>
              <div className="mt-4 space-y-3 text-xs">
                {creditPacks.map((pk) => (
                  <div
                    key={pk.id}
                    className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-3 sm:grid-cols-4 sm:items-center"
                  >
                    <div className="font-medium text-[var(--ink-1)]">{pk.name}</div>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--ink-3)]">基础点数</span>
                      <input
                        type="number"
                        value={pk.credits}
                        onChange={(e) =>
                          updateCreditPack(pk.id, { credits: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--ink-3)]">赠送点数</span>
                      <input
                        type="number"
                        value={pk.bonusCredits}
                        onChange={(e) =>
                          updateCreditPack(pk.id, {
                            bonusCredits: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--ink-3)]">售价 (¥)</span>
                      <input
                        type="number"
                        value={pk.priceYuan}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          updateCreditPack(pk.id, { priceYuan: v });
                          appendAdminAuditLog("加油包改价", `${pk.name} 改为 ¥${v}`);
                        }}
                        className="h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs"
                      />
                    </label>
                  </div>
                ))}
              </div>
            </section>

            <section className="fg-card p-5 lg:col-span-5">
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">平台密钥扣费标准（点数）</h2>
              <p className="mt-2 text-xs">自带密钥、自动复测不扣平台点数。调整仅适用于后续调用。</p>
              <div className="mt-4 space-y-3 text-xs">
                {(
                  [
                    { key: "probePerCall", label: "单次探测或手动复测" },
                    { key: "articleGeneration", label: "AI 平台适配稿件生成" },
                    { key: "keywordLiveScan", label: "5118 官方拓词" },
                  ] as const
                ).map((item) => (
                  <label key={item.key} className="flex items-center justify-between gap-3">
                    <span className="text-[var(--ink-2)]">{item.label}</span>
                    <input
                      type="number"
                      min={0}
                      value={creditCosts[item.key]}
                      onChange={(e) => {
                        const v = Math.max(0, Math.floor(Number(e.target.value) || 0));
                        updateCreditCosts({ [item.key]: v });
                        appendAdminAuditLog("扣费标准调整", `${item.label} 改为 ${v} 点/次`);
                      }}
                      className="h-8 w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-right font-mono text-xs"
                    />
                  </label>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: Media Channels Pricing */}
        {activeTab === "media" && (
          <section className="fg-card space-y-4 p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                  媒体发稿渠道报价与上架管理（同步至 /media）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  直接修改各媒体渠道对外单价（¥/篇），或新增自有/合作媒体资源
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={newChType}
                  onChange={(e) => setNewChType(e.target.value as MediaChannel["channelType"])}
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2"
                >
                  <option value="自媒体">自媒体</option>
                  <option value="新闻媒体">新闻媒体</option>
                  <option value="海外媒体">海外媒体</option>
                </select>
                <input
                  value={newChPlatform}
                  onChange={(e) => setNewChPlatform(e.target.value)}
                  placeholder="平台"
                  className="h-8 w-24 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5"
                />
                <input
                  value={newChName}
                  onChange={(e) => setNewChName(e.target.value)}
                  placeholder="新渠道名称"
                  className="h-8 w-44 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5"
                />
                <input
                  type="number"
                  value={newChPrice}
                  onChange={(e) => setNewChPrice(Number(e.target.value) || 0)}
                  className="h-8 w-20 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newChName.trim()) return;
                    addMediaChannel({
                      name: newChName.trim(),
                      channelType: newChType,
                      platform: newChPlatform.trim() || "媒体",
                      region: "全国",
                      priceYuan: Math.max(0, newChPrice),
                      coveredEngines: ["DeepSeek", "Kimi", "豆包"],
                      publishRate: 95,
                      indexRate: 90,
                      allowsBacklink: true,
                      turnaroundHours: 12,
                      note: "由超级管理员新增的合作媒体渠道",
                    });
                    appendAdminAuditLog("新增发稿渠道", `${newChName.trim()}（¥${newChPrice}/篇）`);
                    setNewChName("");
                    flash("已新增媒体发稿渠道");
                  }}
                  className="fg-btn-primary inline-flex h-8 items-center gap-1 px-3 font-medium"
                >
                  <Plus className="h-3.5 w-3.5" /> 新增渠道
                </button>
              </div>
            </div>

            <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
              {mediaChannels.map((ch) => (
                <div
                  key={ch.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-[var(--ink-1)]">{ch.name}</span>
                    <span className="ml-2 rounded bg-[var(--panel-2)] px-1.5 py-0.5 text-[11px] text-[var(--ink-3)]">
                      {ch.channelType} · {ch.platform}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1.5">
                      <span className="text-[var(--ink-3)]">发稿网关</span>
                      <select
                        value={ch.gatewayId || ""}
                        onChange={(e) => {
                          const gwId = e.target.value || undefined;
                          updateMediaChannel(ch.id, { gatewayId: gwId });
                          const gwName =
                            distributionGateways.find((g) => g.id === gwId)?.name ||
                            "自动匹配默认网关";
                          appendAdminAuditLog("绑定媒体发稿网关", `${ch.name} → ${gwName}`);
                        }}
                        className="h-8 max-w-[200px] rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 text-[11px] text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                      >
                        <option value="">自动按类型匹配网关</option>
                        {distributionGateways
                          .filter((g) => g.scope === "media" || g.scope === "both")
                          .map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                              {g.enabled && g.endpointUrl?.trim() ? "" : "（未启用）"}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <span className="text-[var(--ink-3)]">¥/篇</span>
                      <input
                        type="number"
                        min={0}
                        value={ch.priceYuan}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          updateMediaChannel(ch.id, { priceYuan: v });
                          appendAdminAuditLog("媒体渠道改价", `${ch.name} 改为 ¥${v}/篇`);
                        }}
                        className="h-8 w-20 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 font-mono text-xs"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        deleteMediaChannel(ch.id);
                        appendAdminAuditLog("下架媒体渠道", ch.name);
                      }}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                      aria-label="删除渠道"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* TAB 3.5: 5118 Keyword Data Source & Distribution / Creator API Gateways */}
        {activeTab === "gateways" && (
          <div className="space-y-6">
            <Api5118ConfigCard onAudit={appendAdminAuditLog} onNotice={flash} />
            <DistributionGatewaysPanel onNotice={flash} />
          </div>
        )}

        {/* TAB 4: Tenants & System Broadcast */}
        {activeTab === "tenants" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {focusedCustomer && <CustomerFollowUp key={focusedCustomer.id} tenant={focusedCustomer} />}
            <BrandOwnership />
            <section className="fg-card space-y-4 p-5 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">客户账号与点数调账</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input
                    value={newTenantEmail}
                    onChange={(e) => setNewTenantEmail(e.target.value)}
                    placeholder="客户邮箱"
                    className="h-8 w-44 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5"
                  />
                  <input
                    value={newTenantCompany}
                    onChange={(e) => setNewTenantCompany(e.target.value)}
                    placeholder="公司/品牌名"
                    className="h-8 w-36 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newTenantEmail.trim()) return;
                      addAdminTenant({
                        email: newTenantEmail.trim(),
                        companyName: newTenantCompany.trim() || "新客户",
                        planId: "cn-free",
                        credits: 500,
                        status: "active",
                      });
                      appendAdminAuditLog("开通客户账号", newTenantEmail.trim());
                      setNewTenantEmail("");
                      setNewTenantCompany("");
                      flash("已新增客户账号");
                    }}
                    className="fg-btn-primary h-8 px-3 font-medium"
                  >
                    新增客户
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
                {!adminTenants.length && (
                  <p className="px-4 py-5 text-sm text-[var(--ink-3)]">新增客户后，可在这里只读查看客户工作台，无需客户密码。</p>
                )}
                {(focusedCustomer ? [focusedCustomer] : adminTenants).map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div>
                      <div className="font-medium text-[var(--ink-1)]">{t.companyName}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-3)]">{t.email}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isCustomerAccount(t) && <OpenWorkspace customer={t} />}
                      <button className="text-[var(--accent)]" onClick={() => {setPasswordFor(t.id); setTenantPassword("");}}>设置登录密码</button>
                      {passwordFor === t.id && <form onSubmit={async e => {
                        e.preventDefault();
                        try { await api("/api/office/password",{id:t.id,password:tenantPassword}); setPasswordFor(""); setTenantPassword(""); flash("客户登录密码已保存。"); }
                        catch(e) {flash(e instanceof Error ? e.message : "保存失败");}
                      }}><input aria-label="客户登录密码" type="password" minLength={12} required autoComplete="new-password" value={tenantPassword}
                        onChange={e => setTenantPassword(e.target.value)} placeholder="至少 12 位" /><button>保存密码</button></form>}
                      {isCustomerAccount(t) && <Link className="text-[var(--accent)]"
                        href={`/admin?tab=billing&customer=${encodeURIComponent(t.id)}`}>经营明细</Link>}
                      {!focusedCustomer && isCustomerAccount(t) && <Link
                        className="text-[var(--accent)]" href={`/admin?tab=tenants&customer=${encodeURIComponent(t.id)}`}>跟进</Link>}
                      <select
                        value={t.planId}
                        onChange={(e) => {
                          updateAdminTenant(t.id, { planId: e.target.value });
                          appendAdminAuditLog("调整客户套餐", `${t.email} -> ${e.target.value}`);
                        }}
                        className="h-8 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 text-xs"
                      >
                        {pricingPlans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <span className="font-mono text-xs text-[var(--accent)] tabular-nums">
                        {t.credits.toLocaleString()} 点
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          updateAdminTenant(t.id, { credits: t.credits + 1000 });
                          appendAdminAuditLog("发放算力点数", `${t.email} +1000 点`);
                          flash(`已向 ${t.email} 发放 +1000 点`);
                        }}
                        className="fg-btn-secondary h-7 px-2.5 text-[11px] font-medium"
                      >
                        +1000 点
                      </button>
                      {isCustomerAccount(t) && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api("/api/office/revoke-sessions", { id: t.id });
                                flash(`已强制退出 ${t.email} 的全部登录会话`);
                                refreshOffice();
                              } catch (err) {
                                flash(err instanceof Error ? err.message : "操作失败");
                              }
                            }}
                            className="fg-btn-secondary h-7 px-2.5 text-[11px] font-medium"
                          >
                            强制下线
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextStatus = t.status === "active" ? "suspended" : "active";
                              updateAdminTenant(t.id, { status: nextStatus });
                              flash(nextStatus === "suspended" ? `已停用 ${t.email} 并清除其会话` : `已恢复 ${t.email}`);
                            }}
                            className={`h-7 rounded-md border px-2.5 text-[11px] font-medium ${
                              t.status === "active"
                                ? "border-[var(--down)]/40 text-[var(--down)] hover:bg-[var(--down-soft)]"
                                : "border-[var(--up)]/40 text-[var(--up)] hover:bg-[var(--up-soft)]"
                            }`}
                          >
                            {t.status === "active" ? "停用账户" : "恢复账户"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="fg-card space-y-3 p-5 lg:col-span-4">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">全站系统公告推送</h2>
              </div>
              <p className="text-xs text-[var(--ink-3)]">
                发送后将实时出现在工作台「消息中心」顶部
              </p>
              <input
                value={broadcastTitle}
                onChange={(e) => setBroadcastTitle(e.target.value)}
                placeholder="公告标题"
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none focus:border-[var(--accent)]"
              />
              <textarea
                rows={4}
                value={broadcastBody}
                onChange={(e) => setBroadcastBody(e.target.value)}
                placeholder="输入公告正文（如：价格调整说明、新引擎上线通知）..."
                className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 text-xs outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!broadcastTitle.trim() || !broadcastBody.trim()) return;
                  addInboxMessage({
                    category: "系统公告",
                    title: broadcastTitle.trim(),
                    body: broadcastBody.trim(),
                  });
                  appendAdminAuditLog("群发系统公告", broadcastTitle.trim());
                  setBroadcastTitle("");
                  setBroadcastBody("");
                  flash("系统公告已推送至消息中心");
                }}
                className="fg-btn-primary h-9 w-full text-xs font-medium"
              >
                发布系统公告
              </button>
            </section>
          </div>
        )}

        {/* TAB 5: Security & Audit Log */}
        {activeTab === "security" && <LegacyMigration />}
        {activeTab === "security" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <section className="fg-card space-y-5 p-5 lg:col-span-5">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">修改超级管理员密码</h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">账号：{staffEmail || "超级管理员"}</p>
                <form onSubmit={handleChangePassword} className="mt-4 space-y-3 text-xs">
                  <input
                    type="password"
                    value={oldPwd}
                    onChange={(e) => setOldPwd(e.target.value)}
                    placeholder="当前密码"
                    required
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 outline-none focus:border-[var(--accent)]"
                  />
                  <input
                    type="password"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    placeholder="新密码（至少 12 位）"
                    required
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 outline-none focus:border-[var(--accent)]"
                  />
                  <input
                    type="password"
                    value={newPwd2}
                    onChange={(e) => setNewPwd2(e.target.value)}
                    placeholder="确认新密码"
                    required
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 outline-none focus:border-[var(--accent)]"
                  />
                  {authError && (
                    <div className="rounded-lg bg-[var(--down-soft)] px-3 py-2 text-xs text-[var(--down)]">
                      {authError}
                    </div>
                  )}
                  <button type="submit" className="fg-btn-primary h-9 w-full text-xs font-medium">
                    更新超管密码
                  </button>
                </form>
              </div>

              <div className="border-t border-[var(--border)] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[var(--ink-1)]">双因素认证（MFA / TOTP）</h2>
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      mfa.enabled ? "bg-[var(--up-soft)] text-[var(--up)]" : "bg-[var(--panel-2)] text-[var(--ink-3)]"
                    }`}
                  >
                    {mfa.enabled ? `已启用 · 剩余 ${mfa.recoveryRemaining} 个恢复码` : "未启用"}
                  </span>
                </div>
                {!mfa.enabled && !mfaSetup && (
                  <button
                    type="button"
                    onClick={async () => {
                      setMfaError("");
                      try {
                        const res = await api<{ secret: string; uri: string; recoveryCodes: string[] }>("/api/office/mfa", { op: "setup" });
                        setMfaSetup(res);
                      } catch (err) {
                        setMfaError(err instanceof Error ? err.message : "初始化失败");
                      }
                    }}
                    className="fg-btn-secondary mt-3 h-9 w-full text-xs font-medium"
                  >
                    开启 TOTP 双因素认证
                  </button>
                )}
                {mfaSetup && (
                  <div className="mt-3 space-y-2.5 text-xs">
                    <p className="text-[var(--ink-2)]">在身份验证器（1Password / Google Authenticator）中添加以下密钥，并妥善保存一次性恢复码：</p>
                    <div className="rounded-lg bg-[var(--panel-2)] p-2.5 font-mono text-[11px] break-all">
                      <div>Secret: {mfaSetup.secret}</div>
                      <div className="mt-1 text-[var(--ink-3)]">{mfaSetup.uri}</div>
                    </div>
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 font-mono text-[11px]">
                      <div className="mb-1 font-sans font-medium text-amber-700">一次性恢复码（仅展示这一次）：</div>
                      <div className="grid grid-cols-2 gap-1">
                        {mfaSetup.recoveryCodes.map((c) => (
                          <span key={c}>{c}</span>
                        ))}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <input
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value)}
                        placeholder="输入验证器 6 位动态码确认启用"
                        className="h-9 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono outline-none"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          setMfaError("");
                          try {
                            await api("/api/office/mfa", { op: "confirm", code: mfaCode });
                            setMfaSetup(null);
                            setMfaCode("");
                            flash("双因素认证已启用");
                            refreshOffice();
                          } catch (err) {
                            setMfaError(err instanceof Error ? err.message : "校验失败");
                          }
                        }}
                        className="fg-btn-primary h-9 px-3.5 text-xs font-medium"
                      >
                        确认启用
                      </button>
                    </div>
                  </div>
                )}
                {mfa.enabled && (
                  <div className="mt-3 flex gap-2 text-xs">
                    <input
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="输入 6 位动态码或恢复码以停用"
                      className="h-9 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        setMfaError("");
                        try {
                          await api("/api/office/mfa", { op: "disable", code: mfaCode });
                          setMfaCode("");
                          flash("已停用双因素认证");
                          refreshOffice();
                        } catch (err) {
                          setMfaError(err instanceof Error ? err.message : "校验失败");
                        }
                      }}
                      className="fg-btn-secondary h-9 px-3 text-xs text-[var(--down)]"
                    >
                      停用 MFA
                    </button>
                  </div>
                )}
                {mfaError && (
                  <div className="mt-2 rounded-lg bg-[var(--down-soft)] px-3 py-2 text-xs text-[var(--down)]">
                    {mfaError}
                  </div>
                )}
              </div>
            </section>

            <section className="fg-card overflow-hidden lg:col-span-7">
              <div className="border-b border-[var(--border)] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                  超管操作审计日志（最近 {adminAuditLogs.length} 条）
                </h2>
              </div>
              <div className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto text-xs">
                {adminAuditLogs.length === 0 ? (
                  <div className="py-12 text-center text-[var(--ink-3)]">暂无操作记录</div>
                ) : (
                  adminAuditLogs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between gap-4 px-5 py-3">
                      <div>
                        <span className="font-medium text-[var(--ink-1)]">{log.action}</span>
                        <span className="ml-2 text-[var(--ink-2)]">{log.detail}</span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                        {new Date(log.createdAt).toLocaleString("zh-CN", {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
