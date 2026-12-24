"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { RecommendationGaps } from "@/components/actions/RecommendationGaps";
import { useGeoStore } from "@/store/useGeoStore";
import { actionProgress, comparableVerification, confirmedCitation } from "@/lib/geo/verification";
import type { ActionItem } from "@/types/geo";

const STATUS_LABELS: Record<ActionItem["status"], string> = {
  todo: "待处理",
  writing: "撰稿中",
  published: "已发布",
  verified: "已完成可比复测",
};

export default function ActionsCenterPage() {
  const router = useRouter();
  const {
    brands,
    activeBrandId,
    articles,
    actionItems,

    deleteActionItem,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandActions = actionItems.filter((a) => a.brandId === brand?.id);

  if (!brand) return null;

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
            GEO 行动中心与本月优化排期
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-3)]">
            从真实问句定位缺口，核对竞品原话与品牌档案，再安排撰稿和复测。
          </p>
        </div>

        <RecommendationGaps key={brand.id} brand={brand} />

        {/* Monthly Priority Action Plan */}
        <section className="fg-card p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[var(--ink-1)]">
                本月优先行动清单（{brandActions.length} 项）
              </h2>
              <p className="mt-1 text-[13.5px] text-[var(--ink-3)]">
                任一关联稿件完成可比复测即计入行动进度。同页引用单独标注，若缺口仍在，可重新排期。
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {brandActions.length === 0 ? (
              <div className="py-10 text-center text-sm text-[var(--ink-3)]">
                从上方自动诊断缺口中选择 3–5 项加入本月行动计划
              </div>
            ) : (
              brandActions.map((act) => (
                <div
                  key={act.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[var(--accent)] px-2 py-0.5 font-mono text-xs text-[var(--on-accent)]">
                        {act.priority}
                      </span>
                      <span className="font-semibold text-[var(--ink-1)]">{act.promptText}</span>
                    </div>
                    <p className="mt-1.5 text-[13.5px] text-[var(--ink-2)]">{act.reason}</p>
                    {articles.filter(a=>a.brandId===brand.id && (a.actionId===act.id || a.id===act.articleId)).map(a=>
                      <button key={a.id} className="mt-2 block text-left text-[13.5px] font-medium text-[var(--accent)] hover:underline" onClick={()=>router.push("/content?article="+encodeURIComponent(a.id))}>
                        {a.publishedUrl ? (comparableVerification(a.verification) ? "复测可比" : "已回填") : "草稿"}{confirmedCitation(a) && " · 同页引用"} · {a.title} · 第 {a.revision ?? 1} 版 →
                      </button>)}
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded bg-[var(--accent-soft)] px-2.5 py-0.5 font-medium text-[var(--accent)]">
                        阵地：{act.recommendedChannel}
                      </span>
                      <span className="text-[var(--ink-3)]">
                        攻克引擎：{act.weakEngines.join("、")}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-[var(--ink-2)]">{STATUS_LABELS[actionProgress(act, articles)]}</span>
                    <button
                      onClick={() => {
                        router.push(
                          `/content?action=${encodeURIComponent(act.id)}`
                        );
                      }}
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3.5 text-[13.5px] font-medium text-[var(--accent)] hover:bg-[var(--panel-2)]"
                    >
                      打开稿件工坊
                    </button>
                    <button
                      onClick={() => deleteActionItem(act.id)}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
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
