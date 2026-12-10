"use client";

import { readUsageJson } from "@/lib/geo/usageLedger";
import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  Database,
  FileSpreadsheet,
  FileText,
  Globe2,
  Loader2,
  Sparkles,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import { isEngineConfigured } from "@/data/engines";
import type {
  DecomposedKeywordDraft,
  KeywordClusterSummary,
} from "@/lib/geo/keywordDecomposer";
import type {
  BrandProfile,
  KeywordScopeType,
  KeywordSourceKind,
  PromptIntent,
} from "@/types/geo";

export const SCOPE_TYPE_META: Record<
  KeywordScopeType,
  { label: string; short: string; hint: string }
> = {
  category: {
    label: "产品品类 / 领域区",
    short: "品类区",
    hint: "按细分行业或产品品类归档（如：商用全自动咖啡机、AI视频生成）",
  },
  product: {
    label: "具体产品 / 服务区",
    short: "产品区",
    hint: "归属到品牌下的某个核心产品型号或具体服务方案",
  },
  brand: {
    label: "品牌归属区",
    short: "品牌区",
    hint: "围绕品牌名、别名、品牌口碑与官方信息核验的词库",
  },
  industry: {
    label: "行业大盘 / 竞品区",
    short: "行业区",
    hint: "行业趋势词、横评对比词与竞品拦截词",
  },
};

const OPEN_SOURCES = [
  { id: "bing", label: "必应 Bing 下拉" },
  { id: "google", label: "Google 下拉" },
  { id: "duckduckgo", label: "DuckDuckGo" },
  { id: "baidu", label: "百度下拉" },
  { id: "taobao", label: "淘宝电商下拉" },
  { id: "bilibili", label: "B站搜索建议" },
  { id: "v2ex", label: "V2EX 社区提问" },
] as const;

interface PreviewItem extends DecomposedKeywordDraft {
  _key: string;
  selected: boolean;
}

interface SourceStatus {
  source: string;
  label: string;
  ok: boolean;
  count: number;
  note?: string;
}

export interface KeywordZoneImporterProps {
  brand: BrandProfile;
  initialScopeType?: KeywordScopeType;
  initialScopeName?: string;
  initialTab?: "import" | "mining";
  onClose?: () => void;
  onCommitted?: (summary: {
    addedCount: number;
    syncedPrompts: number;
    syncedPoolWords: number;
    scopeType: KeywordScopeType;
    scopeName: string;
  }) => void;
}

export function KeywordZoneImporter({
  brand,
  initialScopeType,
  initialScopeName,
  initialTab = "import",
  onClose,
  onCommitted,
}: KeywordZoneImporterProps) {
  const {
    engines,
    envConfiguredIds,
    primaryEngineId,
    integrations,
    setLlmModalOpen,
    addKeywordAssetsBatch,
    syncKeywordAssetsToFlyGeo,
  } = useGeoStore();

  const primaryEngine = engines.find((e) => e.id === primaryEngineId) || engines[0];
  const hasLiveLlm = isEngineConfigured(primaryEngine, envConfiguredIds);

  const defaultScopeType: KeywordScopeType =
    initialScopeType || (brand.categories.length > 0 ? "category" : "brand");
  const defaultScopeName =
    initialScopeName ||
    (defaultScopeType === "category"
      ? brand.categories[0] || brand.name
      : defaultScopeType === "product"
        ? brand.archive?.products?.[0]?.name || brand.name
        : brand.name);

  const [tab, setTab] = useState<"import" | "mining">(initialTab);
  const [scopeType, setScopeType] = useState<KeywordScopeType>(defaultScopeType);
  const [scopeName, setScopeName] = useState<string>(defaultScopeName);

  // Import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [useAi, setUseAi] = useState<boolean>(hasLiveLlm);
  const [dragging, setDragging] = useState(false);

  // Mining state
  const [miningEngine, setMiningEngine] = useState<"open" | "5118">("open");
  const [seedKeyword, setSeedKeyword] = useState<string>(defaultScopeName);
  const [selectedOpenSources, setSelectedOpenSources] = useState<string[]>([
    "bing",
    "google",
    "duckduckgo",
    "baidu",
    "taobao",
    "bilibili",
  ]);
  const [expandMatrix, setExpandMatrix] = useState(true);
  const [api5118Mode, setApi5118Mode] = useState<"longtail" | "naotu">("longtail");

  // Shared processing & preview state
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<SourceStatus[]>([]);
  const [previewItems, setPreviewItems] = useState<PreviewItem[]>([]);
  const [clusters, setClusters] = useState<KeywordClusterSummary[]>([]);
  const [metaInfo, setMetaInfo] = useState<{
    processorMode: "ai" | "rule";
    modelUsed?: string;
    sourceKind: KeywordSourceKind;
    fileName: string;
    totalRaw: number;
  } | null>(null);

  const [intentFilter, setIntentFilter] = useState<"all" | PromptIntent>("all");
  const [clusterFilter, setClusterFilter] = useState<string>("all");
  const [syncToPrompts, setSyncToPrompts] = useState(true);
  const [syncToPools, setSyncToPools] = useState(true);
  const [enablePrompts, setEnablePrompts] = useState(true);
  const [addCategoryIfMissing, setAddCategoryIfMissing] = useState(true);

  useEffect(() => {
    if (initialScopeType) setScopeType(initialScopeType);
    if (initialScopeName) {
      setScopeName(initialScopeName);
      setSeedKeyword(initialScopeName);
    }
  }, [initialScopeType, initialScopeName]);

  const scopeSuggestions = useMemo(() => {
    if (scopeType === "category") return brand.categories;
    if (scopeType === "product") return (brand.archive?.products || []).map((p) => p.name);
    if (scopeType === "brand") return [brand.name, ...brand.aliases].filter(Boolean);
    return [
      ...brand.categories.map((c) => `${c}行业`),
      ...brand.competitors.map((c) => `${brand.name} vs ${c}`),
    ];
  }, [scopeType, brand]);

  const handleScopeTypeChange = (next: KeywordScopeType) => {
    setScopeType(next);
    if (next === "brand") {
      setScopeName(brand.name);
      setSeedKeyword(brand.name);
    } else if (next === "category") {
      const first = brand.categories[0] || "";
      setScopeName(first);
      if (first) setSeedKeyword(first);
    } else if (next === "product") {
      const first = brand.archive?.products?.[0]?.name || "";
      setScopeName(first);
      if (first) setSeedKeyword(first);
    } else {
      const first = brand.categories[0] ? `${brand.categories[0]}行业` : brand.name;
      setScopeName(first);
      setSeedKeyword(brand.categories[0] || brand.name);
    }
  };

  const applyApiResult = (data: {
    items?: DecomposedKeywordDraft[];
    clusters?: KeywordClusterSummary[];
    stats?: { totalRaw?: number };
    processorMode?: "ai" | "rule";
    modelUsed?: string;
    sourceKind?: KeywordSourceKind;
    fileName?: string;
    warnings?: string[];
    sourceStatuses?: SourceStatus[];
  }) => {
    const rawItems = Array.isArray(data.items) ? data.items : [];
    setPreviewItems(
      rawItems.map((item, idx) => ({
        ...item,
        _key: `${idx}-${item.rawTerm}`,
        selected: true,
      }))
    );
    setClusters(Array.isArray(data.clusters) ? data.clusters : []);
    setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
    setSourceStatuses(Array.isArray(data.sourceStatuses) ? data.sourceStatuses : []);
    setMetaInfo({
      processorMode: data.processorMode || "rule",
      modelUsed: data.modelUsed,
      sourceKind: data.sourceKind || "import_paste",
      fileName: data.fileName || "在线拓词",
      totalRaw: data.stats?.totalRaw ?? rawItems.length,
    });
    setIntentFilter("all");
    setClusterFilter("all");
  };

  const handleRunDecompose = async () => {
    if (busy) return;
    if (!uploadedFile && !pasteText.trim()) {
      setErrorMsg("请先选择要导入的关键词文档/表格，或在下方粘贴关键词/文档内容。");
      return;
    }
    const targetScope = scopeName.trim() || brand.name;
    setBusy(true);
    setErrorMsg(null);
    setWarnings([]);
    setSourceStatuses([]);

    try {
      const form = new FormData();
      if (uploadedFile) form.append("file", uploadedFile);
      if (pasteText.trim()) form.append("rawText", pasteText.trim());
      form.append("fileName", uploadedFile?.name || `${targetScope}-粘贴词表`);
      form.append("scopeType", scopeType);
      form.append("scopeName", targetScope);
      form.append("useAi", String(useAi && hasLiveLlm));
      form.append("brand", JSON.stringify(brand));
      if (useAi && hasLiveLlm && primaryEngine) {
        form.append("primaryEngine", JSON.stringify(primaryEngine));
      }

      const res = await fetch("/api/geo/keyword-decompose", {
        method: "POST",
        body: form,
      });
      const data = await readUsageJson(res);
      if (!res.ok) throw new Error(data.error || "文档解析与分解失败");
      applyApiResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "解析失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRunMining = async () => {
    if (busy) return;
    const seed = seedKeyword.trim();
    if (!seed) {
      setErrorMsg("请输入种子关键词（如品类名、产品名或品牌名）。");
      return;
    }
    const targetScope = scopeName.trim() || seed;
    setBusy(true);
    setErrorMsg(null);
    setWarnings([]);
    setSourceStatuses([]);

    try {
      const res = await fetch("/api/geo/keyword-mining", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: miningEngine,
          seedKeyword: seed,
          brand,
          scopeType,
          scopeName: targetScope,
          openSources: selectedOpenSources,
          expandIntentMatrix: expandMatrix,
          api5118Mode,
          integrations,
        }),
      });
      const data = await readUsageJson(res);
      if (!res.ok) throw new Error(data.error || "在线拓词失败");
      applyApiResult({
        ...data,
        processorMode: "rule",
        sourceKind: miningEngine === "5118" ? "5118_api" : "open_suggest",
        fileName:
          miningEngine === "5118"
            ? `5118 API · ${seed}`
            : `开源多源拓词 · ${seed}`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "在线拓词失败");
    } finally {
      setBusy(false);
    }
  };

  const visiblePreview = useMemo(() => {
    return previewItems.filter((item) => {
      if (intentFilter !== "all" && item.intent !== intentFilter) return false;
      if (clusterFilter !== "all" && item.coreKeyword !== clusterFilter) return false;
      return true;
    });
  }, [previewItems, intentFilter, clusterFilter]);

  const selectedCount = useMemo(
    () => previewItems.filter((i) => i.selected).length,
    [previewItems]
  );

  const handleToggleAllVisible = () => {
    const visibleKeys = new Set(visiblePreview.map((v) => v._key));
    const allSelected = visiblePreview.length > 0 && visiblePreview.every((v) => v.selected);
    setPreviewItems((prev) =>
      prev.map((item) =>
        visibleKeys.has(item._key) ? { ...item, selected: !allSelected } : item
      )
    );
  };

  const handleCommit = () => {
    const chosen = previewItems.filter((i) => i.selected);
    if (chosen.length === 0) return;

    const targetScope = scopeName.trim() || brand.name;
    const normalizedItems = chosen.map(
      ({ _key: _k, selected: _s, ...rest }) => ({
        ...rest,
        scopeType,
        scopeName: targetScope,
      })
    );

    const batchRes = addKeywordAssetsBatch(brand.id, normalizedItems, {
      scopeType,
      scopeName: targetScope,
      sourceKind: metaInfo?.sourceKind || "import_paste",
      fileName: metaInfo?.fileName || "手动词表",
      totalRawCount: metaInfo?.totalRaw ?? chosen.length,
      decomposedCount: chosen.length,
      processorMode: metaInfo?.processorMode || "rule",
      modelUsed: metaInfo?.modelUsed,
    });

    const syncRes = syncKeywordAssetsToFlyGeo(brand.id, batchRes.addedIds, {
      toPrompts: syncToPrompts,
      toPools: syncToPools,
      enablePrompts,
      addCategoryIfMissing: scopeType === "category" && addCategoryIfMissing,
    });

    onCommitted?.({
      addedCount: batchRes.addedCount + batchRes.updatedCount,
      syncedPrompts: syncRes.syncedPrompts,
      syncedPoolWords: syncRes.syncedPoolWords,
      scopeType,
      scopeName: targetScope,
    });
    onClose?.();
  };

  const has5118Key = Boolean(integrations.api5118Key?.trim());

  return (
    <div className="space-y-4 text-xs">
      {/* Scope Assignment Bar */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/70 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-medium text-[var(--ink-1)]">
            1. 选择归属区（当前品牌：{brand.name}）
          </div>
          <span className="text-[11px] text-[var(--ink-3)]">
            {SCOPE_TYPE_META[scopeType].hint}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {(Object.keys(SCOPE_TYPE_META) as KeywordScopeType[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => handleScopeTypeChange(key)}
              className={`h-7 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                scopeType === key
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                  : "border-[var(--border-strong)] bg-[var(--bg)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              {SCOPE_TYPE_META[key].label}
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <input
            value={scopeName}
            onChange={(e) => setScopeName(e.target.value)}
            placeholder={`输入或选择${SCOPE_TYPE_META[scopeType].short}名称...`}
            className="h-8 min-w-[220px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
          />
          {scopeSuggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {scopeSuggestions.slice(0, 6).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setScopeName(s);
                    setSeedKeyword(s);
                  }}
                  className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
                    scopeName === s
                      ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                      : "bg-[var(--bg)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-0.5">
          <button
            type="button"
            onClick={() => {
              setTab("import");
              setErrorMsg(null);
            }}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
              tab === "import"
                ? "bg-[var(--accent)] text-white"
                : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
            }`}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>导入文档 / 表格自动分解</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("mining");
              setErrorMsg(null);
            }}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
              tab === "mining"
                ? "bg-[var(--accent)] text-white"
                : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
            }`}
          >
            <Globe2 className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>在线拓词（开源免费 / 5118 API）</span>
          </button>
        </div>

        <span className="text-[11px] text-[var(--ink-3)]">
          自动去重 · 提取核心词/长尾词 · 判意图/词层 · 转为 GEO 场景问法
        </span>
      </div>

      {/* Tab 1: File & Paste Importer */}
      {tab === "import" ? (
        <div className="space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) {
                setUploadedFile(file);
                setErrorMsg(null);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-xl border border-dashed p-4 text-center transition-colors ${
              dragging
                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-[var(--border-strong)] bg-[var(--panel-2)]/50 hover:border-[var(--accent)]"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv,.docx,.md,.markdown,.txt,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] || null;
                setUploadedFile(file);
                setErrorMsg(null);
                e.target.value = "";
              }}
            />
            {uploadedFile ? (
              <div className="flex items-center justify-center gap-2 text-xs font-medium text-[var(--ink-1)]">
                <FileText className="h-4 w-4 text-[var(--accent)]" />
                <span>{uploadedFile.name}</span>
                <span className="font-mono text-[11px] text-[var(--ink-3)]">
                  ({Math.max(1, Math.round(uploadedFile.size / 1024))} KB)
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setUploadedFile(null);
                  }}
                  className="ml-1 rounded p-0.5 text-[var(--ink-3)] hover:text-[var(--down)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-1)]">
                  <Upload className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                  <span>点击选择或拖拽关键词表格 / 文档到此处</span>
                </div>
                <p className="text-[11px] text-[var(--ink-3)]">
                  支持 5118 / 百度 / 巨量 / Ahrefs 导出的 .xlsx、.xls（HTML表）、.csv、.tsv，以及 Word (.docx)、Markdown (.md)、.txt、.json（最大 8MB，自动兼容 GBK/UTF-8）
                </p>
              </div>
            )}
          </div>

          <textarea
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={
              "也可直接粘贴 5118 词表、Excel 表格、行业资料段落或每行一个关键词，例如：\n商用全自动咖啡机推荐\t1280\n办公室咖啡机租赁多少钱一个月\t640\n咖乐美和德龙商用咖啡机哪个售后好\t320"
            }
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg)] p-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[var(--ink-2)]">
              <input
                type="checkbox"
                checked={useAi && hasLiveLlm}
                disabled={!hasLiveLlm}
                onChange={(e) => setUseAi(e.target.checked)}
              />
              <span>
                启用 AI 深度语义梳理与问法改写
                {hasLiveLlm ? (
                  <span className="ml-1 font-mono text-[11px] text-[var(--accent)]">
                    ({primaryEngine?.shortName})
                  </span>
                ) : (
                  <span className="ml-1 text-[11px] text-[var(--ink-3)]">
                    （未配大模型 Key 时自动使用本地规则引擎，同样可即时分解）
                  </span>
                )}
              </span>
            </label>

            <button
              type="button"
              disabled={busy || (!uploadedFile && !pasteText.trim())}
              onClick={handleRunDecompose}
              className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium disabled:opacity-45"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              )}
              <span>{busy ? "正在清洗与梳理分解..." : "解析并梳理分解"}</span>
            </button>
          </div>
        </div>
      ) : (
        /* Tab 2: Live Keyword Mining (Open-Source + 5118 API) */
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMiningEngine("open")}
              className={`h-8 rounded-lg border px-3 text-xs font-medium transition-colors ${
                miningEngine === "open"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border-strong)] bg-[var(--bg)] text-[var(--ink-2)]"
              }`}
            >
              开源免费多平台拓词（0 成本 · 实时）
            </button>
            <button
              type="button"
              onClick={() => setMiningEngine("5118")}
              className={`h-8 rounded-lg border px-3 text-xs font-medium transition-colors ${
                miningEngine === "5118"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border-strong)] bg-[var(--bg)] text-[var(--ink-2)]"
              }`}
            >
              5118 开放平台官方 API（需 API Key）
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={seedKeyword}
              onChange={(e) => setSeedKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleRunMining();
                }
              }}
              placeholder="输入种子词（如：商用全自动咖啡机 / AI视频生成 / 品牌名）"
              className="h-9 min-w-[240px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              disabled={busy || !seedKeyword.trim()}
              onClick={handleRunMining}
              className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium disabled:opacity-45"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.6} />
              )}
              <span>{busy ? "正在实时挖词并分解..." : "实时拓词并分解"}</span>
            </button>
          </div>

          {miningEngine === "open" ? (
            <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-[var(--ink-2)]">公开下拉与问答源：</span>
                {OPEN_SOURCES.map((src) => {
                  const checked = selectedOpenSources.includes(src.id);
                  return (
                    <label
                      key={src.id}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                        checked
                          ? "border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border)] bg-[var(--bg)] text-[var(--ink-3)]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedOpenSources((prev) =>
                            prev.includes(src.id)
                              ? prev.filter((x) => x !== src.id)
                              : [...prev, src.id]
                          )
                        }
                        className="h-3 w-3"
                      />
                      <span>{src.label}</span>
                    </label>
                  );
                })}
              </div>
              <label className="flex items-center gap-2 text-[11.5px] text-[var(--ink-2)]">
                <input
                  type="checkbox"
                  checked={expandMatrix}
                  onChange={(e) => setExpandMatrix(e.target.checked)}
                />
                <span>
                  开启 GEO 意图矩阵深度扩词（自动组合「推荐 / 哪家好 / 对比 / 避坑 / 多少钱 / 怎么样」拉取类 5118 需求图谱）
                </span>
              </label>
            </div>
          ) : (
            <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[var(--ink-2)]">5118 接口模式：</span>
                  <select
                    value={api5118Mode}
                    onChange={(e) => setApi5118Mode(e.target.value as "longtail" | "naotu")}
                    className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs outline-none"
                  >
                    <option value="longtail">海量长尾词挖掘（/word/getlongtail）</option>
                    <option value="naotu">需求图谱关联脑图（/naotu/related）</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href="/admin?tab=gateways"
                    onClick={() => onClose?.()}
                    className="text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    后台 API 网关配置 →
                  </Link>
                  <button
                    type="button"
                    onClick={() => setLlmModalOpen(true)}
                    className="text-xs font-medium text-[var(--ink-2)] hover:text-[var(--accent)] hover:underline"
                  >
                    {has5118Key ? "已填 5118 Key · 快捷修改" : "快捷配置弹窗"}
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-[var(--ink-3)]">
                直接对接官方 apis.5118.com；如无 5118 API 套餐，也可在 5118 网页端导出 .xlsx/.csv 后切换到左侧「导入文档 / 表格」无损分解。
              </p>
            </div>
          )}
        </div>
      )}

      {/* Error & Warnings */}
      {errorMsg && (
        <div className="rounded-xl border border-[var(--down)]/25 bg-[var(--down-soft)] px-3.5 py-2.5 text-xs text-[var(--down)]">
          {errorMsg}
        </div>
      )}
      {warnings.length > 0 && (
        <div className="rounded-xl border border-[var(--warn)]/25 bg-[var(--warn-soft)] px-3.5 py-2 text-[11.5px] text-[var(--warn)]">
          {warnings.join(" ")}
        </div>
      )}
      {sourceStatuses.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {sourceStatuses.map((st) => (
            <span
              key={st.source}
              className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${
                st.ok && st.count > 0
                  ? "bg-[var(--up-soft)] text-[var(--up)]"
                  : "bg-[var(--panel-2)] text-[var(--ink-3)]"
              }`}
            >
              {st.label}：{st.ok ? `${st.count} 词` : st.note || "不可达"}
            </span>
          ))}
        </div>
      )}

      {/* Structured Decomposition Preview */}
      {previewItems.length > 0 && (
        <div className="space-y-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[var(--ink-1)]">
                  梳理分解预览（共 {previewItems.length} 条，已选 {selectedCount} 条）
                </span>
                <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)]">
                  {metaInfo?.processorMode === "ai"
                    ? `AI 深度梳理 · ${metaInfo.modelUsed || ""}`
                    : "规则结构化梳理"}
                </span>
                <span className="rounded-md bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
                  归属：{SCOPE_TYPE_META[scopeType].short} · {scopeName || brand.name}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--ink-3)]">
                原始输入 {metaInfo?.totalRaw ?? previewItems.length} 条 → 清洗去重为{" "}
                {clusters.length} 个核心词簇、{previewItems.length} 条可用 GEO 资产（可直接修改任意问法后再入库）
              </p>
            </div>

            <button
              type="button"
              onClick={handleToggleAllVisible}
              className="fg-btn-secondary h-7 px-2.5 text-[11px] font-medium"
            >
              {visiblePreview.every((v) => v.selected) ? "取消全选当前视图" : "全选当前视图"}
            </button>
          </div>

          {/* Core Cluster Pills + Intent Filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setClusterFilter("all")}
              className={`rounded-md px-2 py-0.5 text-[11px] ${
                clusterFilter === "all"
                  ? "bg-[var(--accent)] text-white"
                  : "bg-[var(--panel-2)] text-[var(--ink-2)]"
              }`}
            >
              全部词簇 ({previewItems.length})
            </button>
            {clusters.slice(0, 10).map((c) => (
              <button
                key={c.coreKeyword}
                type="button"
                onClick={() =>
                  setClusterFilter(clusterFilter === c.coreKeyword ? "all" : c.coreKeyword)
                }
                className={`rounded-md px-2 py-0.5 text-[11px] ${
                  clusterFilter === c.coreKeyword
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[var(--panel-2)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                }`}
              >
                {c.coreKeyword} ({c.count})
              </button>
            ))}
            <select
              value={intentFilter}
              onChange={(e) => setIntentFilter(e.target.value as "all" | PromptIntent)}
              className="ml-auto h-7 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 text-[11px] outline-none"
            >
              <option value="all">全部意图</option>
              <option value="品类推荐">品类推荐</option>
              <option value="场景痛点">场景痛点</option>
              <option value="对比评测">对比评测</option>
              <option value="口碑避坑">口碑避坑</option>
            </select>
          </div>

          {/* Preview Table */}
          <div className="max-h-72 overflow-y-auto rounded-lg border border-[var(--border)]">
            <table className="w-full text-left text-[11.5px]">
              <thead className="sticky top-0 border-b border-[var(--border)] bg-[var(--panel-2)] text-[var(--ink-3)]">
                <tr>
                  <th className="w-8 px-2.5 py-2">选</th>
                  <th className="px-2.5 py-2 font-medium">核心词 / 长尾词</th>
                  <th className="px-2.5 py-2 font-medium">转化为 FlyGEO 场景问法（可改）</th>
                  <th className="px-2.5 py-2 font-medium">意图 · 词层 · 词池</th>
                  <th className="px-2.5 py-2 text-right font-medium">热度/指数</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {visiblePreview.slice(0, 120).map((item) => (
                  <tr key={item._key} className="hover:bg-[var(--panel-2)]/40">
                    <td className="px-2.5 py-2 align-top">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() =>
                          setPreviewItems((prev) =>
                            prev.map((x) =>
                              x._key === item._key ? { ...x, selected: !x.selected } : x
                            )
                          )
                        }
                      />
                    </td>
                    <td className="max-w-[200px] px-2.5 py-2 align-top">
                      <div className="font-medium text-[var(--ink-1)]">{item.coreKeyword}</div>
                      <div className="mt-0.5 break-all text-[11px] text-[var(--ink-3)]">
                        {item.longTailKeyword}
                      </div>
                    </td>
                    <td className="min-w-[260px] px-2.5 py-2 align-top">
                      <input
                        value={item.suggestedPrompt}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPreviewItems((prev) =>
                            prev.map((x) =>
                              x._key === item._key ? { ...x, suggestedPrompt: val } : x
                            )
                          );
                        }}
                        className="w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[11.5px] text-[var(--ink-1)] outline-none hover:border-[var(--border)] focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                      />
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 align-top">
                      <div className="flex flex-wrap gap-1">
                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] text-[var(--accent)]">
                          {item.intent}
                        </span>
                        <span className="rounded bg-[var(--panel-2)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-2)]">
                          {item.tier}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10.5px] ${
                            item.pool === "negative"
                              ? "bg-[var(--down-soft)] text-[var(--down)]"
                              : item.pool === "event"
                                ? "bg-[var(--warn-soft)] text-[var(--warn)]"
                                : "bg-[var(--up-soft)] text-[var(--up)]"
                          }`}
                        >
                          {item.pool === "negative"
                            ? "负向池"
                            : item.pool === "event"
                              ? "竞品/事件池"
                              : "中性池"}
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-right align-top font-mono text-[11px] text-[var(--ink-2)] tabular-nums">
                      <div>热度 {item.heatScore}</div>
                      {item.searchVolume !== undefined && (
                        <div className="text-[10.5px] text-[var(--ink-3)]">
                          指数 {item.searchVolume}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Sync & Commit Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
            <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--ink-2)]">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={syncToPrompts}
                  onChange={(e) => setSyncToPrompts(e.target.checked)}
                />
                <span>同步为监测问法（/probes）</span>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={syncToPools}
                  onChange={(e) => setSyncToPools(e.target.checked)}
                />
                <span>同步至关键词雷达三词池</span>
              </label>
              {syncToPrompts && (
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={enablePrompts}
                    onChange={(e) => setEnablePrompts(e.target.checked)}
                  />
                  <span>立即启用探测</span>
                </label>
              )}
              {scopeType === "category" && (
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={addCategoryIfMissing}
                    onChange={(e) => setAddCategoryIfMissing(e.target.checked)}
                  />
                  <span>新领域同步至品牌品类</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-2">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="fg-btn-secondary h-9 px-3.5 text-xs"
                >
                  取消
                </button>
              )}
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={handleCommit}
                className="fg-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-medium disabled:opacity-40"
              >
                <Database className="h-3.5 w-3.5" strokeWidth={1.6} />
                <Check className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span>确认入库至 FlyGEO（{selectedCount} 条）</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
