"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Loader2,
  Plus,
  Radar,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import {
  diagnoseCrossModel,
  HUMAN_VERDICT_META,
  parseKeywordImport,
} from "@/lib/geo/diagnostics";
import { useGeoStore } from "@/store/useGeoStore";
import type { HumanVerdict, ProbeResult, PromptIntent, PromptTier } from "@/types/geo";

function decodeFileBytes(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

export default function ProbesPage() {
  const router = useRouter();
  const {
    brands,
    activeBrandId,
    prompts,
    probes,
    engines,
    primaryEngineId,
    addPrompt,
    addPromptsBatch,
    togglePrompt,
    deletePrompt,
    updateEngine,
    addProbeResults,
    reviewProbeAnswer,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandPrompts = prompts.filter((p) => p.brandId === brand?.id);
  const brandProbes = probes.filter((p) => p.brandId === brand?.id);
  const primaryEngine = engines.find((e) => e.id === primaryEngineId) || engines[0];

  const [newText, setNewText] = useState("");
  const [newIntent, setNewIntent] = useState<PromptIntent>("品类推荐");
  const [newTier, setNewTier] = useState<PromptTier>("中部");
  const [tierFilter, setTierFilter] = useState<"all" | PromptTier>("all");
  const [samplesPerPrompt, setSamplesPerPrompt] = useState<1 | 3 | 5>(1);
  const [running, setRunning] = useState(false);
  const [draftingPrompts, setDraftingPrompts] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [selectedProbeId, setSelectedProbeId] = useState<string | null>(null);
  const [engineFilter, setEngineFilter] = useState("all");

  // Batch Keyword / 5118 / CSV Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  // Human 5-state verification inside drawer
  const [reviewVerdict, setReviewVerdict] = useState<HumanVerdict>("correct_recommend");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewSaved, setReviewSaved] = useState(false);

  const selectedProbe: ProbeResult | null = useMemo(
    () => brandProbes.find((p) => p.id === selectedProbeId) || null,
    [brandProbes, selectedProbeId]
  );

  useEffect(() => {
    setSelectedProbeId(null);
    setProbeError(null);
  }, [brand?.id]);

  useEffect(() => {
    if (!selectedProbe) return;
    setReviewVerdict(
      selectedProbe.humanReview?.verdict ||
        (selectedProbe.mentioned ? "correct_recommend" : "absent")
    );
    setReviewNote(selectedProbe.humanReview?.note || "");
    setReviewSaved(false);
  }, [selectedProbe?.id]);

  const enabledEngines = engines.filter((e) => e.enabledForProbe);
  const enabledPrompts = brandPrompts.filter((p) => p.enabled);

  const visiblePrompts =
    tierFilter === "all"
      ? brandPrompts
      : brandPrompts.filter((p) => (p.tier || "中部") === tierFilter);

  // 6-tier Cross-Model Diagnosis per prompt (latest round / all samples)
  const promptDiagnoses = useMemo(() => {
    const byPrompt = new Map<string, ProbeResult[]>();
    for (const prb of brandProbes) {
      byPrompt.set(prb.promptText, [...(byPrompt.get(prb.promptText) || []), prb]);
    }
    return [...byPrompt.entries()]
      .map(([promptText, list]) => ({
        promptText,
        diagnosis: diagnoseCrossModel(list),
      }))
      .filter((x) => x.diagnosis !== null);
  }, [brandProbes]);

  const importPreview = useMemo(
    () => parseKeywordImport(importText, brand?.name || ""),
    [importText, brand?.name]
  );

  const handleRunProbe = async (mode: "full" | "fast") => {
    const targetEngines = mode === "fast" ? [primaryEngine] : enabledEngines;
    const targetPrompts = mode === "fast" ? enabledPrompts.slice(0, 5) : enabledPrompts;
    const sampleCount = mode === "fast" ? 1 : samplesPerPrompt;
    if (!brand || targetPrompts.length === 0 || targetEngines.length === 0 || running) return;
    setRunning(true);
    setProbeError(null);
    try {
      const res = await fetch("/api/geo/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          prompts: targetPrompts,
          engines: targetEngines,
          samplesPerPrompt: sampleCount,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "探测请求失败");
      if (Array.isArray(data.results) && data.results.length > 0) {
        addProbeResults(data.results);
      }
      const notes: string[] = [];
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        const preview = data.errors
          .slice(0, 2)
          .map((e: { engineName: string; message: string }) => `${e.engineName}（${e.message}）`)
          .join("；");
        notes.push(`${data.errors.length} 次引擎调用失败（未计入提及率统计）：${preview}`);
      }
      if (data.truncated?.promptsSkipped > 0 || data.truncated?.enginesSkipped > 0) {
        notes.push(
          `单次批处理总请求上限 40 次，本次已跳过 ${data.truncated.promptsSkipped} 条问句与 ${data.truncated.enginesSkipped} 个引擎。`
        );
      }
      if (notes.length > 0) setProbeError(notes.join(" "));
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : "多引擎探测执行失败");
    } finally {
      setRunning(false);
    }
  };

  const handleAiDraftMore = async () => {
    if (!brand || draftingPrompts) return;
    setDraftingPrompts(true);
    setProbeError(null);
    try {
      const res = await fetch("/api/geo/brand-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: `${brand.name}，主营${brand.categories.join("、")}，地域${brand.region}。${brand.summary}`,
          hasWebsite: Boolean(brand.website),
          websiteUrl: brand.website,
          primaryEngine,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI 起草失败");
      if (Array.isArray(data.suggestedPrompts)) {
        const existingSet = new Set(brandPrompts.map((p) => p.text.trim()));
        const fresh = data.suggestedPrompts.filter(
          (p: { text: string }) => p.text && !existingSet.has(p.text.trim())
        );
        if (fresh.length > 0) {
          addPromptsBatch(brand.id, fresh);
        }
      }
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : "AI 再起草问题失败");
    } finally {
      setDraftingPrompts(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    setImportText(decodeFileBytes(buf));
    e.target.value = "";
  };

  const handleConfirmImport = () => {
    if (!brand || importPreview.length === 0) return;
    const existingSet = new Set(brandPrompts.map((p) => p.text.trim().toLowerCase()));
    const fresh = importPreview.filter((item) => !existingSet.has(item.text.toLowerCase()));
    if (fresh.length > 0) {
      addPromptsBatch(brand.id, fresh);
    }
    setImportText("");
    setImportOpen(false);
  };

  const filteredProbes =
    engineFilter === "all"
      ? brandProbes
      : brandProbes.filter((p) => p.engineId === engineFilter);

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-medium leading-[1.2] tracking-[-0.015em] text-[#0f172a]">
              多引擎 AI 探测与跨模型诊断
            </h1>
            <p className="mt-1 text-sm text-[#6b7487]">
              支持联网 / 不联网双侧跨模型对照、多次抽样消除随机波动、词表批量导入与 AI 原话 5 态人工核验
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={samplesPerPrompt}
              onChange={(e) => setSamplesPerPrompt(Number(e.target.value) as 1 | 3 | 5)}
              title="每题每引擎重复抽样次数"
              className="h-9 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#111827] outline-none"
            >
              <option value={1}>每题抽样 1 次</option>
              <option value={3}>每题抽样 3 次（去波动）</option>
              <option value={5}>每题抽样 5 次（严谨评测）</option>
            </select>
            <button
              onClick={() => handleRunProbe("fast")}
              disabled={running || enabledPrompts.length === 0}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#111827] transition-colors duration-150 hover:bg-[#f8fafc] disabled:opacity-40"
            >
              <Zap className="h-3.5 w-3.5 text-[#1d4ed8]" strokeWidth={1.5} />
              <span>极速检测（{primaryEngine.shortName} × {Math.min(5, enabledPrompts.length)} 题）</span>
            </button>
            <button
              onClick={() => handleRunProbe("full")}
              disabled={running || enabledPrompts.length === 0 || enabledEngines.length === 0}
              className="flex h-9 items-center gap-2 rounded-lg bg-[#0f172a] px-4 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1e293b] disabled:opacity-40"
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <Radar className="h-4 w-4" strokeWidth={1.5} />
              )}
              <span>
                {running
                  ? "并发探测中"
                  : `全量探测（${enabledPrompts.length} × ${enabledEngines.length}${samplesPerPrompt > 1 ? ` × ${samplesPerPrompt}次` : ""}）`}
              </span>
            </button>
          </div>
        </div>

        {probeError && (
          <div className="rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-2.5 text-xs text-[#dc2626]">
            {probeError}
          </div>
        )}

        {/* Engine Selection Strip */}
        <section className="rounded-xl border border-black/[0.08] bg-white p-4">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="font-medium text-[#4b5565]">参与本次探测的文字大模型（含联网 / 不联网侧）</span>
            <span className="text-[11px] text-[#6b7487]">
              带「网」标志为联网检索侧，建议双侧混配进行 6 档诊断
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {engines.map((e) => {
              const isWeb = (e.retrievalMode || (e.supportsCitations ? "web" : "none")) === "web";
              return (
                <button
                  key={e.id}
                  onClick={() => updateEngine(e.id, { enabledForProbe: !e.enabledForProbe })}
                  className={`flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors duration-150 ${
                    e.enabledForProbe
                      ? "border-[#1d4ed8] bg-[#eef2ff] font-medium text-[#1d4ed8]"
                      : "border-black/[0.08] bg-[#f8fafc] text-[#6b7487] hover:text-[#111827]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      (e.id === "ollama" ? e.enabledForProbe : Boolean(e.apiKey.trim()))
                        ? "bg-[#16a34a]"
                        : "bg-[#94a3b8]"
                    }`}
                  />
                  <span>{e.shortName}</span>
                  {isWeb && (
                    <span className="rounded bg-white/80 px-1 font-mono text-[9px] text-[#1d4ed8]">
                      网
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* 6-Tier Cross-Model Diagnosis Matrix */}
        {promptDiagnoses.length > 0 && (
          <section className="rounded-xl border border-black/[0.08] bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-[#0f172a]">
                跨模型 6 档归因诊断（区分联网侧 vs 不联网侧）
              </h2>
              <span className="text-[11px] text-[#6b7487]">
                仅描述本轮观测结果，建议点开下方原话完成人工核验
              </span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              {promptDiagnoses.slice(0, 6).map(({ promptText, diagnosis }) => {
                if (!diagnosis) return null;
                const badgeTone =
                  diagnosis.priority === "高"
                    ? "bg-[#fef2f2] text-[#dc2626]"
                    : diagnosis.priority === "中"
                      ? "bg-[#fffbeb] text-[#b45309]"
                      : "bg-[#f0fdf4] text-[#15803d]";
                return (
                  <div
                    key={promptText}
                    className="rounded-xl border border-black/[0.06] bg-[#fafbfc] p-3.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium text-[#0f172a]">{promptText}</div>
                      <span className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-medium ${badgeTone}`}>
                        {diagnosis.label}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#4b5565]">
                      {diagnosis.detail}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-[#6b7487]">
                      <span className="font-mono tabular-nums">
                        {diagnosis.modelCount} 引擎 · {diagnosis.samples} 样本 · 提及率 {diagnosis.mentionRate}%
                      </span>
                      <button
                        onClick={() =>
                          router.push(`/content?prompt=${encodeURIComponent(promptText)}`)
                        }
                        className="font-medium text-[#1d4ed8] hover:underline"
                      >
                        针对性写稿 →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Prompt Manager */}
          <section className="rounded-xl border border-black/[0.08] bg-white p-5 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-[#0f172a]">
                监测问句库（{brandPrompts.length}）
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setImportOpen(true)}
                  className="flex h-7 items-center gap-1 rounded-md border border-black/[0.1] bg-white px-2.5 text-[11px] font-medium text-[#111827] hover:bg-[#f8fafc]"
                >
                  <Upload className="h-3 w-3 text-[#6b7487]" strokeWidth={1.5} />
                  <span>导入词表</span>
                </button>
                <button
                  onClick={handleAiDraftMore}
                  disabled={draftingPrompts}
                  className="flex h-7 items-center gap-1 rounded-md border border-black/[0.1] bg-[#f8fafc] px-2.5 text-[11px] font-medium text-[#1d4ed8] hover:bg-[#eef2ff] disabled:opacity-40"
                >
                  {draftingPrompts ? (
                    <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />
                  ) : (
                    <Sparkles className="h-3 w-3" strokeWidth={1.5} />
                  )}
                  <span>AI 再起草</span>
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {(["all", "头部", "中部", "长尾", "品牌词"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTierFilter(t)}
                  className={`h-7 rounded-md px-2.5 text-[11px] font-medium transition-colors duration-150 ${
                    tierFilter === t
                      ? "bg-[#0f172a] text-white"
                      : "bg-[#f1f5f9] text-[#4b5565] hover:text-[#111827]"
                  }`}
                >
                  {t === "all" ? "全部" : t}
                </button>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <select
                value={newTier}
                onChange={(e) => setNewTier(e.target.value as PromptTier)}
                className="h-9 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-2 text-xs text-[#111827] outline-none"
              >
                <option value="头部">头部</option>
                <option value="中部">中部</option>
                <option value="长尾">长尾</option>
                <option value="品牌词">品牌词</option>
              </select>
              <select
                value={newIntent}
                onChange={(e) => setNewIntent(e.target.value as PromptIntent)}
                className="h-9 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-2 text-xs text-[#111827] outline-none"
              >
                <option value="品类推荐">品类推荐</option>
                <option value="场景痛点">场景痛点</option>
                <option value="对比评测">对比评测</option>
                <option value="口碑避坑">口碑避坑</option>
              </select>
              <input
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newText.trim() && brand) {
                    addPrompt(brand.id, newText, newIntent, newTier);
                    setNewText("");
                  }
                }}
                placeholder="输入新监测问句"
                className="h-9 min-w-[140px] flex-1 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-3 text-xs outline-none focus:border-[#1d4ed8] focus:bg-white"
              />
              <button
                onClick={() => {
                  if (!newText.trim() || !brand) return;
                  addPrompt(brand.id, newText, newIntent, newTier);
                  setNewText("");
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0f172a] text-white"
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="mt-4 space-y-2">
              {visiblePrompts.map((p) => (
                <div
                  key={p.id}
                  className="flex items-start justify-between gap-2.5 rounded-lg border border-black/[0.06] bg-[#fafbfc] p-3 text-xs"
                >
                  <label className="flex flex-1 cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={() => togglePrompt(p.id)}
                      className="mt-0.5 h-3.5 w-3.5 accent-[#1d4ed8]"
                    />
                    <div>
                      <div className="text-[#111827]">{p.text}</div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {p.tier && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              p.tier === "头部"
                                ? "bg-[#0f172a] text-white"
                                : p.tier === "中部"
                                  ? "bg-[#e2e8f0] text-[#0f172a]"
                                  : "bg-[#f1f5f9] text-[#64748b]"
                            }`}
                          >
                            {p.tier}
                          </span>
                        )}
                        <span className="rounded bg-[#eef2ff] px-1.5 py-0.5 text-[10px] text-[#1d4ed8]">
                          {p.intent}
                        </span>
                        {typeof p.heatScore === "number" && (
                          <span className="font-mono text-[10px] text-[#6b7487] tabular-nums">
                            热度 {p.heatScore}
                          </span>
                        )}
                      </div>
                    </div>
                  </label>
                  <button
                    onClick={() => deletePrompt(p.id)}
                    className="text-[#94a3b8] hover:text-[#dc2626]"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Probe Results Matrix */}
          <section className="rounded-xl border border-black/[0.08] bg-white p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-[#0f172a]">
                探测答案透视（点击查看原文并做 5 态人工核验）
              </h2>
              <select
                value={engineFilter}
                onChange={(e) => setEngineFilter(e.target.value)}
                className="h-8 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-2.5 text-xs text-[#111827] outline-none"
              >
                <option value="all">全部引擎 ({brandProbes.length})</option>
                {engines.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.shortName}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4 space-y-2.5">
              {filteredProbes.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#6b7487]">暂无探测结果</div>
              ) : (
                filteredProbes.map((prb) => {
                  const hr = prb.humanReview ? HUMAN_VERDICT_META[prb.humanReview.verdict] : null;
                  return (
                    <button
                      key={prb.id}
                      onClick={() => setSelectedProbeId(prb.id)}
                      className="w-full rounded-xl border border-black/[0.08] bg-[#fafbfc] p-4 text-left transition-colors duration-150 hover:border-[#1d4ed8]/40 hover:bg-white"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-xs font-medium text-[#0f172a]">{prb.promptText}</div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {hr && (
                            <span className={`rounded px-2 py-0.5 text-[10px] font-medium ${hr.tone}`}>
                              人工：{hr.label}
                            </span>
                          )}
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                              prb.mentioned
                                ? "bg-[#f0fdf4] text-[#15803d]"
                                : "bg-[#fef2f2] text-[#dc2626]"
                            }`}
                          >
                            {prb.mentioned ? `推荐位 #${prb.rank}` : "未提及"}
                          </span>
                        </div>
                      </div>
                      <p className="mt-2 line-clamp-2 text-xs text-[#4b5565]">{prb.answerText}</p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2.5 font-mono text-[11px] text-[#6b7487] tabular-nums">
                        <span className="font-sans font-medium text-[#111827]">{prb.engineName}</span>
                        <span>{prb.retrievalMode === "web" ? "联网侧" : "不联网侧"}</span>
                        <span>{prb.model}</span>
                        <span>{prb.latencyMs}ms</span>
                        {prb.sampleIndex && prb.sampleIndex > 1 && <span>抽样 #{prb.sampleIndex}</span>}
                        {prb.citations.length > 0 && <span>{prb.citations.length} 个引用源</span>}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Verbatim Answer Drawer with 5-State Human Verification */}
      {selectedProbe && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#0f172a]/40 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-black/[0.08] px-6 py-4">
              <div>
                <div className="font-mono text-xs text-[#6b7487]">
                  {selectedProbe.engineName} · {selectedProbe.model} ·{" "}
                  {selectedProbe.retrievalMode === "web" ? "联网检索侧" : "不联网内参侧"}
                </div>
                <h3 className="mt-0.5 text-sm font-medium text-[#0f172a]">
                  {selectedProbe.promptText}
                </h3>
              </div>
              <button
                onClick={() => setSelectedProbeId(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6b7487] hover:bg-[#f1f5f9]"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-6 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg border border-black/[0.08] bg-[#f8fafc] p-3">
                  <div className="text-[#6b7487]">自动解析位次</div>
                  <div className="mt-1 font-mono text-base font-medium text-[#0f172a]">
                    {selectedProbe.mentioned ? `#${selectedProbe.rank}` : "未提及"}
                  </div>
                </div>
                <div className="rounded-lg border border-black/[0.08] bg-[#f8fafc] p-3">
                  <div className="text-[#6b7487]">语境情绪</div>
                  <div className="mt-1 text-base font-medium text-[#0f172a]">
                    {selectedProbe.sentiment === "positive"
                      ? "正面"
                      : selectedProbe.sentiment === "negative"
                        ? "负面"
                        : "中性"}
                  </div>
                </div>
                <div className="rounded-lg border border-black/[0.08] bg-[#f8fafc] p-3">
                  <div className="text-[#6b7487]">同屏竞品</div>
                  <div className="mt-1 truncate text-sm font-medium text-[#0f172a]">
                    {selectedProbe.competitorsMentioned.join("、") || "无"}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-2 font-medium text-[#0f172a]">AI 回答原文</div>
                <div className="whitespace-pre-wrap rounded-xl border border-black/[0.08] bg-[#f8fafc] p-4 leading-relaxed text-[#111827]">
                  {selectedProbe.answerText}
                </div>
              </div>

              {/* 5-State Human Verification */}
              <div className="space-y-3 rounded-xl border border-black/[0.08] bg-[#fafbfc] p-4">
                <div>
                  <div className="font-medium text-[#0f172a]">AI 原话 5 态人工核验</div>
                  <p className="mt-0.5 text-[11px] text-[#6b7487]">
                    自动提及不等于说得准确——发现价格/参数/定位错误时请标为「推荐信息有误」，将在效果页高亮提醒修正
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(HUMAN_VERDICT_META) as HumanVerdict[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setReviewVerdict(v)}
                      className={`h-7 rounded-md border px-2.5 text-[11px] font-medium transition-colors duration-150 ${
                        reviewVerdict === v
                          ? "border-[#0f172a] bg-[#0f172a] text-white"
                          : "border-black/[0.1] bg-white text-[#4b5565]"
                      }`}
                    >
                      {HUMAN_VERDICT_META[v].label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="记录核验依据或事实错误点（如：AI 把按杯单价说错了）"
                    className="h-8 flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs outline-none focus:border-[#1d4ed8]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      reviewProbeAnswer(selectedProbe.id, {
                        verdict: reviewVerdict,
                        note: reviewNote.trim(),
                        reviewedAt: new Date().toISOString(),
                      });
                      setReviewSaved(true);
                      setTimeout(() => setReviewSaved(false), 1500);
                    }}
                    className="flex h-8 items-center gap-1 rounded-lg bg-[#0f172a] px-3 text-xs font-medium text-white"
                  >
                    {reviewSaved ? <Check className="h-3.5 w-3.5" strokeWidth={1.75} /> : null}
                    <span>{reviewSaved ? "已记录" : "保存核验"}</span>
                  </button>
                </div>
              </div>

              {selectedProbe.citations.length > 0 && (
                <div>
                  <div className="mb-2 font-medium text-[#0f172a]">提取的引用信源</div>
                  <div className="space-y-1.5">
                    {selectedProbe.citations.map((url) => (
                      <div
                        key={url}
                        className="truncate rounded-lg border border-black/[0.08] bg-white px-3 py-2 font-mono text-[11px] text-[#1d4ed8]"
                      >
                        {url}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-black/[0.08] bg-[#f8fafc] px-6 py-3.5">
              <button
                onClick={() => {
                  const q = selectedProbe.promptText;
                  setSelectedProbeId(null);
                  router.push(`/content?prompt=${encodeURIComponent(q)}`);
                }}
                className="h-9 rounded-lg bg-[#0f172a] px-4 text-xs font-medium text-white hover:bg-[#1e293b]"
              >
                针对此问句生成 GEO 优化稿件
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Keyword Import Modal (CSV / 5118 / TXT) */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-xl space-y-4 rounded-2xl border border-black/[0.1] bg-white p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#0f172a]">
                  批量导入监测词表（支持 CSV / 5118 词表 / TXT）
                </h2>
                <p className="mt-0.5 text-xs text-[#6b7487]">
                  自动兼容 UTF-8 与 GB18030 编码，识别常见表头（关键词 / 搜索词 / 长尾词 / 问题）并自动分层
                </p>
              </div>
              <button onClick={() => setImportOpen(false)}>
                <X className="h-4 w-4 text-[#6b7487]" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-3 text-xs font-medium text-[#111827] hover:bg-[#eef2ff]"
              >
                <Upload className="h-3.5 w-3.5 text-[#1d4ed8]" strokeWidth={1.5} />
                <span>选择 CSV / TXT 文件</span>
              </button>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,.tsv,.txt"
                onChange={handleCsvUpload}
                className="hidden"
              />
              <span className="text-[11px] text-[#6b7487]">或直接在下方粘贴每行一个问句/词表</span>
            </div>

            <textarea
              rows={6}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={"关键词,搜索量\n上海办公室咖啡机租赁哪家好,1200\n商用全自动咖啡机怎么选不踩坑,860"}
              className="w-full rounded-xl border border-black/[0.1] bg-[#f8fafc] p-3 font-mono text-xs outline-none focus:border-[#1d4ed8] focus:bg-white"
            />

            {importPreview.length > 0 && (
              <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-black/[0.08] bg-[#fafbfc] p-3 text-xs">
                <div className="font-medium text-[#0f172a]">
                  已识别 {importPreview.length} 条去重问句（预览前 6 条）：
                </div>
                {importPreview.slice(0, 6).map((item, idx) => (
                  <div key={idx} className="flex items-center justify-between text-[11px]">
                    <span className="truncate text-[#111827]">{item.text}</span>
                    <span className="ml-2 shrink-0 text-[#1d4ed8]">
                      {item.tier} · {item.intent}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="h-9 rounded-lg border border-black/[0.1] px-4 text-xs text-[#4b5565]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={importPreview.length === 0}
                onClick={handleConfirmImport}
                className="h-9 rounded-lg bg-[#0f172a] px-4 text-xs font-medium text-white disabled:opacity-40"
              >
                导入 {importPreview.length} 条至监测题库
              </button>
            </div>
          </div>
        </div>
      )}
    </GeoShell>
  );
}
