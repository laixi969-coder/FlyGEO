"use client";

import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import { safeLink } from "@/lib/geo/sourceLinks";
import { csvCell } from "@/lib/geo/exportText";
import { usesProviderOrigin } from "@/data/engines";
import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Flame,
  FolderKanban,
  Globe2,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import {
  KeywordZoneImporter,
  SCOPE_TYPE_META,
} from "@/components/keywords/KeywordZoneImporter";
import { getBrandMeasurements } from "@/lib/geo/measurements";
import { questionKey } from "@/lib/geo/userQuestions";
import { useGeoStore, type BrandKeywordPool } from "@/store/useGeoStore";
import type { KeywordScopeType, PromptIntent } from "@/types/geo";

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

interface ZoneEntry {
  key: string;
  scopeType: KeywordScopeType;
  scopeName: string;
  count: number;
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
    keywordAssets,
    keywordImportBatches,
    updateKeywordPool,
    deleteKeywordAsset,
    syncKeywordAssetsToFlyGeo,
    addPrompt,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = useMemo(() => getBrandMeasurements(probes, brand?.id, brand), [probes, brand]);
  const brandReps = reputations.filter((r) => r.brandId === brand?.id);
  const brandPrompts = prompts.filter((p) => p.brandId === brand?.id);
  const brandAssets = useMemo(
    () => keywordAssets.filter((a) => a.brandId === brand?.id),
    [keywordAssets, brand?.id]
  );
  const brandBatches = useMemo(
    () => keywordImportBatches.filter((b) => b.brandId === brand?.id),
    [keywordImportBatches, brand?.id]
  );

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

  // Scoped Zone Hub state
  const [selectedZoneKey, setSelectedZoneKey] = useState<string>("all");
  const [assetSearch, setAssetSearch] = useState("");
  const [assetIntentFilter, setAssetIntentFilter] = useState<"all" | PromptIntent>("all");
  const [importerOpen, setImporterOpen] = useState(false);
  const [importerTab, setImporterTab] = useState<"import" | "mining">("import");
  const [importerScope, setImporterScope] = useState<{
    scopeType: KeywordScopeType;
    scopeName: string;
  } | null>(null);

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

  const deepseekEngine = engines.find((e) => e.id === "deepseek" && usesProviderOrigin(e));

  const showToast = (msg: string) => {
    setAddedToast(msg);
    setTimeout(() => setAddedToast(null), 4000);
  };

  // Build unified zone pills: Brand Zone + Category Zones + Product Zones + Any Custom Imported Zones
  const zones: ZoneEntry[] = useMemo(() => {
    if (!brand) return [];
    const map = new Map<string, ZoneEntry>();
    const addZone = (scopeType: KeywordScopeType, scopeName: string) => {
      const clean = scopeName.trim();
      if (!clean) return;
      const key = `${scopeType}::${questionKey(clean)}`;
      if (!map.has(key)) {
        map.set(key, { key, scopeType, scopeName: clean, count: 0 });
      }
    };

    addZone("brand", brand.name);
    for (const cat of brand.categories) addZone("category", cat);
    for (const prod of brand.archive?.products || []) addZone("product", prod.name);

    for (const asset of brandAssets) {
      const key = `${asset.scopeType}::${questionKey(asset.scopeName)}`;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, {
          key,
          scopeType: asset.scopeType,
          scopeName: asset.scopeName,
          count: 1,
        });
      }
    }

    return [...map.values()];
  }, [brand, brandAssets]);

  const activeZone = useMemo(
    () => zones.find((z) => z.key === selectedZoneKey) || null,
    [zones, selectedZoneKey]
  );

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    return brandAssets.filter((a) => {
      if (activeZone) {
        const key = `${a.scopeType}::${questionKey(a.scopeName)}`;
        if (key !== activeZone.key) return false;
      }
      if (assetIntentFilter !== "all" && a.intent !== assetIntentFilter) return false;
      if (q) {
        const hay = `${a.coreKeyword} ${a.longTailKeyword} ${a.suggestedPrompt} ${a.scopeName} ${a.sourceLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [brandAssets, activeZone, assetIntentFilter, assetSearch]);

  const openImporterForCurrentZone = (tab: "import" | "mining") => {
    if (!brand) return;
    setImporterTab(tab);
    if (activeZone) {
      setImporterScope({
        scopeType: activeZone.scopeType,
        scopeName: activeZone.scopeName,
      });
    } else {
      setImporterScope({
        scopeType: brand.categories.length > 0 ? "category" : "brand",
        scopeName: brand.categories[0] || brand.name,
      });
    }
    setImporterOpen(true);
  };

  const handleExportAssetsCsv = () => {
    if (!brand || filteredAssets.length === 0) return;
    const header = [
      "归属类型",
      "归属区",
      "核心词",
      "长尾词",
      "场景问法",
      "意图",
      "词层",
      "词池",
      "GEO热度",
      "搜索量/指数",
      "来源",
    ];
    const lines = [
      header.join(","),
      ...filteredAssets.map((a) =>
        [
          SCOPE_TYPE_META[a.scopeType].short,
          a.scopeName,
          a.coreKeyword,
          a.longTailKeyword,
          a.suggestedPrompt,
          a.intent,
          a.tier,
          a.pool,
          a.heatScore,
          a.searchVolume ?? "",
          a.sourceLabel,
        ]
          .map(csvCell)
          .join(",")
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${brand.name}-${activeZone?.scopeName || "全部分区"}-FlyGEO关键词资产.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleBatchSyncVisible = () => {
    if (!brand || filteredAssets.length === 0) return;
    const ids = filteredAssets.map((a) => a.id);
    const res = syncKeywordAssetsToFlyGeo(brand.id, ids, {
      toPrompts: true,
      toPools: true,
      enablePrompts: true,
      addCategoryIfMissing: true,
    });
    showToast(
      `已同步 ${res.syncedPrompts} 条场景问法至监测题库，新增 ${res.syncedPoolWords} 个词至关键词雷达词池`
    );
  };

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
      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/keyword-radar", {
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
              按领域 / 产品品类 / 品牌所属区导入关键词文档与表格（兼容 5118、Excel、Word），或用开源多源与 5118 API 实时拓词，自动梳理分解为 FlyGEO 可探测资产。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openImporterForCurrentZone("mining")}
              className="fg-btn-secondary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-medium"
            >
              <Globe2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
              <span>开源 / 5118 实时拓词</span>
            </button>
            <button
              type="button"
              onClick={() => openImporterForCurrentZone("import")}
              className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>导入关键词文档 / 表格</span>
            </button>
          </div>
        </div>

        {addedToast && (
          <div className="flex items-center justify-between rounded-xl border border-[var(--up)]/25 bg-[var(--up-soft)] px-4 py-2.5 text-xs font-medium text-[var(--up)]">
            <span>{addedToast}</span>
            <button type="button" onClick={() => setAddedToast(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Scoped Domain / Product Category / Brand Keyword Asset Hub */}
        <section className="fg-card overflow-hidden p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <FolderKanban className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                  领域 / 产品品类 / 品牌所属区词库（{brandAssets.length} 条已分解资产）
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                点击任意所属区即可查看该领域/品类/品牌的关键词资产，或直接在该区导入 5118 表格、Excel、Word、Markdown 词库并自动拆解为 GEO 场景问法。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {filteredAssets.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleBatchSyncVisible}
                    className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
                    <span>同步当前 {filteredAssets.length} 条至题库与词池</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportAssetsCsv}
                    className="fg-btn-secondary inline-flex h-8 items-center gap-1 px-2.5 text-xs"
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                    <span>导出 CSV</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Zone Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedZoneKey("all")}
              className={`h-8 rounded-lg border px-3 text-xs font-medium transition-colors ${
                selectedZoneKey === "all"
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                  : "border-[var(--border-strong)] bg-[var(--panel-2)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              全部所属区 ({brandAssets.length})
            </button>
            {zones.map((z) => {
              const active = selectedZoneKey === z.key;
              return (
                <button
                  key={z.key}
                  type="button"
                  onClick={() => setSelectedZoneKey(z.key)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                      : "border-[var(--border-strong)] bg-[var(--bg)] text-[var(--ink-2)] hover:border-[var(--accent)]/50 hover:text-[var(--ink-1)]"
                  }`}
                >
                  <span
                    className={`rounded px-1 py-0.2 text-[10px] ${
                      active
                        ? "bg-white/20 text-white"
                        : "bg-[var(--panel-2)] text-[var(--ink-3)]"
                    }`}
                  >
                    {SCOPE_TYPE_META[z.scopeType].short}
                  </span>
                  <span>{z.scopeName}</span>
                  <span className="font-mono text-[11px] opacity-80">({z.count})</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setImporterTab("import");
                setImporterScope({ scopeType: "category", scopeName: "" });
                setImporterOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-[var(--accent)]/50 bg-[var(--accent-soft)]/50 px-2.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建品类区并导入</span>
            </button>
          </div>

          {/* Active Zone Quick Action Strip & Search */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/60 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-[var(--ink-1)]">
                当前视图：
                {activeZone
                  ? `${SCOPE_TYPE_META[activeZone.scopeType].label} · ${activeZone.scopeName}`
                  : "全部所属区"}
              </span>
              <button
                type="button"
                onClick={() => openImporterForCurrentZone("import")}
                className="font-medium text-[var(--accent)] hover:underline"
              >
                + 导入此区文档/表格
              </button>
              <span className="text-[var(--ink-3)]">·</span>
              <button
                type="button"
                onClick={() => openImporterForCurrentZone("mining")}
                className="font-medium text-[var(--accent)] hover:underline"
              >
                + 实时拓词（开源/5118）
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                value={assetSearch}
                onChange={(e) => setAssetSearch(e.target.value)}
                placeholder="筛选核心词、长尾词或问法..."
                className="h-7 w-48 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 text-xs outline-none focus:border-[var(--accent)]"
              />
              <select
                value={assetIntentFilter}
                onChange={(e) => setAssetIntentFilter(e.target.value as "all" | PromptIntent)}
                className="h-7 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 text-xs outline-none"
              >
                <option value="all">全部意图</option>
                <option value="品类推荐">品类推荐</option>
                <option value="场景痛点">场景痛点</option>
                <option value="对比评测">对比评测</option>
                <option value="口碑避坑">口碑避坑</option>
              </select>
            </div>
          </div>

          {/* Decomposed Assets Table */}
          {filteredAssets.length > 0 ? (
            <div className="max-h-[420px] overflow-auto rounded-lg border border-[var(--border)]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-[var(--border)] bg-[var(--panel-2)] text-[var(--ink-3)]">
                  <tr>
                    <th className="px-3 py-2 font-medium">所属区</th>
                    <th className="px-3 py-2 font-medium">核心词 / 长尾词</th>
                    <th className="px-3 py-2 font-medium">分解后的 FlyGEO 场景问法</th>
                    <th className="px-3 py-2 font-medium">意图 · 词层</th>
                    <th className="px-3 py-2 font-medium">热度 / 指数</th>
                    <th className="px-3 py-2 font-medium">状态</th>
                    <th className="px-3 py-2 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredAssets.map((a) => (
                    <tr key={a.id} className="hover:bg-[var(--panel-2)]/50">
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <span className="rounded bg-[var(--panel-2)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-2)]">
                          {SCOPE_TYPE_META[a.scopeType].short} · {a.scopeName}
                        </span>
                        <div className="mt-0.5 max-w-[130px] truncate text-[10.5px] text-[var(--ink-3)]">
                          {a.sourceLabel}
                        </div>
                      </td>
                      <td className="max-w-[200px] px-3 py-2.5 align-top">
                        <div className="font-medium text-[var(--ink-1)]">{a.coreKeyword}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--ink-3)]">
                          {a.longTailKeyword}
                        </div>
                      </td>
                      <td className="max-w-[340px] px-3 py-2.5 align-top leading-5 text-[var(--ink-1)]">
                        {a.suggestedPrompt}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] text-[var(--accent)]">
                          {a.intent}
                        </span>
                        <span className="ml-1 rounded bg-[var(--panel-2)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-2)]">
                          {a.tier}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top font-mono text-[11px] text-[var(--ink-2)] tabular-nums">
                        <div>热度 {a.heatScore}</div>
                        {a.searchVolume !== undefined && (
                          <div className="text-[10.5px] text-[var(--ink-3)]">
                            指数 {a.searchVolume}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        {a.syncedToPrompts ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--up)]">
                            <CheckCircle2 className="h-3 w-3" /> 已入题库
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              syncKeywordAssetsToFlyGeo(brand.id, [a.id], {
                                toPrompts: true,
                                toPools: true,
                                enablePrompts: true,
                              });
                              showToast(`已将「${a.coreKeyword}」同步至监测题库与词池`);
                            }}
                            className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                          >
                            同步入题库
                          </button>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right align-top">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              router.push(`/content?prompt=${encodeURIComponent(a.suggestedPrompt)}`)
                            }
                            className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                          >
                            写稿
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteKeywordAsset(a.id)}
                            aria-label="删除关键词资产"
                            className="text-[var(--ink-3)] hover:text-[var(--down)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--panel-2)]/30 px-5 py-7 text-center">
              <p className="text-xs font-medium text-[var(--ink-1)]">
                {activeZone
                  ? `「${activeZone.scopeName}」所属区暂未导入关键词资产`
                  : "尚未导入任何领域 / 品类 / 品牌关键词文档"}
              </p>
              <p className="mt-1 text-xs text-[var(--ink-3)]">
                支持直接上传 5118 导出的 .xlsx/.csv、行业 Word (.docx)/Markdown 文档，或点击「开源 / 5118 实时拓词」零成本拉取多平台下拉需求图谱并自动分解。
              </p>
              <div className="mt-3.5 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openImporterForCurrentZone("import")}
                  className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-medium"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>导入文档 / 表格并分解</span>
                </button>
                <button
                  type="button"
                  onClick={() => openImporterForCurrentZone("mining")}
                  className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-medium"
                >
                  <Globe2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>免费开源多平台实时拓词</span>
                </button>
              </div>
            </div>
          )}

          {brandBatches.length > 0 && (
            <details className="text-xs text-[var(--ink-2)]">
              <summary className="cursor-pointer font-medium text-[var(--ink-2)] hover:text-[var(--ink-1)]">
                最近导入与拓词批次记录（{brandBatches.length} 批）
              </summary>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {brandBatches.slice(0, 6).map((b) => (
                  <div
                    key={b.id}
                    className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)]/60 px-3 py-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[var(--ink-1)]">
                        {b.fileName}
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] text-[var(--accent)]">
                        {b.decomposedCount} 词
                      </span>
                    </div>
                    <div className="mt-0.5 text-[var(--ink-3)]">
                      {SCOPE_TYPE_META[b.scopeType].short} · {b.scopeName} ·{" "}
                      {b.processorMode === "ai" ? `AI (${b.modelUsed || ""})` : "规则分解"}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>

        <section className="fg-card overflow-hidden p-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-semibold">场景问法与监测词表（{brandPrompts.length} 题）</h2>
            <a href="/probes#question-bank" className="text-xs text-[var(--accent)]">
              前往探测题库管理 →
            </a>
          </div>
          {brandPrompts.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    {["核心词", "长尾词", "用户问法", "意图", "监测状态"].map((k) => (
                      <th key={k} className="px-2 py-2">
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {brandPrompts.map((p) => (
                    <tr className="border-t border-[var(--border)]" key={p.id}>
                      <td className="px-2 py-2">{p.coreKeyword || "待补"}</td>
                      <td className="px-2 py-2">{p.longTailKeyword || "待补"}</td>
                      <td className="px-2 py-2">{p.text}</td>
                      <td className="px-2 py-2">{p.intent}</td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {p.enabled ? "已启用" : "候选"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs">从上方导入词库或从题库导入首批问法后，可在这里查看词与题的对应关系。</p>
          )}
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
                <div
                  key={i}
                  className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[var(--panel-2)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                        {h.layer}
                      </span>
                      <span className="text-xs font-medium text-[var(--ink-1)]">{h.title}</span>
                      {h.domain && (
                        <span className="font-mono text-[11px] text-[var(--ink-3)]">
                          {h.domain}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-[var(--ink-2)]">{h.summary}</p>
                  </div>
                  {safeLink(h.url) && (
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
                              showToast(`已将「${row.word}」生成问句并加入监测题库`);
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

      {/* Scoped Keyword Document Importer / Live Miner Modal */}
      {importerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="关键词文档导入与多源拓词"
        >
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-lg)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink-1)]">
                  关键词文档导入、梳理分解与多源拓词
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  按领域 / 产品品类 / 品牌归属区导入表格或文档，自动清洗拆解为核心词、长尾词与 FlyGEO 监测问法。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImporterOpen(false)}
                aria-label="关闭窗口"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <KeywordZoneImporter
                brand={brand}
                initialScopeType={importerScope?.scopeType}
                initialScopeName={importerScope?.scopeName}
                initialTab={importerTab}
                onClose={() => setImporterOpen(false)}
                onCommitted={(summary) => {
                  setSelectedZoneKey(
                    `${summary.scopeType}::${questionKey(summary.scopeName)}`
                  );
                  showToast(
                    `已向「${SCOPE_TYPE_META[summary.scopeType].short} · ${summary.scopeName}」入库 ${summary.addedCount} 条分解词，同步 ${summary.syncedPrompts} 道监测问法与 ${summary.syncedPoolWords} 个雷达词`
                  );
                }}
              />
            </div>
          </div>
        </div>
      )}
    </GeoShell>
  );
}
