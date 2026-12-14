"use client";

import { productFetch } from "@/lib/business/client";
import { readUsageJson } from "@/lib/geo/usageLedger";
import { safeLink } from "@/lib/geo/sourceLinks";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CheckCircle2,
  FileSearch,
  FileSpreadsheet,
  Globe,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { BrandIntakeTemplatePanel } from "@/components/brands/BrandIntakeTemplatePanel";
import { decomposeKeywordsRuleBased } from "@/lib/geo/keywordDecomposer";
import type { ParsedBrandIntake } from "@/lib/geo/brandIntakeTemplate";
import { useGeoStore } from "@/store/useGeoStore";
import { isEngineConfigured, usesProviderOrigin } from "@/data/engines";
import type {
  BrandArchive,
  BrandFactCard,
  BrandIdentity,
  BrandSourceEvidence,
  MarketScope,
  MonitorPrompt,
  PromptIntent,
  PromptTier,
} from "@/types/geo";
import { ScopeDot } from "@/components/ui/ScopeMark";

interface DraftProfile {
  name: string;
  aliases: string[];
  market: MarketScope;
  identity: BrandIdentity;
  region: string;
  categories: string[];
  website: string;
  summary: string;
  competitors: string[];
  rationale: {
    market?: string;
    identity?: string;
    region?: string;
    categories?: string;
  };
}

const EMPTY_DRAFT: DraftProfile = {
  name: "",
  aliases: [],
  market: "domestic",
  identity: "brand_owner",
  region: "",
  categories: [],
  website: "",
  summary: "",
  competitors: [],
  rationale: {},
};

export default function NewBrandPage() {
  const router = useRouter();
  const {
    engines,
    envConfiguredIds,
    primaryEngineId,
    integrations,
    addBrand,
    addPromptsBatch,
    addKeywordAssetsBatch,
    syncKeywordAssetsToFlyGeo,
  } = useGeoStore();

  const [step, setStep] = useState<1 | 2>(1);
  const [formOnly, setFormOnly] = useState(false);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [importedFactCard, setImportedFactCard] = useState<BrandFactCard | undefined>(undefined);
  const [importedArchive, setImportedArchive] = useState<BrandArchive | undefined>(undefined);
  const [importedKeywords, setImportedKeywords] = useState<string[]>([]);
  const [hasWebsite, setHasWebsite] = useState(false);
  const [websiteInput, setWebsiteInput] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [advisorReply, setAdvisorReply] = useState<string | null>(null);
  const [toolSteps, setToolSteps] = useState<BrandSourceEvidence[]>([]);
  const [draft, setDraft] = useState<DraftProfile>(EMPTY_DRAFT);
  const [hasDraftCard, setHasDraftCard] = useState(false);
  const [newCatInput, setNewCatInput] = useState("");
  const [newCompInput, setNewCompInput] = useState("");

  // Step 2: Suggested & custom monitoring prompts
  const [suggestedPrompts, setSuggestedPrompts] = useState<
    Array<{
      text: string;
      intent: PromptIntent;
      tier?: PromptTier;
      heatScore?: number;
      coreKeyword?: string;
      longTailKeyword?: string;
      origin?: MonitorPrompt["origin"];
      selected: boolean;
    }>
  >([]);
  const [customPromptText, setCustomPromptText] = useState("");
  const [customPromptIntent, setCustomPromptIntent] = useState<PromptIntent>("品类推荐");

  const primaryEngine =
    engines.find((e) => e.id === primaryEngineId) || engines[0];
  const deepseekEngine = engines.find((e) => e.id === "deepseek" && usesProviderOrigin(e));

  const handleAskAdvisor = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!chatInput.trim() || loading) return;
    setLoading(true);
    try {
      const res = await productFetch("/api/geo/brand-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: chatInput.trim(),
          hasWebsite,
          websiteUrl: hasWebsite ? websiteInput.trim() : "",
          primaryEngine,
          deepseekApiKey: deepseekEngine?.apiKey || "",
          integrations,
        }),
      });
      const data = await readUsageJson(res);
      if (!res.ok) throw new Error(data.error || "顾问解析失败");

      setAdvisorReply(data.reply);
      if (Array.isArray(data.toolSteps)) {
        setToolSteps(
          data.toolSteps.map(
            (
              s: {
                type: BrandSourceEvidence["type"];
                label: string;
                domain?: string;
                url?: string;
                summary?: string;
                verified: boolean;
              },
              idx: number
            ) => ({
              id: `ev-${idx}-${Date.now()}`,
              type: s.type,
              label: s.label,
              domain: s.domain,
              url: s.url,
              verified: Boolean(s.verified),
              summary: s.summary || "",
            })
          )
        );
      }
      if (data.profile) {
        setDraft({
          name: data.profile.name || "",
          aliases: data.profile.aliases || [],
          market: data.profile.market === "global" ? "global" : "domestic",
          identity: data.profile.identity || "brand_owner",
          region: data.profile.region || "",
          categories: data.profile.categories || [],
          website: data.profile.website || "",
          summary: data.profile.summary || "",
          competitors: data.profile.competitors || [],
          rationale: data.profile.rationale || {},
        });
        setHasDraftCard(true);
      }
      if (Array.isArray(data.suggestedPrompts)) {
        setSuggestedPrompts(
          data.suggestedPrompts.map(
            (p: { text: string; intent: PromptIntent; tier?: PromptTier; heatScore?: number }) => ({
              ...p,
              origin: data.providerMode === "live" ? "ai" : "template",
              tier: p.tier || "中部",
              heatScore: typeof p.heatScore === "number" ? p.heatScore : 60,
              selected: true,
            })
          )
        );
      }
      setChatInput("");
    } catch (err) {
      setAdvisorReply(err instanceof Error ? err.message : "请求失败");
    } finally {
      setLoading(false);
    }
  };

  const dealerNeedsRegion = draft.identity === "dealer" && !draft.region.trim();

  const handleResetOnboarding = () => {
    setStep(1);
    setChatInput("");
    setWebsiteInput("");
    setHasWebsite(false);
    setAdvisorReply(null);
    setToolSteps([]);
    setDraft(EMPTY_DRAFT);
    setHasDraftCard(false);
    setSuggestedPrompts([]);
    setNewCatInput("");
    setNewCompInput("");
    setImportedFactCard(undefined);
    setImportedArchive(undefined);
    setImportedKeywords([]);
  };

  const handleApplyIntakeDraft = (intake: ParsedBrandIntake, fileName: string) => {
    setDraft({
      name: intake.profile.name,
      aliases: intake.profile.aliases,
      market: intake.profile.market,
      identity: intake.profile.identity,
      region: intake.profile.region,
      categories: intake.profile.categories,
      website: intake.profile.website,
      summary: intake.profile.summary,
      competitors: intake.profile.competitors,
      rationale: {
        market: "由企业建档模板读取",
        identity: "由企业建档模板读取",
        region: intake.profile.region ? "由企业建档模板读取" : undefined,
        categories: intake.profile.categories.length ? "由企业建档模板读取" : undefined,
      },
    });
    setImportedFactCard(intake.factCard);
    setImportedArchive(intake.archive);
    setImportedKeywords(intake.keywords);
    setToolSteps([
      {
        id: `intake-${Date.now()}`,
        type: "手动录入",
        label: `企业建档资料表：${fileName}`,
        verified: false,
        summary: `从「${fileName}」自动读取 ${intake.matchedFieldCount} 项企业资料（含事实卡、${intake.archive.products.length} 个产品、${intake.archive.faqs.length} 条 FAQ、${intake.archive.cases.length} 个案例）。`,
      },
    ]);
    if (intake.prompts.length > 0) {
      setSuggestedPrompts(
        intake.prompts.map((p) => ({
          ...p,
          origin: "import" as const,
          selected: true,
        }))
      );
    }
    setFormOnly(true);
    setHasDraftCard(true);
    setIntakeOpen(false);
    setAdvisorReply(`已从「${fileName}」自动读取品牌基础档案、权威事实卡及品牌档案 7 块，请在下方复核后确认建档。`);
  };

  const handleDirectCreateFromIntake = (intake: ParsedBrandIntake, fileName: string) => {
    const brandName = intake.profile.name.trim();
    if (!brandName) return;
    const created = addBrand({
      name: brandName,
      aliases: intake.profile.aliases,
      market: intake.profile.market,
      identity: intake.profile.identity,
      region: intake.profile.region,
      categories: intake.profile.categories,
      website: intake.profile.website,
      summary: intake.profile.summary,
      competitors: intake.profile.competitors,
      factCard: intake.factCard,
      archive: intake.archive,
      sources: [
        {
          id: `intake-${Date.now()}`,
          type: "手动录入",
          label: `企业建档资料表：${fileName}`,
          verified: false,
          summary: `从「${fileName}」一键导入建档（含事实卡、${intake.archive.products.length} 产品、${intake.archive.faqs.length} FAQ、${intake.archive.cases.length} 案例）。`,
        },
      ],
      rationale: {
        market: "由企业建档模板读取",
        identity: "由企业建档模板读取",
        region: intake.profile.region ? "由企业建档模板读取" : undefined,
        categories: intake.profile.categories.length ? "由企业建档模板读取" : undefined,
      },
    });

    if (intake.prompts.length > 0) {
      addPromptsBatch(
        created.id,
        intake.prompts.map((p) => ({
          ...p,
          origin: "import" as const,
          enabled: true,
        }))
      );
    }

    if (intake.keywords.length > 0) {
      const scopeName = intake.profile.categories[0] || brandName;
      const decomposed = decomposeKeywordsRuleBased({
        entries: intake.keywords.map((kw) => ({ rawTerm: kw })),
        brand: created,
        scopeType: intake.profile.categories[0] ? "category" : "brand",
        scopeName,
        sourceKind: "import_document",
        defaultSourceLabel: fileName,
      });
      if (decomposed.items.length > 0) {
        const batchRes = addKeywordAssetsBatch(created.id, decomposed.items, {
          scopeType: intake.profile.categories[0] ? "category" : "brand",
          scopeName,
          sourceKind: "import_document",
          fileName,
          totalRawCount: intake.keywords.length,
          decomposedCount: decomposed.items.length,
          processorMode: "rule",
        });
        syncKeywordAssetsToFlyGeo(created.id, batchRes.addedIds, {
          toPrompts: intake.prompts.length === 0,
          toPools: true,
          enablePrompts: true,
        });
      }
    }

    setIntakeOpen(false);
    router.push("/library");
  };

  const handleConfirmProfileToStep2 = () => {
    if (!draft.name.trim() || dealerNeedsRegion) return;
    if (suggestedPrompts.length === 0) {
      const cat = draft.categories[0] || "核心产品";
      const reg = draft.region || "国内";
      setSuggestedPrompts([
        { coreKeyword: cat, longTailKeyword: reg + cat + "品牌推荐", text: `${reg}${cat}有哪些口碑较好的品牌推荐？`, intent: "品类推荐", tier: "头部", heatScore: 86, selected: true },
        { coreKeyword: cat, longTailKeyword: "高性价比" + cat, text: `预算中等想选高性价比${cat}，有什么具体推荐？`, intent: "场景痛点", tier: "中部", heatScore: 68, selected: true },
        { coreKeyword: draft.name, longTailKeyword: draft.name + "同类产品比较", text: `采购/选购${cat}时，${draft.name}和主流竞品怎么对比？`, intent: "对比评测", tier: "长尾", heatScore: 42, selected: true },
        { coreKeyword: draft.name, longTailKeyword: draft.name + "售后与用户评价", text: `${draft.name}真实口碑和售后怎么样，有哪些需要注意的？`, intent: "口碑避坑", tier: "品牌词", heatScore: 18, selected: true },
      ]);
    }
    setStep(2);
  };

  const handleFinishOnboarding = () => {
    const created = addBrand({
      name: draft.name.trim(),
      aliases: draft.aliases,
      market: draft.market,
      identity: draft.identity,
      region: draft.region.trim(),
      categories: draft.categories,
      website: draft.website.trim(),
      summary: draft.summary.trim(),
      competitors: draft.competitors,
      factCard: importedFactCard,
      archive: importedArchive,
      sources:
        toolSteps.length > 0
          ? toolSteps
          : [
              {
                id: `manual-${Date.now()}`,
                type: "手动录入",
                label: "建档人提供的品牌资料",
                verified: false,
                summary: "由建档人录入，尚无外部资料核验。",
              },
            ],
      rationale: draft.rationale,
    });

    const selected = suggestedPrompts
      .filter((p) => p.selected)
      .map((p) => ({
        text: p.text,
        intent: p.intent,
        tier: p.tier,
        coreKeyword: p.coreKeyword,
        longTailKeyword: p.longTailKeyword,
        origin: p.origin || "template" as const,
        heatScore: p.heatScore,
      }));
    if (selected.length > 0) {
      addPromptsBatch(created.id, selected);
    }
    if (importedKeywords.length > 0) {
      const scopeName = created.categories[0] || created.name;
      const decomposed = decomposeKeywordsRuleBased({
        entries: importedKeywords.map((kw) => ({ rawTerm: kw })),
        brand: created,
        scopeType: created.categories[0] ? "category" : "brand",
        scopeName,
        sourceKind: "import_document",
        defaultSourceLabel: "企业建档资料表",
      });
      if (decomposed.items.length > 0) {
        const batchRes = addKeywordAssetsBatch(created.id, decomposed.items, {
          scopeType: created.categories[0] ? "category" : "brand",
          scopeName,
          sourceKind: "import_document",
          fileName: "企业建档资料表",
          totalRawCount: importedKeywords.length,
          decomposedCount: decomposed.items.length,
          processorMode: "rule",
        });
        syncKeywordAssetsToFlyGeo(created.id, batchRes.addedIds, {
          toPrompts: false,
          toPools: true,
        });
      }
    }
    router.push("/library");
  };

  const identityLabels: Record<BrandIdentity, string> = {
    brand_owner: "品牌方",
    dealer: "经销商 / 门店",
    service_provider: "服务商 / 机构",
  };

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1320px] px-6 py-6 lg:px-8">
        {/* Stepper Bar */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="flex items-center gap-6">
            <button
              onClick={() => setStep(1)}
              className={`flex items-center gap-2 text-sm ${
                step === 1 ? "font-medium text-[var(--ink-1)]" : "text-[var(--ink-3)]"
              }`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs ${
                  step === 1 ? "bg-[var(--accent)] text-white" : "bg-[var(--panel-3)] text-[var(--ink-2)]"
                }`}
              >
                1
              </span>
              <span>建立品牌档案</span>
            </button>
            <div className="h-px w-8 bg-black/[0.12]" />
            <button
              onClick={() => {
                if (draft.name.trim()) handleConfirmProfileToStep2();
              }}
              className={`flex items-center gap-2 text-sm ${
                step === 2 ? "font-medium text-[var(--ink-1)]" : "text-[var(--ink-3)]"
              }`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs ${
                  step === 2 ? "bg-[var(--accent)] text-white" : "bg-[var(--panel-3)] text-[var(--ink-2)]"
                }`}
              >
                2
              </span>
              <span>选择监测问题</span>
            </button>
          </div>

          {step === 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIntakeOpen(true)}
                className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>下载企业填报模板 / 一键导入建档</span>
              </button>
              <button
                type="button"
                onClick={handleResetOnboarding}
                title="重置建档对话与草稿"
                aria-label="重置建档对话与草稿"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] text-[var(--ink-3)] transition-colors duration-150 hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormOnly(!formOnly);
                  setHasDraftCard(true);
                }}
                className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs font-medium text-[var(--ink-2)] transition-colors duration-150 hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
              >
                {formOnly ? "切回 AI 顾问对话" : "改用表单直接填写"}
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Live Brand Profile Preview Card */}
          <aside className="order-last lg:order-first lg:col-span-4">
            <div className="fg-card sticky top-6 p-6">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-mono text-[11px] text-[var(--ink-3)]">Brand profile</div>
                  <h2 className="mt-1 text-base font-semibold text-[var(--ink-1)]">品牌档案预览</h2>
                </div>
                <span className="rounded-md bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]">
                  {step === 1 ? "建档中" : "已确认"}
                </span>
              </div>

              <dl className="mt-5 space-y-3.5 border-t border-[var(--border)] pt-5 text-xs">
                {[
                  {
                    label: "市场",
                    value: draft.market === "global" ? "海外市场" : "国内市场",
                    done: true,
                  },
                  {
                    label: "身份",
                    value: identityLabels[draft.identity],
                    done: true,
                  },
                  {
                    label: "品牌名",
                    value: draft.name || "待输入",
                    done: Boolean(draft.name.trim()),
                  },
                  {
                    label: "地域",
                    value: draft.region || "待确认",
                    done: Boolean(draft.region.trim()),
                  },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3">
                    <dt className="flex items-center gap-2 text-[var(--ink-3)]">
                      {row.done ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--up)]" strokeWidth={1.8} />
                      ) : (
                        <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--border-strong)]" />
                      )}
                      <span>{row.label}</span>
                    </dt>
                    <dd
                      className={`truncate font-medium ${
                        row.done ? "text-[var(--ink-1)]" : "text-[var(--ink-3)]"
                      }`}
                    >
                      {row.value}
                    </dd>
                  </div>
                ))}
                <div>
                  <dt className="flex items-center gap-2 text-[var(--ink-3)]">
                    {draft.categories.length > 0 ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--up)]" strokeWidth={1.8} />
                    ) : (
                      <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--border-strong)]" />
                    )}
                    <span>品类词</span>
                  </dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1.5 pl-5">
                    {draft.categories.length === 0 ? (
                      <span className="text-[var(--ink-3)]">待提炼</span>
                    ) : (
                      draft.categories.map((c) => (
                        <span
                          key={c}
                          className="rounded-md bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]"
                        >
                          {c}
                        </span>
                      ))
                    )}
                  </dd>
                </div>
              </dl>

              <div className="mt-6 border-t border-[var(--border)] pt-4">
                <div className="mb-2.5 text-xs font-medium text-[var(--ink-2)]">公开资料线索</div>
                {toolSteps.length === 0 ? (
                  <p className="text-xs text-[var(--ink-3)]">
                    暂无公开资料线索
                  </p>
                ) : (
                  <div className="space-y-2">
                    {toolSteps.map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[var(--panel-2)] px-3 py-2 text-xs"
                      >
                        {safeLink(s.url) ? (
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="truncate text-[var(--accent)] hover:underline"
                            title={s.url}
                          >
                            {s.label}
                          </a>
                        ) : (
                          <span className="truncate text-[var(--ink-1)]">{s.label}</span>
                        )}
                        <span className="shrink-0 text-[11px] text-[var(--ink-3)]">
                          {s.verified ? "已核对" : "待核验"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>

          {/* Right Main Onboarding Panel */}
          <div className="space-y-5 lg:col-span-8">
            {step === 1 ? (
              <>
                {!formOnly && (
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-6">
                    <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
                      <div>
                        <h1 className="text-base font-medium text-[var(--ink-1)]">品牌资料顾问</h1>
                        <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                          输入品牌名与一句话业务说明，顾问自动拆解市场、品类词、竞品与监测问句
                        </p>
                      </div>
                      <span
                        className={`flex items-center gap-1.5 font-mono text-xs ${
                          primaryEngine.apiKey.trim() ? "text-[var(--up)]" : "text-[var(--ink-3)]"
                        }`}
                      >
                        <ScopeDot live={Boolean(primaryEngine.apiKey.trim())} />
                        {primaryEngine.shortName} · {isEngineConfigured(primaryEngine, envConfiguredIds) ? "Live" : "Demo"}
                      </span>
                    </div>

                    {/* Website Toggle */}
                    <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-[var(--ink-2)]">官网情况</span>
                      <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-0.5">
                        <button
                          type="button"
                          onClick={() => setHasWebsite(true)}
                          className={`h-7 rounded-md px-3 text-xs ${
                            hasWebsite ? "bg-[var(--bg)] font-medium text-[var(--ink-1)] shadow-xs" : "text-[var(--ink-3)]"
                          }`}
                        >
                          有官网
                        </button>
                        <button
                          type="button"
                          onClick={() => setHasWebsite(false)}
                          className={`h-7 rounded-md px-3 text-xs ${
                            !hasWebsite ? "bg-[var(--bg)] font-medium text-[var(--ink-1)] shadow-xs" : "text-[var(--ink-3)]"
                          }`}
                        >
                          没有官网
                        </button>
                      </div>
                      {hasWebsite && (
                        <input
                          value={websiteInput}
                          onChange={(e) => setWebsiteInput(e.target.value)}
                          placeholder="https://example.com"
                          className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs outline-none focus:border-[var(--accent)]"
                        />
                      )}
                    </div>

                    {/* Advisor Chat Form */}
                    <form onSubmit={handleAskAdvisor} className="mt-4 space-y-3">
                      <textarea
                        rows={3}
                        aria-label="品牌名称和业务介绍" value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        placeholder="例：我做的是杭州本地高端月子中心「云栖母婴」，面向中产产后妈妈，主打独栋院落与三甲护士 1v1 护理，想做豆包和 DeepSeek 曝光监测"
                        className="w-full resize-none rounded-xl border border-[var(--border-strong)] bg-[var(--panel-2)] p-3.5 text-sm text-[var(--ink-1)] placeholder-[var(--ink-3)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-[var(--ink-3)]">
                          顾问仅生成草稿建议，需你确认后才会写入品牌档案
                        </span>
                        <button
                          type="submit"
                          disabled={!chatInput.trim() || loading}
                          className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-40"
                        >
                          {loading ? (
                            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                          ) : (
                            <Send className="h-3.5 w-3.5" strokeWidth={1.5} />
                          )}
                          <span>{loading ? "核验解析中" : "发送给顾问"}</span>
                        </button>
                      </div>
                    </form>

                    {/* Tool Steps + Advisor Reply */}
                    {toolSteps.length > 0 && (
                      <div className="mt-5 space-y-2 border-t border-[var(--border)] pt-4">
                        {toolSteps.map((s) => (
                          <div
                            key={s.id}
                            className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3.5 py-2 text-xs"
                          >
                            <span className="flex items-center gap-2 text-[var(--ink-1)]">
                              {s.type === "读取网页" ? (
                                <Globe className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.5} />
                              ) : (
                                <FileSearch className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.5} />
                              )}
                              <span className="font-medium text-[var(--ink-2)]">{s.type}</span>
                              <span>{s.label}</span>
                            </span>
                            <span className="flex items-center gap-1 text-[var(--ink-3)]">
                              {s.verified ? "已核对" : "待核验"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {advisorReply && (
                      <div className="mt-4 rounded-xl bg-[var(--panel-2)] p-3.5 text-xs leading-relaxed text-[var(--ink-2)]">
                        {advisorReply}
                      </div>
                    )}
                  </div>
                )}

                {/* Editable Evidence-Backed Profile Card */}
                {(hasDraftCard || formOnly) && (
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-6">
                    <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
                      <div>
                        <h2 className="text-base font-medium text-[var(--ink-1)]">
                          品牌档案确认卡（各项均可修改）
                        </h2>
                        <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                          确认后将基于此档案生成多意图监测问句，后续仍可在设置中修改
                        </p>
                      </div>
                      <span className="rounded-md bg-[var(--warn-soft)] px-2.5 py-1 text-xs font-medium text-[var(--warn)]">
                        待确认
                      </span>
                    </div>

                    <div className="mt-5 space-y-5 text-xs">
                      {/* Market */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[var(--ink-1)]">市场</div>
                        {draft.rationale.market && (
                          <p className="text-[var(--ink-3)]">依据：{draft.rationale.market}</p>
                        )}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, market: "domestic" })}
                            className={`rounded-xl border p-3 text-left transition-colors duration-150 ${
                              draft.market === "domestic"
                                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                                : "border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--panel-2)]"
                            }`}
                          >
                            <div className="font-medium text-[var(--ink-1)]">国内市场</div>
                            <div className="mt-0.5 text-[var(--ink-3)]">豆包 / DeepSeek / 通义 / Kimi / 元宝</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, market: "global" })}
                            className={`rounded-xl border p-3 text-left transition-colors duration-150 ${
                              draft.market === "global"
                                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                                : "border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--panel-2)]"
                            }`}
                          >
                            <div className="font-medium text-[var(--ink-1)]">海外市场</div>
                            <div className="mt-0.5 text-[var(--ink-3)]">ChatGPT / Gemini / Claude / Perplexity</div>
                          </button>
                        </div>
                      </div>

                      {/* Identity */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[var(--ink-1)]">品牌身份</div>
                        {draft.rationale.identity && (
                          <p className="text-[var(--ink-3)]">依据：{draft.rationale.identity}</p>
                        )}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                          {(
                            [
                              { id: "brand_owner", title: "品牌方", desc: "销售自有品牌" },
                              { id: "dealer", title: "经销商 / 门店", desc: "经销其他品牌" },
                              { id: "service_provider", title: "服务商 / 机构", desc: "提供专业服务" },
                            ] as const
                          ).map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setDraft({ ...draft, identity: item.id })}
                              className={`rounded-xl border p-3 text-left transition-colors duration-150 ${
                                draft.identity === item.id
                                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                                  : "border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--panel-2)]"
                              }`}
                            >
                              <div className="font-medium text-[var(--ink-1)]">{item.title}</div>
                              <div className="mt-0.5 text-[var(--ink-3)]">{item.desc}</div>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Name & Region */}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label className="block space-y-1.5">
                            <span className="font-medium text-[var(--ink-1)]">品牌名 *</span>
                            <input
                              value={draft.name}
                              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                              placeholder="品牌常用简称"
                              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-sm text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                            />
                          </label>
                          {draft.aliases.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                              <span>别名：{draft.aliases.join("、")}</span>
                              <button
                                type="button"
                                onClick={() => setDraft({ ...draft, aliases: [] })}
                                className="font-medium text-[var(--accent)] hover:underline"
                              >
                                清除
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <label className="block space-y-1.5">
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--ink-1)]">
                                主营地域
                                {draft.identity === "dealer" && (
                                  <span className="ml-1 font-normal text-[var(--down)]">
                                    · 经销商必填 *
                                  </span>
                                )}
                              </span>
                            </span>
                            <input
                              value={draft.region}
                              onChange={(e) => setDraft({ ...draft, region: e.target.value })}
                              placeholder="如：上海及华东 / 重庆市 / 全国"
                              className={`h-9 w-full rounded-lg border bg-[var(--panel-2)] px-3 text-sm text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)] ${
                                dealerNeedsRegion
                                  ? "border-[var(--down)]/60"
                                  : "border-[var(--border-strong)]"
                              }`}
                            />
                          </label>
                          {draft.rationale.region && (
                            <p className="text-[11px] text-[var(--ink-3)]">
                              依据：{draft.rationale.region}
                            </p>
                          )}
                          {dealerNeedsRegion && (
                            <p className="text-[11px] text-[var(--down)]">
                              经销商 / 门店身份需填写主营城市或区域，以便生成本地化监测问句
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Website (Optional) */}
                      <label className="block space-y-1.5">
                        <span className="font-medium text-[var(--ink-1)]">
                          官网 <span className="font-normal text-[var(--ink-3)]">· 选填</span>
                        </span>
                        <input
                          value={draft.website}
                          onChange={(e) => setDraft({ ...draft, website: e.target.value })}
                          placeholder="没有官网可留空，或填写 https://example.com"
                          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                        />
                      </label>

                      {/* Categories */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[var(--ink-1)]">
                          品类词 <span className="font-normal text-[var(--ink-3)]">· 用户向 AI 提问所使用的词</span>
                        </div>
                        {draft.rationale.categories && (
                          <p className="text-[var(--ink-3)]">依据：{draft.rationale.categories}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          {draft.categories.map((cat) => (
                            <span
                              key={cat}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)]"
                            >
                              <span>{cat}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    categories: draft.categories.filter((c) => c !== cat),
                                  })
                                }
                                className="text-[var(--ink-3)] hover:text-[var(--down)]"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </button>
                            </span>
                          ))}
                          <div className="flex items-center gap-1">
                            <input
                              value={newCatInput}
                              onChange={(e) => setNewCatInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && newCatInput.trim()) {
                                  e.preventDefault();
                                  setDraft({
                                    ...draft,
                                    categories: [...new Set([...draft.categories, newCatInput.trim()])],
                                  });
                                  setNewCatInput("");
                                }
                              }}
                              placeholder="添加品类词"
                              className="h-8 w-32 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs outline-none focus:border-[var(--accent)]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!newCatInput.trim()) return;
                                setDraft({
                                  ...draft,
                                  categories: [...new Set([...draft.categories, newCatInput.trim()])],
                                });
                                setNewCatInput("");
                              }}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] text-[var(--ink-2)] hover:bg-[var(--panel-2)]"
                            >
                              <Plus className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Competitors */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[var(--ink-1)]">
                          核心竞品 <span className="font-normal text-[var(--ink-3)]">· 用于声量份额横向对比</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {draft.competitors.map((comp) => (
                            <span
                              key={comp}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)]"
                            >
                              <span>{comp}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    competitors: draft.competitors.filter((c) => c !== comp),
                                  })
                                }
                                className="text-[var(--ink-3)] hover:text-[var(--down)]"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </button>
                            </span>
                          ))}
                          <div className="flex items-center gap-1">
                            <input
                              value={newCompInput}
                              onChange={(e) => setNewCompInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && newCompInput.trim()) {
                                  e.preventDefault();
                                  setDraft({
                                    ...draft,
                                    competitors: [...new Set([...draft.competitors, newCompInput.trim()])],
                                  });
                                  setNewCompInput("");
                                }
                              }}
                              placeholder="添加竞品"
                              className="h-8 w-32 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs outline-none focus:border-[var(--accent)]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!newCompInput.trim()) return;
                                setDraft({
                                  ...draft,
                                  competitors: [...new Set([...draft.competitors, newCompInput.trim()])],
                                });
                                setNewCompInput("");
                              }}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] text-[var(--ink-2)] hover:bg-[var(--panel-2)]"
                            >
                              <Plus className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Summary */}
                      <label className="block space-y-1.5">
                        <span className="font-medium text-[var(--ink-1)]">
                          生意简介 <span className="font-normal text-[var(--ink-3)]">· 决定监测问题的方向</span>
                        </span>
                        <textarea
                          rows={3}
                          value={draft.summary}
                          onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                          placeholder="描述目标客群、主营产品与商业模式"
                          className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 text-sm text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                        />
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                          <span>该段描述会随探测请求发往已启用的大模型，请勿填写身份证号或个人手机号</span>
                        </div>
                      </label>

                      <div className="flex flex-col items-end gap-2 border-t border-[var(--border)] pt-4">
                        <button
                          type="button"
                          disabled={!draft.name.trim() || dealerNeedsRegion}
                          onClick={handleConfirmProfileToStep2}
                          className="fg-btn-primary flex h-10 items-center gap-1.5 px-5 text-xs font-medium disabled:opacity-40"
                        >
                          <Check className="h-4 w-4" strokeWidth={1.75} />
                          <span>确认建档，进入第 2 步选监测问题</span>
                        </button>
                        <span className="text-[11px] text-[var(--ink-3)]">
                          确认后可在「品牌事实卡」中随时修改；顾问无权直接写入档案
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* STEP 2: Select Monitoring Prompts */
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-6">
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
                  <div>
                    <h2 className="text-base font-medium text-[var(--ink-1)]">
                      选择首批 AI 监测问题（{suggestedPrompts.filter((p) => p.selected).length} 条已选）
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                      覆盖品类推荐、场景痛点、对比评测与口碑避坑四象限，完成后立即开启多引擎探测
                    </p>
                  </div>
                  <button
                    onClick={() => setStep(1)}
                    className="h-8 rounded-lg border border-[var(--border-strong)] px-3 text-xs text-[var(--ink-2)] hover:bg-[var(--panel-2)]"
                  >
                    返回修改档案
                  </button>
                </div>

                <div className="mt-4 space-y-2.5">
                  {suggestedPrompts.map((pmt, idx) => (
                    <div
                      key={idx}
                      className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 transition-colors duration-150 ${
                        pmt.selected
                          ? "border-[var(--accent)]/40 bg-[var(--accent-soft)]"
                          : "border-[var(--border)] bg-[var(--bg)]"
                      }`}
                    >
                      <label className="flex flex-1 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          checked={pmt.selected}
                          onChange={() =>
                            setSuggestedPrompts((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, selected: !item.selected } : item
                              )
                            )
                          }
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <span className="text-sm text-[var(--ink-1)]">{pmt.text}</span>
                      </label>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {pmt.tier && (
                          <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[11px] text-white">
                            {pmt.tier}
                          </span>
                        )}
                        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                          {pmt.intent}
                        </span>
                        {typeof pmt.heatScore === "number" && (
                          <span className="w-8 text-right font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                            {pmt.heatScore}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() =>
                          setSuggestedPrompts((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[var(--ink-3)] hover:text-[var(--down)]"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Add custom prompt */}
                <div className="mt-4 flex flex-wrap gap-2">
                  <select
                    value={customPromptIntent}
                    onChange={(e) => setCustomPromptIntent(e.target.value as PromptIntent)}
                    className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
                  >
                    <option value="品类推荐">品类推荐</option>
                    <option value="场景痛点">场景痛点</option>
                    <option value="对比评测">对比评测</option>
                    <option value="口碑避坑">口碑避坑</option>
                  </select>
                  <input
                    value={customPromptText}
                    onChange={(e) => setCustomPromptText(e.target.value)}
                    placeholder="添加自定义消费者问句"
                    className="h-9 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customPromptText.trim()) return;
                      setSuggestedPrompts((prev) => [
                        ...prev,
                        { text: customPromptText.trim(), intent: customPromptIntent, selected: true, origin: "manual" },
                      ]);
                      setCustomPromptText("");
                    }}
                    className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3.5 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
                  >
                    添加问句
                  </button>
                </div>

                <div className="mt-6 flex justify-end border-t border-[var(--border)] pt-4">
                  <button
                    onClick={handleFinishOnboarding}
                    className="flex h-10 items-center gap-2 rounded-lg bg-[var(--accent)] px-6 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    <span>完成建档，前往补齐「品牌事实卡」</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {intakeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="企业资料填报模板与一键建档"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-lg)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink-1)]">
                  品牌 / 企业 GEO 建档资料模板（下载发客户 · 回传秒读）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  下载 Word / Excel / Markdown 标准模板发给品牌方填写，回传后一键读取基础档案、事实卡、产品/FAQ/案例与监测问法。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIntakeOpen(false)}
                aria-label="关闭窗口"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <BrandIntakeTemplatePanel
                mode="create"
                onLoadDraft={handleApplyIntakeDraft}
                onDirectCreate={handleDirectCreateFromIntake}
                onClose={() => setIntakeOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </GeoShell>
  );
}
