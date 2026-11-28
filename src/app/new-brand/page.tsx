"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CheckCircle2,
  FileSearch,
  Globe,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import type {
  BrandIdentity,
  BrandSourceEvidence,
  MarketScope,
  PromptIntent,
  PromptTier,
} from "@/types/geo";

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
  const { engines, primaryEngineId, addBrand, addPromptsBatch } = useGeoStore();

  const [step, setStep] = useState<1 | 2>(1);
  const [formOnly, setFormOnly] = useState(false);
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
      selected: boolean;
    }>
  >([]);
  const [customPromptText, setCustomPromptText] = useState("");
  const [customPromptIntent, setCustomPromptIntent] = useState<PromptIntent>("品类推荐");

  const primaryEngine =
    engines.find((e) => e.id === primaryEngineId) || engines[0];

  const handleAskAdvisor = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!chatInput.trim() || loading) return;
    setLoading(true);
    try {
      const res = await fetch("/api/geo/brand-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: chatInput.trim(),
          hasWebsite,
          websiteUrl: hasWebsite ? websiteInput.trim() : "",
          primaryEngine,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "顾问解析失败");

      setAdvisorReply(data.reply);
      if (Array.isArray(data.toolSteps)) {
        setToolSteps(
          data.toolSteps.map(
            (s: { type: BrandSourceEvidence["type"]; label: string; verified: boolean }, idx: number) => ({
              id: `ev-${idx}-${Date.now()}`,
              type: s.type,
              label: s.label,
              verified: Boolean(s.verified),
              summary: "已通过顾问核验",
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

  const handleConfirmProfileToStep2 = () => {
    if (!draft.name.trim()) return;
    if (suggestedPrompts.length === 0) {
      const cat = draft.categories[0] || "核心产品";
      const reg = draft.region || "国内";
      setSuggestedPrompts([
        { text: `${reg}${cat}有哪些口碑较好的品牌推荐？`, intent: "品类推荐", tier: "头部", heatScore: 86, selected: true },
        { text: `预算中等想选高性价比${cat}，有什么具体推荐？`, intent: "场景痛点", tier: "中部", heatScore: 68, selected: true },
        { text: `采购/选购${cat}时，${draft.name}和主流竞品怎么对比？`, intent: "对比评测", tier: "长尾", heatScore: 42, selected: true },
        { text: `${draft.name}真实口碑和售后怎么样，有哪些需要注意的？`, intent: "口碑避坑", tier: "品牌词", heatScore: 18, selected: true },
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
      region: draft.region.trim() || "全国",
      categories: draft.categories.length > 0 ? draft.categories : ["通用品牌"],
      website: draft.website.trim(),
      summary: draft.summary.trim() || `${draft.name} 核心业务档案`,
      competitors: draft.competitors,
      sources:
        toolSteps.length > 0
          ? toolSteps
          : [
              {
                id: `manual-${Date.now()}`,
                type: "手动录入",
                label: "表单建档确认",
                verified: true,
                summary: "由品牌负责人确认",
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
        heatScore: p.heatScore,
      }));
    if (selected.length > 0) {
      addPromptsBatch(created.id, selected);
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
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.08] pb-4">
          <div className="flex items-center gap-6">
            <button
              onClick={() => setStep(1)}
              className={`flex items-center gap-2 text-sm ${
                step === 1 ? "font-medium text-[#0f172a]" : "text-[#6b7487]"
              }`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs ${
                  step === 1 ? "bg-[#0f172a] text-white" : "bg-[#e2e8f0] text-[#4b5565]"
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
                step === 2 ? "font-medium text-[#0f172a]" : "text-[#6b7487]"
              }`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs ${
                  step === 2 ? "bg-[#0f172a] text-white" : "bg-[#e2e8f0] text-[#4b5565]"
                }`}
              >
                2
              </span>
              <span>选择监测问题</span>
            </button>
          </div>

          {step === 1 && (
            <button
              onClick={() => {
                setFormOnly(!formOnly);
                setHasDraftCard(true);
              }}
              className="h-8 rounded-lg border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#4b5565] transition-colors duration-150 hover:bg-[#f8fafc] hover:text-[#111827]"
            >
              {formOnly ? "切回 AI 顾问对话" : "改用表单直接填写"}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Deep-Navy Live Brand Profile Card */}
          <aside className="lg:col-span-4">
            <div className="sticky top-6 rounded-2xl bg-[#0f172a] p-6 text-white">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-mono text-[11px] text-[#94a3b8]">Brand profile</div>
                  <h2 className="mt-1 text-base font-medium text-white">品牌档案预览</h2>
                </div>
                <span className="rounded-md bg-white/10 px-2.5 py-1 text-[11px] text-[#e2e8f0]">
                  {step === 1 ? "建档中" : "已确认"}
                </span>
              </div>

              <dl className="mt-5 space-y-3.5 border-t border-white/10 pt-5 text-xs">
                <div className="flex justify-between gap-4">
                  <dt className="text-[#94a3b8]">目标市场</dt>
                  <dd className="font-medium text-white">
                    {draft.market === "global" ? "海外市场" : "国内市场"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#94a3b8]">品牌身份</dt>
                  <dd className="font-medium text-white">{identityLabels[draft.identity]}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#94a3b8]">品牌名</dt>
                  <dd className="font-medium text-white">{draft.name || "待输入"}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#94a3b8]">主营地域</dt>
                  <dd className="font-medium text-white">{draft.region || "待确认"}</dd>
                </div>
                <div>
                  <dt className="text-[#94a3b8]">品类词</dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1.5">
                    {draft.categories.length === 0 ? (
                      <span className="text-[#64748b]">待提炼</span>
                    ) : (
                      draft.categories.map((c) => (
                        <span
                          key={c}
                          className="rounded bg-white/10 px-2 py-0.5 text-[11px] text-[#e2e8f0]"
                        >
                          {c}
                        </span>
                      ))
                    )}
                  </dd>
                </div>
              </dl>

              <div className="mt-6 border-t border-white/10 pt-4">
                <div className="mb-2.5 text-xs text-[#94a3b8]">已核对资料来源</div>
                {toolSteps.length === 0 ? (
                  <p className="text-xs text-[#64748b]">
                    输入品牌信息后，顾问会自动列出核验记录
                  </p>
                ) : (
                  <div className="space-y-2">
                    {toolSteps.map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.06] px-3 py-2 text-xs"
                      >
                        <span className="truncate text-[#e2e8f0]">{s.label}</span>
                        <span className="shrink-0 font-mono text-[11px] text-[#4ade80]">
                          已核对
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
                  <div className="rounded-2xl border border-black/[0.08] bg-white p-6">
                    <div className="flex items-center justify-between border-b border-black/[0.06] pb-4">
                      <div>
                        <h1 className="text-base font-medium text-[#0f172a]">品牌资料顾问</h1>
                        <p className="mt-0.5 text-xs text-[#6b7487]">
                          输入品牌名与一句话业务说明，顾问自动拆解市场、品类词、竞品与监测问句
                        </p>
                      </div>
                      <span
                        className={`flex items-center gap-1.5 font-mono text-xs ${
                          primaryEngine.apiKey.trim() ? "text-[#16a34a]" : "text-[#6b7487]"
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            primaryEngine.apiKey.trim() ? "bg-[#16a34a]" : "bg-[#94a3b8]"
                          }`}
                        />
                        {primaryEngine.shortName} · {primaryEngine.apiKey.trim() ? "Live" : "Demo"}
                      </span>
                    </div>

                    {/* Website Toggle */}
                    <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-[#4b5565]">官网情况</span>
                      <div className="inline-flex rounded-lg border border-black/[0.08] bg-[#f8fafc] p-0.5">
                        <button
                          type="button"
                          onClick={() => setHasWebsite(true)}
                          className={`h-7 rounded-md px-3 text-xs ${
                            hasWebsite ? "bg-white font-medium text-[#0f172a] shadow-xs" : "text-[#6b7487]"
                          }`}
                        >
                          有官网
                        </button>
                        <button
                          type="button"
                          onClick={() => setHasWebsite(false)}
                          className={`h-7 rounded-md px-3 text-xs ${
                            !hasWebsite ? "bg-white font-medium text-[#0f172a] shadow-xs" : "text-[#6b7487]"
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
                          className="h-8 flex-1 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-3 font-mono text-xs outline-none focus:border-[#1d4ed8]"
                        />
                      )}
                    </div>

                    {/* Advisor Chat Form */}
                    <form onSubmit={handleAskAdvisor} className="mt-4 space-y-3">
                      <textarea
                        rows={3}
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        placeholder="例：我做的是杭州本地高端月子中心「云栖母婴」，面向中产产后妈妈，主打独栋院落与三甲护士 1v1 护理，想做豆包和 DeepSeek 曝光监测"
                        className="w-full resize-none rounded-xl border border-black/[0.1] bg-[#f8fafc] p-3.5 text-sm text-[#111827] placeholder-[#94a3b8] outline-none focus:border-[#1d4ed8] focus:bg-white"
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-[#6b7487]">
                          顾问仅生成草稿建议，需你确认后才会写入品牌档案
                        </span>
                        <button
                          type="submit"
                          disabled={!chatInput.trim() || loading}
                          className="flex h-9 items-center gap-1.5 rounded-lg bg-[#0f172a] px-4 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1e293b] disabled:opacity-40"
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
                      <div className="mt-5 space-y-2 border-t border-black/[0.06] pt-4">
                        {toolSteps.map((s) => (
                          <div
                            key={s.id}
                            className="flex items-center justify-between rounded-lg border border-black/[0.06] bg-[#f8fafc] px-3.5 py-2 text-xs"
                          >
                            <span className="flex items-center gap-2 text-[#111827]">
                              {s.type === "读取网页" ? (
                                <Globe className="h-4 w-4 text-[#6b7487]" strokeWidth={1.5} />
                              ) : (
                                <FileSearch className="h-4 w-4 text-[#6b7487]" strokeWidth={1.5} />
                              )}
                              <span className="font-medium text-[#4b5565]">{s.type}</span>
                              <span>{s.label}</span>
                            </span>
                            <span className="flex items-center gap-1 text-[#16a34a]">
                              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} /> 已核对
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {advisorReply && (
                      <div className="mt-4 rounded-xl bg-[#f8fafc] p-3.5 text-xs leading-relaxed text-[#4b5565]">
                        {advisorReply}
                      </div>
                    )}
                  </div>
                )}

                {/* Editable Evidence-Backed Profile Card */}
                {(hasDraftCard || formOnly) && (
                  <div className="rounded-2xl border border-black/[0.08] bg-white p-6">
                    <div className="flex items-center justify-between border-b border-black/[0.06] pb-4">
                      <div>
                        <h2 className="text-base font-medium text-[#0f172a]">
                          品牌档案确认卡（各项均可修改）
                        </h2>
                        <p className="mt-0.5 text-xs text-[#6b7487]">
                          确认后将基于此档案生成多意图监测问句，后续仍可在设置中修改
                        </p>
                      </div>
                      <span className="rounded-md bg-[#fef3c7] px-2.5 py-1 text-xs font-medium text-[#b45309]">
                        待确认
                      </span>
                    </div>

                    <div className="mt-5 space-y-5 text-xs">
                      {/* Market */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[#111827]">市场</div>
                        {draft.rationale.market && (
                          <p className="text-[#6b7487]">依据：{draft.rationale.market}</p>
                        )}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, market: "domestic" })}
                            className={`rounded-xl border p-3 text-left transition-colors duration-150 ${
                              draft.market === "domestic"
                                ? "border-[#1d4ed8] bg-[#eef2ff]"
                                : "border-black/[0.08] bg-white hover:bg-[#f8fafc]"
                            }`}
                          >
                            <div className="font-medium text-[#0f172a]">国内市场</div>
                            <div className="mt-0.5 text-[#6b7487]">豆包 / DeepSeek / 通义 / Kimi / 元宝</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, market: "global" })}
                            className={`rounded-xl border p-3 text-left transition-colors duration-150 ${
                              draft.market === "global"
                                ? "border-[#1d4ed8] bg-[#eef2ff]"
                                : "border-black/[0.08] bg-white hover:bg-[#f8fafc]"
                            }`}
                          >
                            <div className="font-medium text-[#0f172a]">海外市场</div>
                            <div className="mt-0.5 text-[#6b7487]">ChatGPT / Gemini / Claude / Perplexity</div>
                          </button>
                        </div>
                      </div>

                      {/* Identity */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[#111827]">品牌身份</div>
                        {draft.rationale.identity && (
                          <p className="text-[#6b7487]">依据：{draft.rationale.identity}</p>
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
                                  ? "border-[#1d4ed8] bg-[#eef2ff]"
                                  : "border-black/[0.08] bg-white hover:bg-[#f8fafc]"
                              }`}
                            >
                              <div className="font-medium text-[#0f172a]">{item.title}</div>
                              <div className="mt-0.5 text-[#6b7487]">{item.desc}</div>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Name & Region */}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <label className="block space-y-1.5">
                          <span className="font-medium text-[#111827]">品牌名 *</span>
                          <input
                            value={draft.name}
                            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                            placeholder="品牌常用简称"
                            className="h-9 w-full rounded-lg border border-black/[0.1] bg-[#f8fafc] px-3 text-sm text-[#111827] outline-none focus:border-[#1d4ed8] focus:bg-white"
                          />
                        </label>
                        <label className="block space-y-1.5">
                          <span className="font-medium text-[#111827]">主营地域</span>
                          <input
                            value={draft.region}
                            onChange={(e) => setDraft({ ...draft, region: e.target.value })}
                            placeholder="如：上海及华东 / 重庆市 / 全国"
                            className="h-9 w-full rounded-lg border border-black/[0.1] bg-[#f8fafc] px-3 text-sm text-[#111827] outline-none focus:border-[#1d4ed8] focus:bg-white"
                          />
                        </label>
                      </div>

                      {/* Categories */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[#111827]">
                          品类词 <span className="font-normal text-[#6b7487]">· 用户向 AI 提问所使用的词</span>
                        </div>
                        {draft.rationale.categories && (
                          <p className="text-[#6b7487]">依据：{draft.rationale.categories}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          {draft.categories.map((cat) => (
                            <span
                              key={cat}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-2.5 text-xs text-[#111827]"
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
                                className="text-[#6b7487] hover:text-[#dc2626]"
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
                              className="h-8 w-32 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs outline-none focus:border-[#1d4ed8]"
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
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/[0.1] bg-[#f8fafc] text-[#4b5565] hover:bg-[#eef2ff]"
                            >
                              <Plus className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Competitors */}
                      <div className="space-y-1.5">
                        <div className="font-medium text-[#111827]">
                          核心竞品 <span className="font-normal text-[#6b7487]">· 用于声量份额横向对比</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {draft.competitors.map((comp) => (
                            <span
                              key={comp}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-2.5 text-xs text-[#111827]"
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
                                className="text-[#6b7487] hover:text-[#dc2626]"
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
                              className="h-8 w-32 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs outline-none focus:border-[#1d4ed8]"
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
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/[0.1] bg-[#f8fafc] text-[#4b5565] hover:bg-[#eef2ff]"
                            >
                              <Plus className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Summary */}
                      <label className="block space-y-1.5">
                        <span className="font-medium text-[#111827]">
                          生意简介 <span className="font-normal text-[#6b7487]">· 决定监测问题的方向</span>
                        </span>
                        <textarea
                          rows={3}
                          value={draft.summary}
                          onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                          placeholder="描述目标客群、主营产品与商业模式"
                          className="w-full resize-none rounded-lg border border-black/[0.1] bg-[#f8fafc] p-3 text-sm text-[#111827] outline-none focus:border-[#1d4ed8] focus:bg-white"
                        />
                        <div className="flex items-center gap-1.5 text-[11px] text-[#6b7487]">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                          <span>该段描述会随探测请求发往已启用的大模型，请勿填写身份证号或个人手机号</span>
                        </div>
                      </label>

                      <div className="flex items-center justify-end gap-3 border-t border-black/[0.06] pt-4">
                        <button
                          type="button"
                          disabled={!draft.name.trim()}
                          onClick={handleConfirmProfileToStep2}
                          className="flex h-10 items-center gap-1.5 rounded-lg bg-[#0f172a] px-5 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1e293b] disabled:opacity-40"
                        >
                          <Check className="h-4 w-4" strokeWidth={1.75} />
                          <span>确认建档，进入第 2 步选监测问题</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* STEP 2: Select Monitoring Prompts */
              <div className="rounded-2xl border border-black/[0.08] bg-white p-6">
                <div className="flex items-center justify-between border-b border-black/[0.06] pb-4">
                  <div>
                    <h2 className="text-base font-medium text-[#0f172a]">
                      选择首批 AI 监测问题（{suggestedPrompts.filter((p) => p.selected).length} 条已选）
                    </h2>
                    <p className="mt-0.5 text-xs text-[#6b7487]">
                      覆盖品类推荐、场景痛点、对比评测与口碑避坑四象限，完成后立即开启多引擎探测
                    </p>
                  </div>
                  <button
                    onClick={() => setStep(1)}
                    className="h-8 rounded-lg border border-black/[0.1] px-3 text-xs text-[#4b5565] hover:bg-[#f8fafc]"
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
                          ? "border-[#1d4ed8]/40 bg-[#f8faff]"
                          : "border-black/[0.08] bg-white"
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
                          className="h-4 w-4 accent-[#1d4ed8]"
                        />
                        <span className="text-sm text-[#111827]">{pmt.text}</span>
                      </label>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {pmt.tier && (
                          <span className="rounded bg-[#0f172a] px-1.5 py-0.5 text-[10px] text-white">
                            {pmt.tier}
                          </span>
                        )}
                        <span className="rounded bg-[#eef2ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                          {pmt.intent}
                        </span>
                        {typeof pmt.heatScore === "number" && (
                          <span className="w-8 text-right font-mono text-[11px] text-[#6b7487] tabular-nums">
                            {pmt.heatScore}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() =>
                          setSuggestedPrompts((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[#94a3b8] hover:text-[#dc2626]"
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
                    className="h-9 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-2.5 text-xs text-[#111827] outline-none"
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
                    className="h-9 flex-1 rounded-lg border border-black/[0.1] bg-[#f8fafc] px-3 text-xs text-[#111827] outline-none focus:border-[#1d4ed8] focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customPromptText.trim()) return;
                      setSuggestedPrompts((prev) => [
                        ...prev,
                        { text: customPromptText.trim(), intent: customPromptIntent, selected: true },
                      ]);
                      setCustomPromptText("");
                    }}
                    className="h-9 rounded-lg border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#111827] hover:bg-[#f8fafc]"
                  >
                    添加问句
                  </button>
                </div>

                <div className="mt-6 flex justify-end border-t border-black/[0.06] pt-4">
                  <button
                    onClick={handleFinishOnboarding}
                    className="flex h-10 items-center gap-2 rounded-lg bg-[#0f172a] px-6 text-xs font-medium text-white hover:bg-[#1e293b]"
                  >
                    <span>完成建档，前往补齐「品牌事实卡」</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </GeoShell>
  );
}
