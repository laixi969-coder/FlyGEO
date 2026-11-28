"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Handshake, Loader2, Plus, Settings2, Trash2, Users } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import { CURATED_CREATORS } from "@/data/mediaChannels";
import { getActiveCreatorGateways } from "@/data/gatewayTemplates";
import type { CreatorInquiry, CreatorProfile } from "@/types/geo";

const STATUS_LABEL: Record<CreatorInquiry["status"], string> = {
  scouting: "寻访中",
  contacted: "已建联",
  scheduled: "排期中",
  published: "已发布",
};

export default function CreatorsPage() {
  const {
    brands,
    activeBrandId,
    creatorInquiries,
    distributionGateways,
    addCreatorInquiry,
    updateCreatorInquiry,
    deleteCreatorInquiry,
  } = useGeoStore();

  const activeCreatorGateways = useMemo(
    () => getActiveCreatorGateways(distributionGateways),
    [distributionGateways]
  );

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandInquiries = creatorInquiries.filter((i) => i.brandId === brand?.id);

  const [platformFilter, setPlatformFilter] = useState<"全部" | "抖音" | "小红书" | "B站" | "知乎">("全部");
  const [tierFilter, setTierFilter] = useState<string>("全部");
  const [search, setSearch] = useState("");

  const [modalCreator, setModalCreator] = useState<CreatorProfile | null>(null);
  const [customScoutOpen, setCustomScoutOpen] = useState(false);
  const [brief, setBrief] = useState("");
  const [budget, setBudget] = useState(5000);
  const [selectedGatewayMode, setSelectedGatewayMode] = useState<string>("__all__");
  const [submitting, setSubmitting] = useState(false);
  const [dispatchMsg, setDispatchMsg] = useState<string | null>(null);

  const filteredCreators = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CURATED_CREATORS.filter((c) => {
      if (platformFilter !== "全部" && c.platform !== platformFilter) return false;
      if (tierFilter !== "全部" && c.priceTier !== tierFilter) return false;
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.category.toLowerCase().includes(q) &&
        !c.region.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [platformFilter, tierFilter, search]);

  if (!brand) {
    return (
      <GeoShell>
        <div className="p-8 text-sm text-[var(--ink-3)]">请先新建品牌档案</div>
      </GeoShell>
    );
  }

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              达人合作与口碑种草寻访
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              筛选高 AI 引用结构的抖音、小红书、B站与知乎垂直达人，发起建联需求并追踪排期与发布链接
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin?tab=gateways"
              className="fg-btn-secondary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-medium"
            >
              <Settings2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
              <span>
                {activeCreatorGateways.length > 0
                  ? `已启用 ${activeCreatorGateways.length} 个履约派单网关`
                  : "配置飞书 / 企微 / Webhook 派单"}
              </span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setModalCreator(null);
                setCustomScoutOpen(true);
                setSelectedGatewayMode(activeCreatorGateways.length > 0 ? "__all__" : "__local__");
                setBrief(`围绕「${brand.name}」${brand.categories[0] || "核心产品"}做真实对比评测，要求结构清晰、客观展示优缺点与适用人群`);
                setBudget(5000);
              }}
              className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              <span>提交定制寻访需求</span>
            </button>
          </div>
        </div>

        {dispatchMsg && (
          <div className="rounded-xl border border-[var(--up)]/25 bg-[var(--up-soft)] px-4 py-3 text-xs text-[var(--up)]">
            {dispatchMsg}
          </div>
        )}

        {/* Filters */}
        <section className="fg-card flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {(["全部", "小红书", "抖音", "知乎", "B站"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPlatformFilter(p)}
                className={`h-8 rounded-lg px-3 font-medium transition-colors ${
                  platformFilter === p
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[var(--panel-2)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                }`}
              >
                {p}
              </button>
            ))}

            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
            >
              <option value="全部">参考预算：全部</option>
              <option value="5千以下">5千以下</option>
              <option value="5千-1万">5千-1万</option>
              <option value="1万-3万">1万-3万</option>
              <option value="3万以上">3万以上</option>
            </select>
          </div>

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索达人名 / 类目 / 地区..."
            className="h-8 w-56 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
          />
        </section>

        {/* Creator Cards */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredCreators.map((c) => (
            <article key={c.id} className="fg-card fg-card-interactive flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                      {c.platform}
                    </span>
                    <span className="text-[11px] text-[var(--ink-3)]">{c.region}</span>
                  </div>
                  <h2 className="mt-2 text-sm font-semibold text-[var(--ink-1)]">{c.name}</h2>
                  <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">{c.category}</p>
                </div>
                <div className="text-right">
                  <div className="font-mono text-base font-semibold text-[var(--ink-1)] tabular-nums">
                    ¥{c.priceYuan.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-[var(--ink-3)]">参考报价</div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-[var(--panel-2)] p-2.5 text-center">
                <div>
                  <div className="font-mono text-xs font-semibold text-[var(--ink-1)] tabular-nums">
                    {c.followers}
                  </div>
                  <div className="text-[10.5px] text-[var(--ink-3)]">粉丝量</div>
                </div>
                <div>
                  <div className="font-mono text-xs font-semibold text-[var(--ink-1)] tabular-nums">
                    {c.engagementRate}
                  </div>
                  <div className="text-[10.5px] text-[var(--ink-3)]">互动率</div>
                </div>
                <div>
                  <div className="font-mono text-xs font-semibold text-[var(--ink-1)] tabular-nums">
                    {c.avgViews}
                  </div>
                  <div className="text-[10.5px] text-[var(--ink-3)]">均播/均阅</div>
                </div>
              </div>

              <p className="mt-3 text-xs leading-5 text-[var(--ink-2)]">{c.note}</p>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {c.aiFriendlyTags.map((t) => (
                  <span
                    key={t}
                    className="rounded bg-[var(--panel-2)] px-2 py-0.5 text-[10.5px] text-[var(--ink-2)]"
                  >
                    {t}
                  </span>
                ))}
              </div>

              <div className="mt-auto pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setModalCreator(c);
                    setCustomScoutOpen(true);
                    setSelectedGatewayMode(
                      activeCreatorGateways.length > 0 ? "__all__" : "__local__"
                    );
                    setBudget(c.priceYuan);
                    setBrief(
                      `希望邀请「${c.name}」针对「${brand.name}」输出真实场景评测，覆盖核心差异点与客观参数`
                    );
                  }}
                  className="fg-btn-primary flex h-9 w-full items-center justify-center gap-1.5 text-xs font-medium"
                >
                  <Handshake className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>发起合作建联</span>
                </button>
              </div>
            </article>
          ))}
        </div>

        {/* Inquiries Board */}
        <section className="fg-card overflow-hidden">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-3.5">
            <Users className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
            <h2 className="text-sm font-semibold text-[var(--ink-1)]">
              合作建联与排期进度（{brandInquiries.length} 项）
            </h2>
          </div>

          {brandInquiries.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--ink-3)]">
              暂无达人合作记录，可选择上方达人发起建联或提交定制寻访需求
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {brandInquiries.map((inq) => (
                <div key={inq.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--ink-1)]">{inq.creatorName}</span>
                      <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
                        {inq.platform}
                      </span>
                      {inq.gatewayName && (
                        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent)]">
                          派单：{inq.gatewayName}
                        </span>
                      )}
                      <span className="font-mono text-[var(--ink-3)] tabular-nums">
                        预算 ¥{inq.budgetYuan.toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--ink-2)]">{inq.brief}</p>
                    {inq.dispatchNote && (
                      <p className="mt-1 text-[11px] text-[var(--ink-3)]">{inq.dispatchNote}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value={inq.status}
                      onChange={(e) =>
                        updateCreatorInquiry(inq.id, {
                          status: e.target.value as CreatorInquiry["status"],
                        })
                      }
                      className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
                    >
                      {(Object.keys(STATUS_LABEL) as Array<CreatorInquiry["status"]>).map((st) => (
                        <option key={st} value={st}>
                          {STATUS_LABEL[st]}
                        </option>
                      ))}
                    </select>
                    {inq.status === "published" && (
                      <CheckCircle2 className="h-4 w-4 text-[var(--up)]" strokeWidth={1.6} />
                    )}
                    <button
                      type="button"
                      onClick={() => deleteCreatorInquiry(inq.id)}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                      aria-label="删除建联记录"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Inquiry Modal */}
        {customScoutOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]">
            <div className="fg-card w-full max-w-lg p-6 shadow-[var(--shadow-lg)]">
              <h3 className="text-base font-semibold text-[var(--ink-1)]">
                {modalCreator ? `发起合作建联 · ${modalCreator.name}` : "提交定制达人寻访需求"}
              </h3>
              <div className="mt-4 space-y-3 text-xs">
                <label className="block space-y-1.5">
                  <span className="font-medium text-[var(--ink-1)]">单篇参考预算（元）</span>
                  <input
                    type="number"
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value) || 0)}
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="font-medium text-[var(--ink-1)]">合作 Brief 与核心事实要点</span>
                  <textarea
                    rows={4}
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                    className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-medium text-[var(--ink-1)]">派单通知网关（飞书 / 企微 / 钉钉 / 代理商 API）</span>
                  <select
                    value={selectedGatewayMode}
                    onChange={(e) => setSelectedGatewayMode(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
                  >
                    {activeCreatorGateways.length > 0 && (
                      <option value="__all__">
                        同步推送至全部已启用达人网关（共 {activeCreatorGateways.length} 个）
                      </option>
                    )}
                    {activeCreatorGateways.map((g) => (
                      <option key={g.id} value={g.id}>
                        仅推送至：{g.name}
                      </option>
                    ))}
                    <option value="__local__">仅在本地建立建联记录（不推送外部通知）</option>
                  </select>
                </label>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCustomScoutOpen(false)}
                  className="fg-btn-secondary h-9 px-4 text-xs font-medium"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    const creatorName = modalCreator ? modalCreator.name : "定制达人寻访需求";
                    const platform = modalCreator ? modalCreator.platform : "抖音 / 小红书";
                    const resolvedBrief = brief.trim() || "标准 GEO 评测合作";
                    const targetGateways =
                      selectedGatewayMode === "__local__"
                        ? []
                        : selectedGatewayMode === "__all__"
                          ? activeCreatorGateways
                          : activeCreatorGateways.filter((g) => g.id === selectedGatewayMode);

                    setSubmitting(true);
                    setDispatchMsg(null);
                    try {
                      let dispatchNote = "已建立本地达人合作追踪记录（可在后台配置飞书/企微/Webhook 自动派单）";
                      let gatewayName: string | undefined;
                      let externalOrderId: string | undefined;

                      if (targetGateways.length > 0) {
                        const res = await fetch("/api/geo/dispatch-creator", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            gateways: targetGateways,
                            brandName: brand.name,
                            creatorName,
                            platform,
                            budgetYuan: budget,
                            brief: resolvedBrief,
                            isCustomScout: !modalCreator,
                          }),
                        });
                        const data = await res.json();
                        dispatchNote = data.message || dispatchNote;
                        gatewayName = data.gatewayName || undefined;
                        externalOrderId = data.externalOrderId || undefined;
                      }

                      addCreatorInquiry({
                        brandId: brand.id,
                        creatorId: modalCreator?.id,
                        creatorName,
                        platform,
                        budgetYuan: budget,
                        brief: resolvedBrief,
                        status: "scouting",
                        gatewayName,
                        dispatchNote,
                        externalOrderId,
                      });
                      setDispatchMsg(dispatchNote);
                      setCustomScoutOpen(false);
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>提交并追踪进度</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </GeoShell>
  );
}
