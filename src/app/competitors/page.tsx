"use client";

import React, { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { RankMark, ScopeDot } from "@/components/ui/ScopeMark";
import { useGeoStore } from "@/store/useGeoStore";

export default function CompetitorsPage() {
  const { brands, activeBrandId, probes, updateBrand } = useGeoStore();
  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = probes.filter((p) => p.brandId === brand?.id);

  const [newComp, setNewComp] = useState("");

  const sovList = useMemo(() => {
    if (!brand) return [];
    const total = Math.max(brandProbes.length, 1);
    const selfHits = brandProbes.filter((p) => p.mentioned).length;
    const rows = [
      {
        name: brand.name,
        isSelf: true,
        hits: selfHits,
        rate: Math.round((selfHits / total) * 100),
      },
      ...brand.competitors.map((c) => {
        const lowerC = c.toLowerCase();
        const hits = brandProbes.filter(
          (p) =>
            p.competitorsMentioned.includes(c) || p.answerText.toLowerCase().includes(lowerC)
        ).length;
        return {
          name: c,
          isSelf: false,
          hits,
          rate: Math.round((hits / total) * 100),
        };
      }),
    ];
    return rows.sort((a, b) => b.rate - a.rate);
  }, [brand, brandProbes]);

  if (!brand) {
    return (
      <GeoShell>
        <div className="p-8 text-sm text-[#6b7487]">请先新建品牌档案</div>
      </GeoShell>
    );
  }

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[28px] font-medium leading-[1.2] text-[#0f172a]">
            竞品声量与格局对比
          </h1>
          <p className="mt-1 text-sm text-[#6b7487]">
            对比「{brand.name}」与核心竞品在相同 AI 问句下的推荐声量份额（SOV）与占位差距
          </p>
        </div>

        {/* Manage Competitors */}
        <section className="rounded-xl border border-black/[0.08] bg-white p-5">
          <div className="text-xs font-medium text-[#4b5565]">追踪竞品列表</div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {brand.competitors.map((c) => (
              <span
                key={c}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-3 text-xs text-[#111827]"
              >
                <span>{c}</span>
                <button
                  onClick={() =>
                    updateBrand(brand.id, {
                      competitors: brand.competitors.filter((x) => x !== c),
                    })
                  }
                  className="text-[#6b7487] hover:text-[#dc2626]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
              </span>
            ))}
            <div className="flex items-center gap-1.5">
              <input
                value={newComp}
                onChange={(e) => setNewComp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newComp.trim()) {
                    updateBrand(brand.id, {
                      competitors: [...new Set([...brand.competitors, newComp.trim()])],
                    });
                    setNewComp("");
                  }
                }}
                placeholder="新增竞品名称"
                className="h-8 w-40 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs outline-none focus:border-[#0e6e7e]"
              />
              <button
                onClick={() => {
                  if (!newComp.trim()) return;
                  updateBrand(brand.id, {
                    competitors: [...new Set([...brand.competitors, newComp.trim()])],
                  });
                  setNewComp("");
                }}
                className="flex h-8 items-center gap-1 rounded-lg bg-[#0f172a] px-3 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} /> 添加
              </button>
            </div>
          </div>
        </section>

        {/* Share of Voice Comparison */}
        <section className="rounded-xl border border-black/[0.08] bg-white p-6">
          <h2 className="text-sm font-medium text-[#0f172a]">
            AI 推荐声量份额排行（基于 {brandProbes.length} 次实测）
          </h2>
          <div className="mt-5 space-y-4">
            {sovList.map((row) => (
              <div key={row.name} className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className={row.isSelf ? "font-medium text-[#0f172a]" : "text-[#4b5565]"}>{row.name}</span>
                    {row.isSelf && (
                      <span className="rounded border border-black/[0.1] px-1.5 text-[11px] leading-4 text-[#6b7487]">
                        我方品牌
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[#6b7487] tabular-nums">
                    提及 {row.hits} 次 ·{" "}
                    <span className="font-medium text-[#0f172a]">{row.rate}%</span>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#eceff4]">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(row.rate, 2)}%`,
                      backgroundColor: row.isSelf ? "#0e6e7e" : "#94a3b8",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Head-to-Head Matrix */}
        <section className="overflow-hidden rounded-xl border border-black/[0.08] bg-white">
          <div className="border-b border-black/[0.06] px-5 py-3.5">
            <h2 className="text-sm font-medium text-[#0f172a]">逐问句同屏攻防矩阵</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.06] text-[#6b7487]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">监测问句</th>
                  <th className="px-4 py-2.5 font-medium">引擎</th>
                  <th className="px-4 py-2.5 font-medium">{brand.name}</th>
                  {brand.competitors.map((c) => (
                    <th key={c} className="px-4 py-2.5 font-medium">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {brandProbes.map((p) => (
                  <tr key={p.id} className="hover:bg-[#f8fafc]">
                    <td className="max-w-xs truncate px-5 py-3 text-[#111827]">
                      {p.promptText}
                    </td>
                    <td className="px-4 py-3 text-[#6b7487]">{p.engineName}</td>
                    <td className="px-4 py-3">
                      <RankMark mentioned={p.mentioned} rank={p.rank} />
                    </td>
                    {brand.competitors.map((c) => (
                      <td key={c} className="px-4 py-3 text-[#4b5565]">
                        {p.competitorsMentioned.includes(c) ||
                        p.answerText.toLowerCase().includes(c.toLowerCase()) ? (
                          <span className="inline-flex items-center gap-1.5">
                            <ScopeDot live color="#64748b" />
                            已出现
                          </span>
                        ) : (
                          <span className="text-[#94a3b8]">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </GeoShell>
  );
}
