"use client";

import { savedLocally } from "@/store/workspaceStorage";
import { portablePrompt } from "@/lib/geo/quickCheck";

import { completeRun, replayPlan, type ProbeRun } from "@/lib/geo/probeRuns";
import { ProbeHistory } from "@/components/probes/ProbeHistory";
import {AnswerText} from "@/components/probes/AnswerText";
import { effectiveProbe } from "@/lib/geo/analyzeAnswer";
import { questionProgress } from "@/lib/geo/questionProgress";
import { hostedSamples } from "@/lib/geo/creditQuote";
import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import { safeLink } from "@/lib/geo/sourceLinks";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Loader2,
  Plus,
  Radar,
  PenLine,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { KeywordZoneImporter } from "@/components/keywords/KeywordZoneImporter";
import { DomesticCoveragePanel } from "@/components/probes/DomesticCoveragePanel";
import { UserQuestionLibrary } from "@/components/probes/UserQuestionLibrary";
import { questionForm,shortSuggestions } from "@/lib/geo/questionForm";
import { promptTerms, sceneWords } from "@/lib/geo/keywordDirectory";
import { decisionFor, questionKey } from "@/lib/geo/userQuestions";
import { ScopeDot } from "@/components/ui/ScopeMark";
import {
  classifyQuestion,
  diagnoseCrossModel,
  HUMAN_VERDICT_META,
  parseKeywordImport,
} from "@/lib/geo/diagnostics";
import { useGeoStore } from "@/store/useGeoStore";
import { getBrandMeasurements, searchLabel } from "@/lib/geo/measurements";
import { selectedProbeTargets, isEngineConfigured, requestsProbeSearch, type ProbeTarget } from "@/data/engines";
import type { HumanVerdict, MonitorPrompt, ProbeResult, PromptIntent, PromptTier, UserQuestionSource } from "@/types/geo";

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
    actionItems,
    articles,
    brands,
    updateBrand,
    creditCosts,
    pricingPlans,
    currentPlanId,
    activeBrandId,
    setActiveBrandId,
    prompts,
    probes,
    engines,
    modelCatalogs,
    envConfiguredIds,
    primaryEngineId,
    addPrompt,
    addPromptsBatch,
    togglePrompt,
    setQuestionKind, setQuestionTerms,
    deletePrompt,
    updateEngine,
    addProbeResults,
    reviewProbeAnswer,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandPrompts = prompts.filter((p) => p.brandId === brand?.id);
  const brandProbes = useMemo(() => brand ? probes.filter((p) => p.brandId === brand.id).map(p => effectiveProbe(p, brand)) : [], [probes, brand]);
  const liveAnswers = brandProbes.filter((p) => p.providerMode === "live");
  const primaryEngine = engines.find((e) => e.id === primaryEngineId) || engines[0];

  const [savedTerms,setSavedTerms]=useState("");
  const [newText, setNewText] = useState("");
  const [newIntent, setNewIntent] = useState<PromptIntent>("品类推荐");
  const [newTier, setNewTier] = useState<PromptTier>("中部");
  const [tierFilter, setTierFilter] = useState<"all" | PromptTier>("all");
  const samplesPerPrompt = brand?.monitorPlan?.repeats ?? 1;
  const planned = brand?.monitorPlan?.models ?? 0;
  const limit = pricingPlans.find((p) => p.id === currentPlanId)?.engineLimit;
  const [running, setRunning] = useState(false);
  const [draftingPrompts, setDraftingPrompts] = useState(false);
  const [expansionKeyword, setExpansionKeyword] = useState("");
  const [probeError, setProbeError] = useState<string | null>(null);
  const [selectedProbeId, setSelectedProbeId] = useState<string | null>(null);
  const [engineFilter, setEngineFilter] = useState("all");
  const [extraChoice, setExtraChoice] = useState("");

  // Batch Keyword / 5118 / CSV Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<"smart" | "quick">("smart");
  const [importText, setImportText] = useState("");
  const [activateImports, setActivateImports] = useState(true);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  // Human 5-state verification inside drawer
  const [reviewVerdict, setReviewVerdict] = useState<HumanVerdict>("correct_recommend");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewSaved, setReviewSaved] = useState(false);
  const openedAnswerHash = useRef("");

  useEffect(() => {
    setSelectedProbeId(previous => previous && probes.some(p => p.id === previous && p.brandId === brand?.id) ? previous : null);
    setProbeError(null);
  }, [brand?.id]);

  useEffect(() => {
    const open = () => {
      const hash = window.location.hash;
      if (!hash.startsWith("#answer-")) { openedAnswerHash.current = ""; return; }
      if (openedAnswerHash.current === hash) return;
      const record = probes.find((r) => r.id === hash.slice("#answer-".length));
      if (record) {
        setActiveBrandId(record.brandId);
        if (brand?.id === record.brandId) {
          openedAnswerHash.current = hash;
          setSelectedProbeId(record.id);
        }
      }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [probes, brand?.id, setActiveBrandId]);

  const selectedProbe: ProbeResult | null = useMemo(
    () => brandProbes.find((p) => p.id === selectedProbeId) || null,
    [brandProbes, selectedProbeId]
  );

  const originalProbe = selectedProbe && probes.find(p => p.id === selectedProbe.id && p.brandId === selectedProbe.brandId);
  const progress = selectedProbe && questionProgress(selectedProbe, actionItems, articles, Date.now());
  useEffect(() => {
    if (!selectedProbe) return;
    setReviewVerdict(
      selectedProbe.humanReview?.verdict ||
        (selectedProbe.recommendation === "明确推荐"
          ? "correct_recommend"
          : selectedProbe.recommendation === "明确不推荐" ? "not_recommended" : selectedProbe.mentioned
            ? "mentioned_not_recommended"
            : "absent"),
    );
    setReviewNote(selectedProbe.humanReview?.note || "");
    setReviewSaved(false);
  }, [selectedProbe?.id]);

  const enabledEngines = selectedProbeTargets(engines);
  const extraTargets = enabledEngines.filter((engine) => engine.probeId);
  const options = engines.filter((e) => isEngineConfigured(e, envConfiguredIds))
    .flatMap((e) => (modelCatalogs[e.id]?.ids || []).filter((m) => m !== e.model && !e.additionalProbeModels?.includes(m))
      .map((m) => ({ id: e.id, model: m, key: `${e.id}/${m}`, label: `${e.shortName} · ${m}` })));
  const liveEngines = enabledEngines.filter((e) => isEngineConfigured(e, envConfiguredIds));
  const fastEngine = isEngineConfigured(primaryEngine, envConfiguredIds) ? primaryEngine : liveEngines[0] || primaryEngine;
  const fastIsLive = isEngineConfigured(fastEngine, envConfiguredIds);
  const enabledPrompts = brandPrompts.filter((p) => p.enabled);

  const visiblePrompts =
    tierFilter === "all"
      ? brandPrompts
      : brandPrompts.filter((p) => (p.tier || "中部") === tierFilter);

  // 6-tier Cross-Model Diagnosis per prompt (latest round / all samples)
  const promptDiagnoses = useMemo(() => {
    const byPrompt = new Map<string, ProbeResult[]>();
    for (const prb of getBrandMeasurements(brandProbes, brand?.id)) {
      byPrompt.set(prb.promptText, [...(byPrompt.get(prb.promptText) || []), prb]);
    }
    return [...byPrompt.entries()]
      .map(([promptText, list]) => ({
        promptText,
        diagnosis: diagnoseCrossModel(list),
      }))
      .filter((x) => x.diagnosis !== null);
  }, [brandProbes, brand?.id]);

  const importPreview = useMemo(
    () => parseKeywordImport(importText, brand?.name || ""),
    [importText, brand?.name]
  );

  const handleRunProbe = async (mode: "full" | "fast" | "single", single?: ProbeTarget, retry?: ProbeRun) => {
    if (!brand || running) return;
    let replay;
    if (retry) {
      try {
        replay = replayPlan(retry,brand,brandPrompts,[...liveEngines,...(fastIsLive ? [fastEngine] : [])]);
      } catch (error) {
        return setProbeError(error instanceof Error ? error.message : "请检查原采样配置");
      }
    }
    const live = retry ? true : single ? isEngineConfigured(single, envConfiguredIds) : mode === "fast" ? fastIsLive : liveEngines.length > 0;
    const targetEngines = replay ? replay.engines : single ? [single] : mode === "fast" ? [fastEngine] : live ? liveEngines : enabledEngines;
    const targetPrompts = replay ? replay.prompts : mode === "fast" ? enabledPrompts.slice(0, 5) : enabledPrompts;
    const sampleCount = replay ? replay.samplesPerPrompt : mode === "fast" ? 1 : samplesPerPrompt;
    if (!brand || targetPrompts.length === 0 || targetEngines.length === 0 || running) return;
    if (replay) {
      const charge = hostedSamples(targetEngines, targetPrompts.length, sampleCount, replay.onlySlots) * creditCosts.probePerCall;
      if (!window.confirm("仅补测 " + replay.onlySlots.length + " 个失败样本，平台密钥预计预扣 " + charge +
        " 点。自带密钥费用按服务商规则结算。已在原轮之后登记链接的同题回答单独保存，不能补入发布前基线。继续吗？")) return;
    }
    if (mode === "full" && live && planned && planned !== targetEngines.length) {
      const calls = targetPrompts.length * targetEngines.length * sampleCount;
      if (!window.confirm("计划用 " + planned + " 个模型，实际选中 " + targetEngines.length +
        " 个可实测模型。将调用 " + calls + " 次，预计 " + hostedSamples(targetEngines, targetPrompts.length, sampleCount) * creditCosts.probePerCall + " 点。确认按实际选择运行？")) return;
    }
    setRunning(true);
    setProbeError(null);
    try {
      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          prompts: targetPrompts.map(portablePrompt),
          engines: targetEngines,
          mode: live ? "live" : "demo",
          samplesPerPrompt: sampleCount,
          onlySlots: replay?.onlySlots,
        }),
      });
      if (!res.ok) throw new Error(data.error || "探测请求失败");
      if (live) {
        const done = completeRun(brand,targetPrompts,targetEngines,sampleCount,data,retry,useGeoStore.getState().articles);
        await addProbeResults(done.results,done.run);
      } else if (Array.isArray(data.results) && data.results.length > 0) {
        await addProbeResults(data.results);
      }
      const notes: string[] = data.results?.length
        ? [live ? `已保存 ${data.results.length} 条实测回答。` : `已保存 ${data.results.length} 条本地模拟回答。真实品牌的曝光指标仅统计实测回答。`]
        : [];
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        notes.push(`${data.errors.length} 次引擎调用失败，已从提及率中排除。可在实测记录中检查原因并补测。`);
      }
      if (data.truncated?.promptsSkipped > 0 || data.truncated?.enginesSkipped > 0) {
        notes.push(
          `本轮超过样本上限，本次已跳过 ${data.truncated.promptsSkipped} 条问句与 ${data.truncated.enginesSkipped} 个引擎。`
        );
      }
      if (notes.length > 0) setProbeError(notes.join(" "));
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : "多引擎探测执行失败");
    } finally {
      setRunning(false);
    }
  };

  const handleAiDraftMore = async (source?: UserQuestionSource) => {
    if (!brand || draftingPrompts) return;
    setDraftingPrompts(true);
    setProbeError(null);
    try {
      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/brand-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: `${brand.name}，主营${brand.categories.join("、")}，地域${brand.region}。${brand.summary}`,
          hasWebsite: Boolean(brand.website),
          websiteUrl: brand.website,
          primaryEngine: source ? fastEngine : primaryEngine,
          expansionKeyword: source?.core || expansionKeyword,
          voiceQuestion: source?.text,
          existingQuestions: [...brandPrompts].sort((a,b) => Number(b.coreKeyword === (source?.core || expansionKeyword)) - Number(a.coreKeyword === (source?.core || expansionKeyword))).map(p => p.text),
        }),
      });
      if (!res.ok) throw new Error(data.error || "AI 起草失败");
      if (Array.isArray(data.suggestedPrompts)) {
        const normalize = questionKey;
        const existingSet = new Set(useGeoStore.getState().prompts.filter(p => p.brandId === brand.id).map(p => normalize(p.text)));
        if (source) existingSet.add(normalize(source.text));
        const fresh = data.suggestedPrompts.filter((p: { text?: string }) => {
          const key = typeof p?.text === "string" ? normalize(p.text) : "";
          if (!key || existingSet.has(key)) return false;
          existingSet.add(key);
          return true;
        });
        if (fresh.length > 0) {
          addPromptsBatch(brand.id, fresh.map((p: MonitorPrompt) => ({ text:p.text, coreKeyword:p.coreKeyword, longTailKeyword:p.longTailKeyword, intent:p.intent, tier:p.tier,
            heatScore:p.heatScore, expansionSources:source ? [source.id] : undefined, enabled:false, origin:data.providerMode === "live" ? "ai" : "template" })));
        }
        const message = "本次新增 " + fresh.length + " 道候选问法，已存在的原题已跳过。勾选候选题后即可纳入实测。";
        setProbeError(message); return message;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "AI 再起草问题失败";
      setProbeError(message); return message;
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

  function saveQuestion() {
    if (!brand || !newText.trim()) return;
    const existing = brandPrompts.find(p => questionKey(p.text) === questionKey(newText));
    if(questionForm(newText).followUp){
      if(!existing)addPromptsBatch(brand.id,[{text:newText.trim(),intent:newIntent,tier:newTier,origin:"manual",enabled:false}]);
      setProbeError(existing?"原话已存在。":"已保留为候选追问。可以单独核对，也可以补充对象后另存新题。");
      setNewText("");setTierFilter("all");return;
    }
    addPrompt(brand.id, newText, newIntent, newTier);
    if (existing) {
      setProbeError(existing.enabled ? "这道题已在监测中，未重复添加。" : "已重新启用原题，保留历史回答和原话来源。");
      setTierFilter("all");
    }
    setNewText("");
  }

  const handleConfirmImport = () => {
    if (!brand || importPreview.length === 0) return;
    addPromptsBatch(brand.id, importPreview.map((item) => ({ ...item, enabled: activateImports && item.enabled!==false && !questionForm(item.text).followUp, origin: "import" })));
    setImportText("");
    setImportOpen(false);
  };

  const shortTopic=expansionKeyword.trim() || brand?.categories[0] || "";
  const addCandidate=async (text:string,core:string,originals?:string[])=>{
    const value=text.trim();
    if(!brand || !value || questionForm(value).followUp)return setProbeError("请补充具体对象，原话会保留。");
    if(brandPrompts.some(p=>questionKey(p.text)===questionKey(value)))return setProbeError("问法已存在，未重复添加。");
    addPromptsBatch(brand.id,[{text:value,coreKeyword:core,expansionSources:originals,
      origin:originals?.length?"manual":"template",intent:value.endsWith("坑多吗")?"口碑避坑":"品类推荐",tier:"长尾",enabled:false}]);
    try{await savedLocally();setTierFilter("all");setProbeError("已另存候选题，确认后勾选即可实测。");}
    catch(e){setProbeError(String(e));}
  };

  const [resultLimit, setResultLimit] = useState(60);
  useEffect(() => setResultLimit(60), [engineFilter, activeBrandId]);
  const filteredProbes =
    engineFilter === "all"
      ? brandProbes
      : brandProbes.filter((p) => p.engineId === engineFilter);

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              问题监测与回答核验
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              先选客户会问的问题，再对比各模型回答。重复抽样有助于观察结果波动。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 max-sm:[&>*]:min-h-11">
            <select
              value={samplesPerPrompt}
              onChange={(e) => brand&&updateBrand(brand.id,{monitorPlan:{models:planned,repeats:Number(e.target.value) as 1|3|5}})}
              title="每题每引擎重复抽样次数"
              className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs font-medium text-[var(--ink-1)] outline-none"
            >
              <option value={1}>每题抽样 1 次</option>
              <option value={3}>每题抽样 3 次（观察波动）</option>
              <option value={5}>每题抽样 5 次（严谨评测）</option>
            </select>
            <button
              onClick={() => handleRunProbe("fast")}
              disabled={running || enabledPrompts.length === 0}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3.5 text-xs font-medium text-[var(--ink-1)] transition-colors duration-150 hover:bg-[var(--panel-2)] disabled:opacity-40"
            >
              <Zap className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.5} />
              <span>{fastIsLive ? "极速实测" : "模拟检测"}（{fastEngine.shortName} × {Math.min(5, enabledPrompts.length)} 题）</span>
            </button>
            <button
              onClick={() => handleRunProbe("full")}
              disabled={running || enabledPrompts.length === 0 || enabledEngines.length === 0}
              className="flex h-9 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-40"
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <Radar className="h-4 w-4" strokeWidth={1.5} />
              )}
              <span>
                {running
                  ? "并发探测中"
                  : `${liveEngines.length ? "已选模型实测" : "已选模型模拟"}（${enabledPrompts.length} × ${liveEngines.length || enabledEngines.length}${samplesPerPrompt > 1 ? ` × ${samplesPerPrompt}次` : ""}）`}
              </span>
            </button>
          </div>
        </div>

        {brand && <ProbeHistory key={brand.id} brandId={brand.id} busy={running}
          retry={run=>void handleRunProbe("single",undefined,run)} />}
        {(liveEngines.length > 0 || fastIsLive) && <p className="text-xs text-[var(--ink-2)]">
          平台密钥每个样本 {creditCosts.probePerCall} 点，失败退回。按当前选择，全量预扣 {hostedSamples(liveEngines, enabledPrompts.length, samplesPerPrompt) * creditCosts.probePerCall} 点，极速预扣 {fastIsLive ? hostedSamples([fastEngine], Math.min(5, enabledPrompts.length), 1) * creditCosts.probePerCall : 0} 点。自带密钥和本地模型不扣平台点数，自带密钥费用按服务商规则结算。
        </p>}
        {probeError && (
          <div className="rounded-xl border border-[var(--down)]/25 bg-[var(--down-soft)] px-4 py-2.5 text-xs text-[var(--down)]">
            {probeError}
          </div>
        )}

        <nav aria-label="监测页快捷入口" className="flex flex-wrap gap-x-5 text-sm font-medium text-[var(--accent)]">
          <a className="inline-flex min-h-11 items-center" href="#question-bank">监测问题</a>
          <a className="inline-flex min-h-11 items-center" href="#probe-results">回答原文</a>
          <a className="inline-flex min-h-11 items-center" href="#probe-engines">选择模型</a>
          {brand?.market === "domestic" && <a className="inline-flex min-h-11 items-center" href="#domestic-coverage">七家覆盖</a>}
          <a className="inline-flex min-h-11 items-center" href="#voice-library">用户原话</a>
        </nav>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Prompt Manager */}
          <section id="question-bank" className="fg-card min-w-0 p-4 lg:col-span-5">
            {planned > 0 && (
              <div className="mb-4 rounded-lg bg-[var(--accent-soft)] p-3 text-sm leading-6">
                <label>监测计划 · <select
                  aria-label="计划模型数" className="rounded border border-[var(--border)] bg-[var(--bg)] px-1"
                  value={planned}
                  onChange={e=>updateBrand(brand.id,{monitorPlan:{models:Number(e.target.value),repeats:samplesPerPrompt}})}
                >{[1,2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n} 个模型</option>)}</select> 每题 {samplesPerPrompt} 次</label>
                <p role="status" className="mt-1">
                  {limit!==undefined && planned>limit && <span>套餐支持 {limit} 个模型，<a className="underline" href="/pricing">查看可选套餐</a>。 </span>}
                  当前勾选且可实测 {liveEngines.length} 个。
                  {liveEngines.length
                    ? "按全部启用题预计 "+hostedSamples(liveEngines, enabledPrompts.length, samplesPerPrompt)*creditCosts.probePerCall+" 点，实际以回执为准。"
                    : "尚未接通实测，模拟回答不会计入正式报告。"}
                  调整计划不会自动更改已选引擎。<a className="underline" href="/settings/api">配置模型</a>
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                监测问句库（{brandPrompts.length}）
              </h2>
              <div className="flex flex-wrap items-center gap-1.5">
                <input aria-label="拓展核心词" placeholder="拓展核心词（可选）" value={expansionKeyword} onChange={e => setExpansionKeyword(e.target.value)} className="fg-input h-7 w-36 text-xs" />
                <button
                  onClick={() => setImportOpen(true)}
                  className="flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[11px] font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
                >
                  <Upload className="h-3 w-3 text-[var(--ink-3)]" strokeWidth={1.5} />
                  <span>导入词表</span>
                </button>
                <button
                  onClick={() => handleAiDraftMore()}
                  disabled={draftingPrompts}
                  className="flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-[11px] font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)] disabled:opacity-40"
                >
                  {draftingPrompts ? (
                    <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />
                  ) : (
                    <PenLine className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
                  )}
                  <span>拓展候选问法</span>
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
                      ? "bg-[var(--accent)] text-white"
                      : "bg-[var(--panel-2)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                  }`}
                >
                  {t === "all" ? "全部" : t}
                </button>
              ))}
            </div>

            <div className="mt-3 grid grid-cols-[1fr_auto] gap-2 sm:flex sm:flex-wrap">
              <select
                aria-label="问题层级" value={newTier}
                onChange={(e) => setNewTier(e.target.value as PromptTier)}
                className="h-11 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 text-xs sm:h-9 text-[var(--ink-1)] outline-none"
              >
                <option value="头部">头部</option>
                <option value="中部">中部</option>
                <option value="长尾">长尾</option>
                <option value="品牌词">品牌词</option>
              </select>
              <select
                aria-label="提问意图" value={newIntent}
                onChange={(e) => setNewIntent(e.target.value as PromptIntent)}
                className="h-11 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 text-xs sm:h-9 text-[var(--ink-1)] outline-none"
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
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) saveQuestion();
                }}
                aria-label="新监测问句" placeholder="输入新监测问句"
                className="h-9 min-w-[140px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
              />
              <button
                onClick={saveQuestion}
                aria-label="添加监测问题" className="flex h-11 w-11 items-center justify-center rounded-lg bg-[var(--accent)] text-white sm:h-9 sm:w-9"
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            {shortSuggestions(shortTopic).length>0 && <details className="mt-3 text-xs">
              <summary className="cursor-pointer text-[var(--accent)]">添加短问和口语问法 · {shortTopic}</summary>
              <p className="py-2">修改上方拓展核心词即可换主题。以下为本地拟写的候选题，不计作用户原话，点击后不会自动采样。</p>
              {shortSuggestions(shortTopic).map(s=><button key={s} className="fg-btn-secondary mr-2 mb-2 p-2" disabled={brandPrompts.some(p=>questionKey(p.text)===questionKey(s))} onClick={()=>addCandidate(s,shortTopic)}>{s}</button>)}
            </details>}
            <p className="mt-3 text-xs text-[var(--ink-3)]">题型按品牌、别名和产品档案识别，独立于题库分层。人工确认会同步更新本题历史统计。</p>
            <div className="mt-2 space-y-2">
              {visiblePrompts.map((p) => {
                const terms = promptTerms(p,brand.categories);
                const form=questionForm(p.text,p.questionKind);
                const automatic = classifyQuestion(brand, { text: p.text });
                const label = questionForm(p.text).followUp ? "需上文" : automatic.brandedPrompt ? "品牌点名" : automatic.productPrompt ? "产品归属" : "自然发现";
                return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-start justify-between gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3 text-xs"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 [overflow-wrap:anywhere] max-sm:basis-full">
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={() => togglePrompt(p.id)}
                      className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="text-[var(--ink-1)]">{p.text}</div>
                      {form.tags.length>0 && <small className="text-[var(--accent)]">{form.tags.join(" · ")}</small>}
                      {(p.coreKeyword || p.longTailKeyword) && <p className="mt-1 text-[var(--ink-3)]">{[p.coreKeyword, p.longTailKeyword].filter(Boolean).join(" · ")}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {!!p.originalSources?.length && <span>有用户原话记录 · {p.originalSources.length} 条</span>}
                        {!!p.expansionSources?.length && <span>依据原话拓展 · 待验证</span>}
                        {p.tier && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                              p.tier === "头部"
                                ? "bg-[var(--accent)] text-white"
                                : p.tier === "中部"
                                  ? "bg-[var(--panel-3)] text-[var(--ink-1)]"
                                  : "bg-[var(--panel-2)] text-[var(--ink-3)]"
                            }`}
                          >
                            {p.tier}
                          </span>
                        )}
                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] text-[var(--accent)]">
                          {decisionFor(p.text)?.label ?? p.intent}
                        </span>
                        {typeof p.heatScore === "number" && (
                          <span className="font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                            题库参考分 {p.heatScore}
                          </span>
                        )}
                      </div>
                    </div>
                  </label>
                  <select
                    aria-label={"题型 · " + p.text}
                    className="max-w-[45%] rounded border border-[var(--border)] bg-[var(--bg)] p-1.5 text-xs"
                    value={p.questionKind ?? ""}
                    onChange={e => setQuestionKind(p.id, (e.target.value || undefined) as MonitorPrompt["questionKind"])}
                  >
                    <option value="">自动 · {label}</option>
                    <option value="natural">自然发现</option>
                    <option value="follow_up">需上文 · 单列观察</option>
                    <option value="brand">品牌点名</option>
                    <option value="product">产品归属</option>
                  </select>
                  <button
                    onClick={() => deletePrompt(p.id)}
                    className="text-[var(--ink-3)] hover:text-[var(--down)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                  {form.followUp && <form className="basis-full" onSubmit={e=>{
                    e.preventDefault();
                    const core=String(new FormData(e.currentTarget).get("subject")||"").trim();
                    if(core)void addCandidate(core+"，"+p.text,core,p.originalSources);
                  }}>
                    <p>原话需要上文，单列观察。确认用户正在问的对象后可另存一题，原话不变。</p>
                    <input name="subject" required maxLength={160} defaultValue={p.coreKeyword} aria-label={"补充对象 · "+p.text} placeholder="只填已确认的对象" className="fg-input mr-2"/>
                    <button className="fg-btn-secondary p-2">另存为独立候选题</button>
                  </form>}
                  <details className="basis-full">
                    <summary className="cursor-pointer text-[var(--accent)]">编辑报告用词 · {sceneWords(terms).join("、") || "补充场景词"}</summary>
                    <form className="grid gap-2 py-2 sm:grid-cols-3" onSubmit={async e=>{
                      e.preventDefault();
                      const form=e.currentTarget;
                      const values=new FormData(form);
                      setSavedTerms("");
                      const get=(key:string)=>String(values.get(key)||"").trim()||undefined;
                      setQuestionTerms(p.id,{coreKeyword:get("core"),longTailKeyword:get("tail"),sceneKeywords:get("scene")});
                      try {
                        await savedLocally();
                        setSavedTerms(p.id);
                        form.closest("details")?.removeAttribute("open");
                      } catch(error) {setProbeError(String(error));}
                    }}>
                      <label>核心词<input name="core" maxLength={500} className="fg-input w-full" defaultValue={p.coreKeyword} placeholder={terms.core}/></label>
                      <label>长尾词<input name="tail" maxLength={2000} className="fg-input w-full" defaultValue={p.longTailKeyword} placeholder={terms.longTail}/></label>
                      <label>场景词（顿号分隔）<input name="scene" maxLength={500} className="fg-input w-full" defaultValue={p.sceneKeywords} placeholder={sceneWords(terms).join("、")}/></label>
                      <p className="sm:col-span-2">留空按原题自动提取。保存后会更新实时报告，原题和历史回答保持不变。</p>
                      <button className="fg-btn-secondary p-2">保存报告用词</button>
                    </form>
                  </details>
                  {savedTerms===p.id && <span role="status">报告用词已保存</span>}
                </div>
              );})}
            </div>
          </section>

          {/* Probe Results Matrix */}
          <section id="probe-results" className="fg-card min-w-0 p-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                模型回答 · 点击核对原文
              </h2>
              <button className="fg-btn-secondary h-8 px-3 text-xs" disabled={!brand || !liveAnswers.length} onClick={() => {
                if (!brand) return;
                const evidence = { version: 2, brand: brand.name, questions: brandPrompts.map(portablePrompt), exportedAt: new Date().toISOString(), answers: liveAnswers };
                const url = URL.createObjectURL(new Blob([JSON.stringify(evidence, null, 2)], { type: "application/json" }));
                const a = document.createElement("a");
                a.href = url;
                a.download = `${brand.name}-实测证据.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}>导出实测证据</button>
              <select
                aria-label="按引擎筛选回答" value={engineFilter}
                onChange={(e) => setEngineFilter(e.target.value)}
                className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
              >
                <option value="all">全部引擎 ({brandProbes.length})</option>
                {[...new Map(brandProbes.map((p) => [p.engineId, p.engineName]))].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </div>

            <div className="mt-4 space-y-2.5">
              {filteredProbes.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--ink-3)]">暂无探测结果</div>
              ) : (
                filteredProbes.slice(0, resultLimit).map((prb) => {
                  const hr = prb.humanReview ? HUMAN_VERDICT_META[prb.humanReview.verdict] : null;
                  return (
                    <a
                      key={prb.id}
                      href={"#answer-" + prb.id}
                      onClick={event => { event.preventDefault(); setSelectedProbeId(prb.id); }}
                      className="block w-full rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-left transition-colors duration-150 hover:border-[var(--accent)]/40 hover:bg-[var(--bg)]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-xs font-medium text-[var(--ink-1)]">{prb.promptText}</div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {hr && (
                            <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${hr.tone}`}>
                              人工：{hr.label}
                            </span>
                          )}
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                              prb.recommendation === "明确推荐"
                                ? "bg-[var(--up-soft)] text-[var(--up)]"
                                : prb.recommendation === "明确不推荐" || prb.recommendation === "信息有误"
                                  ? "bg-[var(--down-soft)] text-[var(--down)]" : "bg-[var(--panel-3)] text-[var(--ink-2)]"
                            }`}
                          >
                            {prb.rank !== null ? `推荐 #${prb.rank}` : prb.recommendation}
                          </span>
                        </div>
                      </div>
                      <p className="mt-2 line-clamp-2 text-xs text-[var(--ink-2)]"><AnswerText text={prb.answerText}/></p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2.5 font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                        <span className="font-sans font-medium text-[var(--ink-1)]">{prb.engineName}</span>
                        <span>{prb.providerMode === "live" ? "实测" : "本地模拟"}</span>
                        <span>{prb.brandedPrompt ? "品牌点名" : prb.productPrompt ? "产品归属" : "自然发现"}</span>
                        <span>{searchLabel(prb)}</span>
                        <span>{prb.model}</span>
                        {prb.providerMode === "live" && <span>{prb.observationChannel === "official_web" ? "官方网页取样" : prb.observationChannel === "official_app" ? "官方应用取样" :
                          prb.observationChannel === "api" ? "API · " + prb.latencyMs + "ms" : "历史渠道未知"}</span>}
                        {prb.retryRoundId && <span>失败后补测</span>}
                        {prb.sampleIndex && prb.sampleIndex > 1 && <span>抽样 #{prb.sampleIndex}</span>}
                        {prb.citations.length > 0 && <span>{prb.citations.length} 个来源链接</span>}
                      </div>
                    </a>
                  );
                })
              )}
            </div>
            {filteredProbes.length > resultLimit && <button className="fg-btn-secondary mt-3 w-full p-3" onClick={()=>setResultLimit(n=>n+60)}>显示更多回答 · 已显示 {resultLimit} / {filteredProbes.length}</button>}
          </section>
        </div>
        {brand && <DomesticCoveragePanel key={"coverage-" + brand.id} brand={brand} samples={samplesPerPrompt} running={running} onRunning={setRunning} />}

        {/* Engine Selection Strip */}
        <section id="probe-engines" className="fg-card p-4">
          <div className="mb-3 flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--ink-2)]">参与本次探测的文字大模型（含联网 / 不联网侧）</span>
            <span className="text-[11px] text-[var(--ink-3)]">
              「网」表示已配置联网；实际是否检索以回答证据为准
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {engines.map((e) => {
              const isWeb = requestsProbeSearch(e);
              return (
                <button
                  key={e.id}
                  aria-pressed={e.enabledForProbe}
                  onClick={() => updateEngine(e.id, { enabledForProbe: !e.enabledForProbe })}
                  className={`flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors duration-150 ${
                    e.enabledForProbe
                      ? "border-black/[0.2] bg-[var(--bg)] font-medium text-[var(--ink-1)] shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                      : "border-dashed border-[var(--border-strong)] bg-transparent text-[var(--ink-3)] hover:border-black/[0.24] hover:text-[var(--ink-1)]"
                  }`}
                >
                  <ScopeDot live={isEngineConfigured(e, envConfiguredIds)} />
                  <span>{e.shortName}</span>
                  {isWeb && (
                    <span className="rounded border border-[var(--border-strong)] px-1 text-[11px] leading-[14px] text-[var(--ink-3)]">
                      网
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {(options.length > 0 || extraTargets.length > 0) && <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3 text-xs">
            <label>同一服务商追加模型 <select aria-label="附加模型" value={extraChoice} onChange={(e) => setExtraChoice(e.target.value)}
              className="h-8 max-w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2">
              <option value="">选择已同步的模型</option>
              {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select></label>
            <button className="fg-btn-secondary h-8 px-3" disabled={!extraChoice || running} onClick={() => {
              const choice = options.find((o) => o.key === extraChoice);
              const connection = engines.find((e) => e.id === choice?.id);
              if (connection && choice) updateEngine(connection.id, { additionalProbeModels: [...(connection.additionalProbeModels || []), choice.model] });
              setExtraChoice("");
            }}>加入探测</button>
            {extraTargets.map((t) => <div key={t.probeId} className="flex items-center gap-2 rounded-lg bg-[var(--panel-2)] px-2 py-1">
              <span>{t.name}</span>
              <button disabled={running || !enabledPrompts.length || !isEngineConfigured(t, envConfiguredIds)} className="text-[var(--accent)]" onClick={() => handleRunProbe("single", t)}>仅测此模型</button>
              <button aria-label={`移除 ${t.model}`} onClick={() => updateEngine(t.id, { additionalProbeModels: t.additionalProbeModels?.filter((m) => m !== t.model) })}><X className="h-3 w-3" /></button>
            </div>)}
          </div>}
        </section>

        {/* 6-Tier Cross-Model Diagnosis Matrix */}
        {promptDiagnoses.length > 0 && (
          <section className="fg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                跨模型提及情况
              </h2>
              <span className="text-[11px] text-[var(--ink-3)]">
                每题取最近一轮 API 回答，排除官网补录、未知渠道和失败样本
              </span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              {promptDiagnoses.slice(0, 6).map(({ promptText, diagnosis }) => {
                if (!diagnosis) return null;
                const badgeTone =
                  diagnosis.priority === "高"
                    ? "bg-[var(--down-soft)] text-[var(--down)]"
                    : diagnosis.priority === "中"
                      ? "bg-[var(--warn-soft)] text-[var(--warn)]"
                      : "bg-[var(--up-soft)] text-[var(--up)]";
                return (
                  <div
                    key={promptText}
                    className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-3.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium text-[var(--ink-1)]">{promptText}</div>
                      <span className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-medium ${badgeTone}`}>
                        {diagnosis.label}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
                      {diagnosis.detail} {diagnosis.nextStep}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--ink-3)]">
                      <span className="font-mono tabular-nums">
                        {diagnosis.modelCount} 引擎 · {diagnosis.samples} 样本 · 提及率 {diagnosis.mentionRate}%
                      </span>
                      <button
                        onClick={() =>
                          router.push(`/content?prompt=${encodeURIComponent(promptText)}`)
                        }
                        className="font-medium text-[var(--accent)] hover:underline"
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

        <div id="voice-library"><UserQuestionLibrary key={brand.id} brandId={brand.id} busy={draftingPrompts} onExpand={handleAiDraftMore} /></div>
      </div>

      {/* Verbatim Answer Drawer with 5-State Human Verification */}
      {selectedProbe && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[var(--accent)]/40 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-xl flex-col bg-[var(--bg)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div>
                <div className="font-mono text-xs text-[var(--ink-3)]">
                  {selectedProbe.engineName} · {selectedProbe.model} ·{" "}
                  {searchLabel(selectedProbe)}
                </div>
                <h3 className="mt-0.5 text-sm font-medium text-[var(--ink-1)]">
                  {selectedProbe.promptText}
                </h3>
              </div>
              <a
                href="#probe-results"
                onClick={event => {
                  event.preventDefault();
                  if (location.hash.startsWith("#answer-")) history.replaceState(history.state, "", location.pathname + location.search);
                  openedAnswerHash.current = "";
                  setSelectedProbeId(null);
                }}
                aria-label="关闭回答原文"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)]"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </a>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-4 text-sm sm:p-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3">
                  <div className="text-[var(--ink-3)]">{selectedProbe.humanReview ? "人工结论" : "自动判断"}</div>
                  <div className="mt-1 font-mono text-base font-medium text-[var(--ink-1)]">
                    {selectedProbe.rank !== null ? `推荐 #${selectedProbe.rank}` : selectedProbe.recommendation} · {selectedProbe.providerMode === "live" ? "实测" : "本地模拟"}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3">
                  <div className="text-[var(--ink-3)]">语境情绪</div>
                  <div className="mt-1 text-base font-medium text-[var(--ink-1)]">
                    {selectedProbe.sentiment === "positive"
                      ? "正面"
                      : selectedProbe.sentiment === "negative"
                        ? "负面"
                        : "中性"}
                  </div>
                </div>
                <div className="col-span-2 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3 sm:col-span-1">
                  <div className="text-[var(--ink-3)]">回答中还出现了谁</div>
                  <div className="mt-1 break-words text-sm font-medium text-[var(--ink-1)]">
                    {selectedProbe.competitorsMentioned.join("、") || "无"}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-2 font-medium text-[var(--ink-1)]">AI 回答原文</div>
                {selectedProbe.providerMode === "live" && !selectedProbe.observationChannel && <p>历史渠道未知，不能用于 API 同条件比较</p>}
                {selectedProbe.retryRoundId && <p>补测批次 · {selectedProbe.retryRoundId} · {new Date(selectedProbe.createdAt).toLocaleString()}</p>}
                {(selectedProbe.observationChannel === "official_web" || selectedProbe.observationChannel === "official_app") && <p className="mb-2">{selectedProbe.observationChannel === "official_web" ? "官网" : "应用"}取样
                  {selectedProbe.observationContext && <> · {selectedProbe.observationContext.region} · {selectedProbe.observationContext.mode} · {{guest:"访客",signed_in:"已登录",unknown:"登录状态未知"}[selectedProbe.observationContext.session]}{selectedProbe.observationContext.proof && " · 已留截图摘要"}</>} · {new Date(selectedProbe.createdAt).toLocaleString()}　
                  {safeLink(selectedProbe.observationUrl) && <a className="text-[var(--accent)]" target="_blank" rel="noopener noreferrer" href={selectedProbe.observationUrl}>查看原始会话 ↗</a>}</p>}
                <div className="whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 leading-relaxed text-[var(--ink-1)]">
                  <AnswerText text={selectedProbe.answerText}/>
                </div>
                {selectedProbe.answerText.includes("**")&&<details className="mt-2"><summary className="cursor-pointer">查看原始文本</summary><p className="whitespace-pre-wrap break-words">{selectedProbe.answerText}</p></details>}
              </div>

              {/* 5-State Human Verification */}
              <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4">
                <div>
                  <div className="font-medium text-[var(--ink-1)]">AI 原话 5 态人工核验</div>
                  {originalProbe && <p className="mt-1 text-xs text-[var(--ink-3)]">
                    采样时自动记录 · {originalProbe.recommendation ?? (originalProbe.mentioned ? "已提及" : "未提及")}
                    {originalProbe.listPosition != null ? " · 列表序号 #" + originalProbe.listPosition :
                      originalProbe.rank != null ? " · 历史序号 #" + originalProbe.rank : ""}
                    {" · "}列表序号本身不计入推荐
                  </p>}
                  <p className="mt-0.5 text-[11px] text-[var(--ink-3)]">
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
                          ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                          : "border-[var(--border-strong)] bg-[var(--bg)] text-[var(--ink-2)]"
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
                    className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs outline-none focus:border-[var(--accent)]"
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
                    className="flex h-8 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-medium text-white"
                  >
                    {reviewSaved ? <Check className="h-3.5 w-3.5" strokeWidth={1.75} /> : null}
                    <span>{reviewSaved ? "已记录" : "保存核验"}</span>
                  </button>
                </div>
              </div>

              {selectedProbe.citations.length > 0 && (
                <div>
                  <div className="mb-2 font-medium text-[var(--ink-1)]">来源链接</div>
                  <div className="space-y-1.5">
                    {selectedProbe.citations.map((url) => (
                      <div
                        key={url}
                        className="truncate rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[11px] text-[var(--accent)]"
                      >
                        {selectedProbe.providerCitations?.includes(url) ? "服务商引用" : "回答中的网址"} · {url}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border)] bg-[var(--panel-2)] px-6 py-3.5">
              <button
                onClick={() => {
                  setSelectedProbeId(null); if(progress)router.push(progress.href);
                }}
                className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
              >
                {progress?.label} →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Keyword Import Modal (Smart Doc/Excel/5118/Open-Source OR Quick CSV/TXT) */}
      {importOpen && brand && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-lg)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                  批量导入监测词表（Excel / Word / 5118 / CSV / 开源拓词）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  按产品品类或品牌所属区自动梳理分解，或快速粘贴现成问句 CSV 直接入题库。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setImportMode("smart")}
                    className={`h-7 rounded-md px-2.5 font-medium ${
                      importMode === "smart"
                        ? "bg-[var(--accent)] text-white"
                        : "text-[var(--ink-2)]"
                    }`}
                  >
                    智能文档/表格分解 & 拓词
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode("quick")}
                    className={`h-7 rounded-md px-2.5 font-medium ${
                      importMode === "quick"
                        ? "bg-[var(--accent)] text-white"
                        : "text-[var(--ink-2)]"
                    }`}
                  >
                    快速粘贴 CSV/TXT
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)]"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {importMode === "smart" ? (
                <KeywordZoneImporter
                  brand={brand}
                  onClose={() => setImportOpen(false)}
                  onCommitted={(summary) => {
                    setProbeError(
                      `已向「${summary.scopeName}」入库 ${summary.addedCount} 条分解词，并同步 ${summary.syncedPrompts} 道场景问法至监测题库。`
                    );
                  }}
                />
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => csvInputRef.current?.click()}
                      className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
                    >
                      <Upload className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.5} />
                      <span>选择 CSV / TXT 文件</span>
                    </button>
                    <input
                      ref={csvInputRef}
                      type="file"
                      accept=".csv,.tsv,.txt"
                      onChange={handleCsvUpload}
                      className="hidden"
                    />
                    <span className="text-[11px] text-[var(--ink-3)]">或直接在下方粘贴每行一个问句/词表</span>
                  </div>

                  <textarea
                    rows={6}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder={"核心词,长尾词,场景词,提问原文,状态\n门店推广,餐饮门店短视频推广,小餐馆,餐馆咋引流,候选"}
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 font-mono text-xs outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                  />

                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={activateImports}
                      onChange={(e) => setActivateImports(e.target.checked)}
                    />
                    立即启用新增问句（标为候选或需上文的问句除外）
                  </label>
                  {importPreview.length > 0 && (
                    <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3 text-xs">
                      <div className="font-medium text-[var(--ink-1)]">
                        已识别 {importPreview.length} 条去重问句，{importPreview.filter(item=>questionForm(item.text).followUp).length} 条需上文（预览前 6 条）
                      </div>
                      {importPreview.slice(0, 6).map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between text-[11px]">
                          <span className="truncate text-[var(--ink-1)]">{item.text}</span>
                          <span className="ml-2 shrink-0 text-[var(--accent)]">
                            {item.tier} · {item.intent} {questionForm(item.text).tags.join(" · ")}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setImportOpen(false)}
                      className="h-9 rounded-lg border border-[var(--border-strong)] px-4 text-xs text-[var(--ink-2)]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={importPreview.length === 0}
                      onClick={handleConfirmImport}
                      className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white disabled:opacity-40"
                    >
                      导入 {importPreview.length} 条至监测题库
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </GeoShell>
  );
}
