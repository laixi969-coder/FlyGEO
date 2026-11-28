"use client";

import React, { useMemo } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import type { ActionItem, GeoContentPlatform } from "@/types/geo";

/**
 * Weak-engine -> Preferred AI Citation Channel routing matrix
 */
function recommendChannelForEngine(engineId: string, market: "domestic" | "global"): {
  channel: GeoContentPlatform;
  rationale: string;
} {
  if (market === "global") {
    return {
      channel: "Reddit / Medium 出海评测",
      rationale: "海外 AI 搜索高频抽取 Reddit 讨论与 Medium 深度实测。",
    };
  }
  switch (engineId) {
    case "doubao":
      return {
        channel: "小红书种草笔记",
        rationale: "豆包偏向抓取抖音/头条与小红书高互动真实体验内容。",
      };
    case "hunyuan":
      return {
        channel: "微信公众号长文",
        rationale: "腾讯元宝强依赖微信公众号生态与视频号图文信源。",
      };
    case "deepseek":
    case "kimi":
      return {
        channel: "知乎深度评测",
        rationale: "DeepSeek 与 Kimi 对知乎高赞结构化长文与参数对比表引用权重极高。",
      };
    case "qwen":
    case "ernie":
      return {
        channel: "权威新闻稿 / 百家号",
        rationale: "通义与文心高频引用权威财经/行业媒体与百家号公关稿件。",
      };
    default:
      return {
        channel: "官网 FAQ + JSON-LD Schema",
        rationale: "在官网沉淀结构化 FAQ 与事实卡数据单元，稳固全引擎基础认知。",
      };
  }
}

const STATUS_LABELS: Record<ActionItem["status"], string> = {
  todo: "待处理",
  writing: "撰稿中",
  published: "已发布",
  verified: "已验证收录",
};

export default function ActionsCenterPage() {
  const router = useRouter();
  const {
    brands,
    activeBrandId,
    probes,
    actionItems,
    addActionItem,
    updateActionItem,
    deleteActionItem,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = probes.filter((p) => p.brandId === brand?.id);
  const brandActions = actionItems.filter((a) => a.brandId === brand?.id);

  // Auto-diagnose exposure gaps from probe results (weak engines + unmentioned/low-rank prompts)
  const diagnosedOpportunities = useMemo(() => {
    if (!brand) return [];
    const byPrompt = new Map<
      string,
      {
        promptText: string;
        weakEngines: Array<{ id: string; name: string }>;
        worstMissing: boolean;
      }
    >();

    for (const p of brandProbes) {
      const isWeak = !p.mentioned || (p.rank !== null && p.rank >= 3);
      if (!isWeak) continue;
      const existing = byPrompt.get(p.promptText) || {
        promptText: p.promptText,
        weakEngines: [],
        worstMissing: false,
      };
      if (!existing.weakEngines.some((e) => e.id === p.engineId)) {
        existing.weakEngines.push({ id: p.engineId, name: p.engineName });
      }
      if (!p.mentioned) existing.worstMissing = true;
      byPrompt.set(p.promptText, existing);
    }

    return [...byPrompt.values()]
      .map((item) => {
        const primaryWeak = item.weakEngines[0];
        const rec = recommendChannelForEngine(primaryWeak.id, brand.market);
        const alreadyPlanned = brandActions.some((a) => a.promptText === item.promptText);
        return {
          ...item,
          recommendedChannel: rec.channel,
          reason: `${item.weakEngines.map((e) => e.name).join("、")} ${item.worstMissing ? "未提及本品牌" : "排名靠后（#3 及以后）"}。${rec.rationale}`,
          priority: item.worstMissing ? ("P0" as const) : ("P1" as const),
          alreadyPlanned,
        };
      })
      .sort((a, b) => (a.priority === "P0" ? -1 : 1) - (b.priority === "P0" ? -1 : 1));
  }, [brand, brandProbes, brandActions]);

  if (!brand) return null;

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[26px] font-medium leading-[1.2] tracking-[-0.015em] text-[#0f172a]">
            GEO 行动中心与本月优化排期
          </h1>
          <p className="mt-1 text-sm text-[#6b7487]">
            自动诊断 AI 未提及或弱势引擎的问句，按各引擎偏好信源确定发布阵地，建议每月聚焦推进 3–5 项核心行动
          </p>
        </div>

        {/* Auto-Diagnosed Opportunities */}
        <section className="rounded-xl border border-black/[0.08] bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-[#0f172a]">
                系统自动诊断的待攻克缺口（{diagnosedOpportunities.length} 项）
              </h2>
              <p className="mt-0.5 text-xs text-[#6b7487]">
                基于多引擎实测结果自动匹配弱势引擎偏好的高权发布渠道
              </p>
            </div>
          </div>

          <div className="mt-4 divide-y divide-black/[0.06]">
            {diagnosedOpportunities.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#6b7487]">
                暂无待攻克缺口，请先在「AI 探测与题库」发起一轮探测
              </div>
            ) : (
              diagnosedOpportunities.map((opp) => (
                <div
                  key={opp.promptText}
                  className="flex flex-wrap items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                          opp.priority === "P0"
                            ? "bg-[#fef2f2] text-[#dc2626]"
                            : "bg-[#fef3c7] text-[#b45309]"
                        }`}
                      >
                        {opp.priority}
                      </span>
                      <span className="text-xs font-medium text-[#0f172a]">{opp.promptText}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#6b7487]">{opp.reason}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="rounded bg-[#eef2ff] px-2 py-0.5 font-medium text-[#1d4ed8]">
                        推荐阵地：{opp.recommendedChannel}
                      </span>
                      {opp.weakEngines.map((e) => (
                        <span
                          key={e.id}
                          className="rounded bg-[#f1f5f9] px-2 py-0.5 text-[#4b5565]"
                        >
                          弱势：{e.name}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {opp.alreadyPlanned ? (
                      <span className="flex items-center gap-1 rounded-lg bg-[#f0fdf4] px-3 py-1.5 text-xs text-[#15803d]">
                        <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} /> 已在本月清单
                      </span>
                    ) : (
                      <button
                        onClick={() =>
                          addActionItem({
                            brandId: brand.id,
                            promptText: opp.promptText,
                            weakEngines: opp.weakEngines.map((e) => e.name),
                            recommendedChannel: opp.recommendedChannel,
                            reason: opp.reason,
                            priority: opp.priority,
                            status: "todo",
                          })
                        }
                        className="flex h-8 items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#111827] hover:bg-[#f8fafc]"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>加入本月行动</span>
                      </button>
                    )}
                    <button
                      onClick={() =>
                        router.push(
                          `/content?prompt=${encodeURIComponent(opp.promptText)}&platform=${encodeURIComponent(opp.recommendedChannel)}`
                        )
                      }
                      className="flex h-8 items-center gap-1 rounded-lg bg-[#0f172a] px-3 text-xs font-medium text-white hover:bg-[#1e293b]"
                    >
                      <span>去写稿</span>
                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Monthly Priority Action Plan */}
        <section className="rounded-xl border border-black/[0.08] bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-[#0f172a]">
                本月优先行动清单（{brandActions.length} 项）
              </h2>
              <p className="mt-0.5 text-xs text-[#6b7487]">
                推进节奏：待处理 → 撰稿与核对 → 发布回填链接 → 效果验证复测
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            {brandActions.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#6b7487]">
                从上方自动诊断缺口中选择 3–5 项加入本月行动计划
              </div>
            ) : (
              brandActions.map((act) => (
                <div
                  key={act.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-black/[0.08] bg-[#fafbfc] p-4 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[#0f172a] px-1.5 py-0.5 font-mono text-[10px] text-white">
                        {act.priority}
                      </span>
                      <span className="font-medium text-[#0f172a]">{act.promptText}</span>
                    </div>
                    <p className="mt-1 text-[#6b7487]">{act.reason}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="rounded bg-[#eef2ff] px-2 py-0.5 text-[#1d4ed8]">
                        阵地：{act.recommendedChannel}
                      </span>
                      <span className="text-[#6b7487]">
                        攻克引擎：{act.weakEngines.join("、")}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <select
                      value={act.status}
                      onChange={(e) =>
                        updateActionItem(act.id, {
                          status: e.target.value as ActionItem["status"],
                        })
                      }
                      className="h-8 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#111827] outline-none"
                    >
                      {(Object.keys(STATUS_LABELS) as ActionItem["status"][]).map((st) => (
                        <option key={st} value={st}>
                          {STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        updateActionItem(act.id, { status: "writing" });
                        router.push(
                          `/content?prompt=${encodeURIComponent(act.promptText)}&platform=${encodeURIComponent(act.recommendedChannel)}`
                        );
                      }}
                      className="h-8 rounded-lg border border-black/[0.1] bg-white px-3 font-medium text-[#1d4ed8] hover:bg-[#eef2ff]"
                    >
                      打开稿件工坊
                    </button>
                    <button
                      onClick={() => deleteActionItem(act.id)}
                      className="text-[#94a3b8] hover:text-[#dc2626]"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </GeoShell>
  );
}
