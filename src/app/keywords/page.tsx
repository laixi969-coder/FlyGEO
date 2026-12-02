"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ExternalLink,
  Flame,
  Loader2,
  Plus,
  Radar,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { getBrandMeasurements } from "@/lib/geo/measurements";
import { useGeoStore, type BrandKeywordPool } from "@/store/useGeoStore";

type PoolKey = keyof BrandKeywordPool;

const POOL_META: Array<{
  key: PoolKey;
  title: string;
  desc: string;
  badgeStyle: React.CSSProperties;
}> = [
  {
    key: "neutral",
    title: "中性词池",
    desc: "品牌名、核心品类词、型号词，追踪日常曝光与自然推荐词",
    badgeStyle: { backgroundColor: "var(--accent-soft)", color: "var(--accent)" },
  },
  {
    key: "negative",
    title: "负向风险词池",
    desc: "避坑、售后、投诉、故障等敏感词，触发高危舆情预警",
    badgeStyle: { backgroundColor: "var(--down-soft)", color: "var(--down)" },
  },
  {
    key: "event",
    title: "事件与竞品词池",
    desc: "竞品横评、大促节点、行业事件，捕捉突发性搜索热度",
    badgeStyle: { backgroundColor: "var(--warn-soft)", color: "var(--warn)" },
  },
];

interface LiveScanHit {
  title: string;
  domain: string;
  url: string;
  summary: string;
  layer: string;
}

export default function KeywordRadarPage() {
  const router = useRouter();
  const {
    brands,
    activeBrandId,
    probes,
    reputations,
    prompts,
    engines,
    integrations,
    keywordPools,
    updateKeywordPool,
    addPrompt,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = getBrandMeasurements(probes, brand?.id);
  const brandReps = reputations.filter((r) => r.brandId === brand?.id);
  const brandPrompts = prompts.filter((p) => p.brandId === brand?.id);

  const pool: BrandKeywordPool = useMemo(() => {
    if (!brand) return { neutral: [], negative: [], event: [] };
    return (
      keywordPools[brand.id] || {
        neutral: [...brand.categories.slice(0, 3), brand.name],
        negative: [`${brand.name}避坑`, `${brand.name}售后怎么样`, `${brand.categories[0] || "产品"}差评`],
        event: brand.competitors.slice(0, 2).map((c) => `${brand.name}和${c}对比`),
      }
    );
  }, [brand, keywordPools]);

  const [inputs, setInputs] = useState<Record<PoolKey, string>>({
    neutral: "",
    negative: "",
    event: "",
  });
  const [scanningKw, setScanningKw] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<{
    keyword: string;
    mode: "live" | "demo";
    providerUsed: string;
    hits: LiveScanHit[];
  } | null>(null);
  const [addedToast, setAddedToast] = useState<string | null>(null);

  const deepseekEngine = engines.find((e) => e.id === "deepseek");

  const handleAddWord = (key: PoolKey) => {
    if (!brand) return;
    const val = inputs[key].trim();
    if (!val) return;
    if (pool[key].includes(val)) {
      setInputs((prev) => ({ ...prev, [key]: "" }));
      return;
    }
    updateKeywordPool(brand.id, {
      ...pool,
      [key]: [val, ...pool[key]],
    });
    setInputs((prev) => ({ ...prev, [key]: "" }));
  };

  const handleRemoveWord = (key: PoolKey, word: string) => {
    if (!brand) return;
    updateKeywordPool(brand.id, {
      ...pool,
      [key]: pool[key].filter((w) => w !== word),
    });
  };

  const handleLiveScan = async (keyword: string, poolKey: PoolKey) => {
    if (!brand || scanningKw) return;
    setScanningKw(keyword);
    try {
      const res = await fetch("/api/geo/keyword-radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName: brand.name,
          keyword,
          pool: poolKey,
          deepseekApiKey: deepseekEngine?.apiKey || "",
          integrations,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setScanResult({
          keyword,
          mode: data.mode || "demo",
          providerUsed: data.providerUsed || "none",
          hits: Array.isArray(data.hits) ? data.hits : [],
        });
      }
    } finally {
      setScanningKw(null);
    }
  };

  // Compute radar matrix for all keywords across the 3 pools
  const radarRows = useMemo(() => {
    const all: Array<{ word: string; pool: PoolKey }> = [
      ...pool.negative.map((word) => ({ word, pool: "negative" as const })),
      ...pool.event.map((word) => ({ word, pool: "event" as const })),
      ...pool.neutral.map((word) => ({ word, pool: "neutral" as const })),
    ];

    return all.map((item) => {
      const kwLower = item.word.toLowerCase();
      const probeHits = brandProbes.filter(
        (p) =>
          p.promptText.toLowerCase().includes(kwLower) ||
          p.answerText.toLowerCase().includes(kwLower)
      );
      const repHits = brandReps.filter(
        (r) =>
          r.title.toLowerCase().includes(kwLower) ||
          r.excerpt.toLowerCase().includes(kwLower) ||
          r.topicTag.toLowerCase().includes(kwLower)
      );
      const alreadyMonitored = brandPrompts.some((p) =>
        p.text.toLowerCase().includes(kwLower)
      );
      const hits = probeHits.length + repHits.length;
      const riskLevel =
        item.pool === "negative" || repHits.some((r) => r.aiRiskLevel === "high")
          ? "high"
          : item.pool === "event"
            ? "medium"
            : "low";
      return {
        ...item,
        probeCount: probeHits.length,
        repCount: repHits.length,
        alreadyMonitored,
        hits,
        riskLevel,
      };
    });
  }, [pool, brandProbes, brandReps, brandPrompts]);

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
              关键词与场景问法
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              按业务整理核心词、长尾词和用户问法，跟踪生成式搜索中的品牌提及。
            </p>
          </div>
          {addedToast && (
            <div className="rounded-lg bg-[var(--up-soft)] px-3 py-1.5 text-xs font-medium text-[var(--up)]">
              {addedToast}
            </div>
          )}
        </div>

        <section className="fg-card overflow-hidden p-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-semibold">场景问法与监测词表（{brandPrompts.length} 题）</h2>
            <a href="/probes#question-bank" className="text-xs text-[var(--accent)]">管理问句与导入词表</a>
          </div>
          {brandPrompts.length ? <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr>
            {["核心词", "长尾词", "用户问法", "意图", "监测状态"].map((k) => <th key={k} className="px-2 py-2">{k}</th>)}
          </tr></thead><tbody>{brandPrompts.map((p) => <tr className="border-t border-[var(--border)]" key={p.id}>
            <td className="px-2 py-2">{p.coreKeyword || "待补"}</td><td className="px-2 py-2">{p.longTailKeyword || "待补"}</td>
            <td className="px-2 py-2">{p.text}</td><td className="px-2 py-2">{p.intent}</td><td className="whitespace-nowrap px-2 py-2">{p.enabled ? "已启用" : "候选"}</td>
          </tr>)}</tbody></table></div> : <p className="text-xs">从题库导入首批问法后，可在这里查看词与题的对应关系。</p>}
        </section>

        {/* 3 Keyword Pools */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {POOL_META.map((meta) => (
            <section key={meta.key} className="fg-card flex flex-col p-5">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="rounded-md px-2 py-0.5 text-xs font-medium"
                  style={meta.badgeStyle}
                >
                  {meta.title}
                </span>
                <span className="font-mono text-xs text-[var(--ink-3)] tabular-nums">
                  {pool[meta.key].length} 词
                </span>
              </div>
              <p className="mt-2 text-xs text-[var(--ink-3)]">{meta.desc}</p>

              <div className="mt-3.5 flex flex-wrap gap-1.5">
                {pool[meta.key].map((word) => (
                  <span
                    key={word}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 py-1 text-xs text-[var(--ink-1)]"
                  >
                    <span>{word}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveWord(meta.key, word)}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                      aria-label={`移除 ${word}`}
                    >
                      <X className="h-3 w-3" strokeWidth={1.6} />
                    </button>
                  </span>
                ))}
              </div>

              <div className="mt-auto flex items-center gap-1.5 pt-4">
                <input
                  value={inputs[meta.key]}
                  onChange={(e) => setInputs((prev) => ({ ...prev, [meta.key]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddWord(meta.key);
                    }
                  }}
                  placeholder={`添加${meta.title.replace("池", "")}...`}
                  className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={() => handleAddWord(meta.key)}
                  className="fg-btn-secondary flex h-8 items-center gap-1 px-2.5 text-xs font-medium"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.75} /> 添加
                </button>
              </div>
            </section>
          ))}
        </div>

        {/* Live Search Result Drawer */}
        {scanResult && (
          <section className="fg-card border-[var(--accent)]/30 p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Radar className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                  实时扫描结果：「{brand.name} {scanResult.keyword}」
                </h2>
                <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--accent)]">
                  {scanResult.mode === "live" ? `Live · ${scanResult.providerUsed}` : "本地演示"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setScanResult(null)}
                className="text-xs text-[var(--ink-3)] hover:text-[var(--ink-1)]"
              >
                收起
              </button>
            </div>
            <div className="mt-4 divide-y divide-[var(--border)]">
              {scanResult.hits.map((h, i) => (
                <div key={i} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[var(--panel-2)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                        {h.layer}
                      </span>
                      <span className="text-xs font-medium text-[var(--ink-1)]">{h.title}</span>
                      {h.domain && (
                        <span className="font-mono text-[11px] text-[var(--ink-3)]">{h.domain}</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-[var(--ink-2)]">{h.summary}</p>
                  </div>
                  {h.url && (
                    <a
                      href={h.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      <span>原文</span>
                      <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
                    </a>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Radar Table */}
        <section className="fg-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                关键词出现次数与风险（{radarRows.length} 词）
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                点击「实时扫描」将调用 DeepSeek V4 Flash / 博查 / Tavily 联网检索最新讨论，并可一键转为监测问句或优化稿件
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)]/70 text-[var(--ink-3)]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">监测关键词</th>
                  <th className="px-4 py-2.5 font-medium">所属词池</th>
                  <th className="px-4 py-2.5 font-medium">工作台命中记录</th>
                  <th className="px-4 py-2.5 font-medium">风险等级</th>
                  <th className="px-4 py-2.5 font-medium">已有探测 / 声量</th>
                  <th className="px-5 py-2.5 text-right font-medium">联动操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {radarRows.map((row) => (
                  <tr key={`${row.pool}-${row.word}`} className="hover:bg-[var(--panel-2)]/60">
                    <td className="px-5 py-3 font-medium text-[var(--ink-1)]">{row.word}</td>
                    <td className="px-4 py-3">
                      <span
                        className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                        style={POOL_META.find((m) => m.key === row.pool)?.badgeStyle}
                      >
                        {POOL_META.find((m) => m.key === row.pool)?.title}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 font-mono font-medium text-[var(--ink-1)] tabular-nums">
                        <Flame className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
                        {row.hits}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {row.riskLevel === "high" ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[var(--down-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--down)]">
                          <AlertTriangle className="h-3 w-3" strokeWidth={1.6} /> 高风险
                        </span>
                      ) : row.riskLevel === "medium" ? (
                        <span className="rounded-md bg-[var(--warn-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--warn)]">
                          关注波动
                        </span>
                      ) : (
                        <span className="rounded-md bg-[var(--up-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--up)]">
                          平稳
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--ink-2)] tabular-nums">
                      {row.probeCount} 探测 · {row.repCount} 舆情
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={scanningKw === row.word}
                          onClick={() => handleLiveScan(row.word, row.pool)}
                          className="fg-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-[11.5px] font-medium disabled:opacity-50"
                        >
                          {scanningKw === row.word ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Search className="h-3 w-3" strokeWidth={1.6} />
                          )}
                          <span>实时扫描</span>
                        </button>
                        {!row.alreadyMonitored && (
                          <button
                            type="button"
                            onClick={() => {
                              const promptText =
                                row.pool === "negative"
                                  ? `${row.word}是真的吗？有哪些真实评价和避坑建议？`
                                  : `2026年选购${row.word}有哪些口碑可靠的品牌推荐？`;
                              addPrompt(
                                brand.id,
                                promptText,
                                row.pool === "negative" ? "口碑避坑" : "品类推荐",
                                "中部"
                              );
                              setAddedToast(`已将「${row.word}」生成问句并加入监测题库`);
                              setTimeout(() => setAddedToast(null), 3000);
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2.5 text-[11.5px] font-medium text-[var(--accent)] hover:opacity-90"
                          >
                            <Sparkles className="h-3 w-3" strokeWidth={1.6} />
                            <span>加题库</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            router.push(`/content?prompt=${encodeURIComponent(row.word)}`)
                          }
                          className="text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                        >
                          写稿
                        </button>
                      </div>
                    </td>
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
