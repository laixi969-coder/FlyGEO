"use client";

import { hasNumberReference } from "@/lib/geo/factNumbers";
import { savedLocally } from "@/store/workspaceStorage";
import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import { scriptSafeJson } from "@/lib/geo/exportText";
import { FactRegister } from "@/components/brands/FactRegister";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, Copy, FileSpreadsheet, FileText, Loader2, PenLine, Plus, Trash2, X } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { BrandIntakeTemplatePanel } from "@/components/brands/BrandIntakeTemplatePanel";
import { KeywordZoneImporter, SCOPE_TYPE_META } from "@/components/keywords/KeywordZoneImporter";
import type { ParsedBrandIntake } from "@/lib/geo/brandIntakeTemplate";
import { decomposeKeywordsRuleBased } from "@/lib/geo/keywordDecomposer";
import { getBrandMeasurements } from "@/lib/geo/measurements";
import { competitorCandidates } from "@/lib/geo/analyzeAnswer";
import { questionKey } from "@/lib/geo/userQuestions";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandArchive, BrandFactCard, FactCardNumber, KeywordScopeType } from "@/types/geo";

function emptyArchive(): BrandArchive {
  return {
    legalEntity: "",
    products: [],
    faqs: [],
    people: [],
    credentials: [],
    cases: [],
  };
}

function emptyFactCard(): BrandFactCard {
  return {
    definition: "",
    advantages: "",
    suitableFor: "",
    notSuitableFor: "",
    keyNumbers: [],
    forbiddenWords: [],
    updatedAt: new Date().toISOString(),
  };
}

export default function LibraryPage() {
  const {
    brands,
    activeBrandId,
    probes,
    articles,
    engines,
    primaryEngineId,
    keywordAssets,
    updateBrand,
    updateFactCard,
    addPromptsBatch,
    addKeywordAssetsBatch,
    syncKeywordAssetsToFlyGeo,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = useMemo(() => getBrandMeasurements(probes, brand?.id, brand), [probes, brand]);
  const brandArticles = articles.filter((a) => a.brandId === brand?.id);
  const primaryEngine = engines.find((e) => e.id === primaryEngineId) || engines[0];

  const [tab, setTab] = useState<"fact-card" | "archive">("fact-card");
  const [card, setCard] = useState<BrandFactCard>(brand?.factCard || emptyFactCard());
  const [archive, setArchive] = useState<BrandArchive>(brand?.archive || emptyArchive());
  const [newProd, setNewProd] = useState({ name: "", targetCustomer: "", description: "" });
  const [newFaq, setNewFaq] = useState({ question: "", answer: "" });
  const [editingFaq, setEditingFaq] = useState<string | null>(null);
  const [aliasText, setAliasText] = useState("");
  const [categoryText, setCategoryText] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [newPerson, setNewPerson] = useState({ name: "", role: "", bio: "" });
  const [newCred, setNewCred] = useState({ title: "", validUntil: "2028-12" });
  const [newCase, setNewCase] = useState({ client: "", outcome: "" });
  const [newNum, setNewNum] = useState({
    label: "",
    value: "",
    source: "",
    asOf: "",
  });
  const [newForbidden, setNewForbidden] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState("");
  const [intakeModalOpen, setIntakeModalOpen] = useState(false);
  const [kwImportTarget, setKwImportTarget] = useState<{
    scopeType: KeywordScopeType;
    scopeName: string;
  } | null>(null);

  const keywordCountByScope = useMemo(() => {
    const map = new Map<string, number>();
    if (!brand) return map;
    for (const a of keywordAssets) {
      if (a.brandId !== brand.id) continue;
      const k = `${a.scopeType}::${questionKey(a.scopeName)}`;
      map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [keywordAssets, brand]);

  const countForScope = (scopeType: KeywordScopeType, scopeName: string) =>
    keywordCountByScope.get(`${scopeType}::${questionKey(scopeName)}`) || 0;

  useEffect(() => {
    setCard(brand?.factCard || emptyFactCard());
    setErrorMsg(null);
    setDraftNotice("");
  }, [brand?.id, brand?.factCard]);

  useEffect(() => {
    setArchive(brand?.archive || emptyArchive());
  }, [brand?.id, brand?.archive]);

  useEffect(() => {
    setAliasText((brand?.aliases || []).join("、"));
    setCategoryText((brand?.categories || []).join("、"));
  }, [brand?.id, brand?.aliases, brand?.categories]);

  useEffect(() => {
    setEditingFaq(null);
    setNewFaq({ question: "", answer: "" });
    setSourceText("");
  }, [brand?.id]);

  const discoveredCompetitors = useMemo(
    () => brand ? competitorCandidates(brand, brandProbes).map(c => c.name) : [],
    [brand, brandProbes],
  );

  const archiveBlockCount = useMemo(() => {
    if (!brand) return 0;
    let c = 0;
    if (brand.name && archive.legalEntity) c += 1;
    if (archive.products.length > 0) c += 1;
    if (archive.faqs.length > 0) c += 1;
    if (archive.people.length > 0) c += 1;
    if (archive.credentials.length > 0) c += 1;
    if (archive.cases.length > 0) c += 1;
    if (brand.competitors.length > 0) c += 1;
    return c;
  }, [brand, archive]);

  // 5-item Fact Card completion count (0/5)
  const factCompletion = useMemo(() => {
    let count = 0;
    if (card.definition.trim()) count += 1;
    if (card.keyNumbers.length > 0) count += 1;
    if (card.suitableFor.trim()) count += 1;
    if (card.notSuitableFor.trim()) count += 1;
    if (card.forbiddenWords.length > 0) count += 1;
    return count;
  }, [card]);

  const knowledgePercent = useMemo(() => {
    if (!brand) return 0;
    const factPart = (factCompletion / 5) * 55;
    const profilePart =
      ((brand.name ? 1 : 0) +
        (brand.categories.length > 0 ? 1 : 0) +
        (brand.competitors.length > 0 ? 1 : 0) +
        (brand.summary ? 1 : 0)) /
      4 *
      25;
    const sourcePart = Math.min(1, brand.sources.filter((source) => source.verified).length / 2) * 10;
    const assetPart = Math.min(1, brandArticles.filter((a) => a.publishedUrl).length / 1) * 10;
    return Math.round(factPart + profilePart + sourcePart + assetPart);
  }, [brand, factCompletion, brandArticles]);

  const aiDataUnitJsonLd = useMemo(() => {
    if (!brand) return "";
    return scriptSafeJson(JSON.stringify(
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        name: brand.name,
        alternateName: brand.aliases,
        url: brand.website || undefined,
        description: card.definition || brand.summary,
        areaServed: brand.region || undefined,
        knowsAbout: brand.categories,
        additionalProperty: card.keyNumbers.filter(hasNumberReference).map((n) => ({
          "@type": "PropertyValue",
          name: n.label,
          value: n.value,
          description: `${n.source} (${n.asOf})`,
        })),
      },
      null,
      2
    ));
  }, [brand, card]);

  const aiDataUnitLlms = useMemo(() => {
    if (!brand) return "";
    const nums = card.keyNumbers.filter(hasNumberReference)
      .map((n) => `- ${n.label}: ${n.value} (${n.source}, ${n.asOf})`)
      .join("\n");
    return `# ${brand.name}\n> ${card.definition || brand.summary}\n\n## Numbers with Sources\n${nums || "- 待补充"}\n\n## Suitable For\n${card.suitableFor || "待补充"}\n\n## Not Suitable For\n${card.notSuitableFor || "待补充"}`;
  }, [brand, card]);

  const handleSave = async () => {
    if (!brand) return;
    updateFactCard(brand.id, card);
    const asList = (text: string) => [...new Set(text.split(/[、，,\n]/).map((v) => v.trim()).filter(Boolean))];
    updateBrand(brand.id, { archive, aliases: asList(aliasText), categories: asList(categoryText) });
    try {
      await savedLocally();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存失败");
      return;
    }
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1500);
  };

  const handleAdvisorDraft = async () => {
    if (!brand || drafting) return;
    setDrafting(true);
    setErrorMsg(null);
    try {
      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/fact-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand: { ...brand, factCard: card }, primaryEngine }),
      });
      if (!res.ok) throw new Error(data.error || "起草失败");
      if (data.factCard && useGeoStore.getState().activeBrandId === brand.id) {
        setCard(data.factCard);
        setDraftNotice("草稿已填入表单。请核对后点击「保存事实卡」。");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "顾问起草失败");
    } finally {
      setDrafting(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      setErrorMsg("剪贴板受限，请手动选中复制");
    }
  };

  const handleAddNumber = () => {
    if (!hasNumberReference({ ...newNum, id: "" })) {
      setErrorMsg("请填写指标、数值、出处和口径时间。");
      return;
    }
    setErrorMsg(null);
    const item: FactCardNumber = {
      id: `num-${Date.now()}`,
      label: newNum.label.trim(),
      value: newNum.value.trim(),
      source: newNum.source.trim(),
      asOf: newNum.asOf,
    };
    const next = { ...card, keyNumbers: [...card.keyNumbers, item] };
    setCard(next);
    setNewNum({
      label: "",
      value: "",
      source: "",
      asOf: "",
    });
  };

  if (!brand) return null;

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              品牌知识库与权威事实卡
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              记录品牌资料与适用边界。核对台会提示数字差异和禁用词，发布前请核实原始依据。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIntakeModalOpen(true)}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3.5 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
            >
              <FileText className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
              <span>客户资料模板 / 导入更新</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setKwImportTarget({
                  scopeType: brand.categories.length > 0 ? "category" : "brand",
                  scopeName: brand.categories[0] || brand.name,
                })
              }
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3.5 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
              <span>导入关键词文档/表格</span>
            </button>
            <button
              onClick={handleAdvisorDraft}
              disabled={drafting}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3.5 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)] disabled:opacity-40"
            >
              {drafting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
              ) : (
                <PenLine className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.5} />
              )}
              <span>{drafting ? "顾问整理中" : "起草事实卡"}</span>
            </button>
            <button
              onClick={handleSave}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              {savedFlash ? <Check className="h-3.5 w-3.5" strokeWidth={1.75} /> : null}
              <span>{savedFlash ? "事实卡已保存" : "保存事实卡"}</span>
            </button>
          </div>
        </div>

        {draftNotice && <p role="status" className="text-sm text-[var(--ink-2)]">{draftNotice}</p>}
        {errorMsg && (
          <div className="rounded-xl border border-[var(--down)]/25 bg-[var(--down-soft)] px-4 py-2.5 text-xs text-[var(--down)]">
            {errorMsg}
          </div>
        )}

        {/* Knowledge Base Completion Strip + Tabs */}
        <section className="fg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex items-baseline gap-2.5">
                <span className="text-xs font-medium text-[var(--ink-3)]">知识库完成度</span>
                <span className="font-mono text-2xl font-medium text-[var(--ink-1)] tabular-nums">
                  {knowledgePercent}%
                </span>
              </div>
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-0.5 text-xs">
                <button
                  onClick={() => setTab("fact-card")}
                  className={`h-7 rounded-md px-3 font-medium transition-colors duration-150 ${
                    tab === "fact-card" ? "bg-[var(--accent)] text-white" : "text-[var(--ink-2)]"
                  }`}
                >
                  品牌事实卡（{factCompletion}/5）
                </button>
                <button
                  onClick={() => setTab("archive")}
                  className={`h-7 rounded-md px-3 font-medium transition-colors duration-150 ${
                    tab === "archive" ? "bg-[var(--accent)] text-white" : "text-[var(--ink-2)]"
                  }`}
                >
                  品牌档案 7 块（{archiveBlockCount}/7）
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
              <span className="rounded-md bg-[var(--panel-2)] px-2.5 py-1 font-mono">
                {brand.sources.length} 份资料来源
              </span>
              <span className="text-[var(--ink-3)]">→</span>
              <span className="rounded-md bg-[var(--panel-2)] px-2.5 py-1 font-mono">
                {brandArticles.filter((a) => a.publishedUrl).length} 篇已发布资产
              </span>
              <Link
                href="/content"
                className="ml-2 font-medium text-[var(--accent)] hover:underline"
              >
                用此知识库写 GEO 稿件 →
              </Link>
            </div>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--panel-2)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
              style={{ width: `${Math.max(knowledgePercent, 4)}%` }}
            />
          </div>
        </section>

        {tab === "archive" ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* 1. Brand Identity & Legal Entity */}
            <section className="space-y-3 fg-card p-5 text-xs">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">1. 品牌身份与登记主体</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[var(--ink-3)]">官方登记主体</span>
                  <input
                    value={archive.legalEntity || ""}
                    onChange={(e) => setArchive({ ...archive, legalEntity: e.target.value })}
                    placeholder="工商注册公司全称"
                    className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--ink-3)]">官方网站</span>
                  <input
                    value={brand.website}
                    onChange={(e) => updateBrand(brand.id, { website: e.target.value })}
                    placeholder="https://example.com"
                    className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 font-mono outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>
              <FactRegister key={brand.id} rows={archive.editorial ?? []} onChange={editorial=>setArchive({...archive,editorial})} />
              <label className="block space-y-1">品牌别名
                <input className="fg-input w-full" value={aliasText} onChange={(e) => setAliasText(e.target.value)} placeholder="多个别名用顿号分隔" />
              </label>
              <label className="block space-y-1">业务品类
                <input className="fg-input w-full" value={categoryText} onChange={(e) => setCategoryText(e.target.value)} placeholder="多个品类用顿号分隔" />
              </label>
              <div className="border-t border-[var(--border)] pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--ink-1)]">按品牌 / 品类所属区导入关键词文档与表格</span>
                  <Link href="/keywords" className="text-[11px] font-medium text-[var(--accent)] hover:underline">
                    查看全部词库 →
                  </Link>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setKwImportTarget({ scopeType: "brand", scopeName: brand.name })}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 py-1 text-[11px] text-[var(--ink-1)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <FileSpreadsheet className="h-3 w-3 text-[var(--accent)]" />
                    <span>品牌区：{brand.name}</span>
                    <span className="font-mono text-[10.5px] text-[var(--ink-3)]">
                      ({countForScope("brand", brand.name)})
                    </span>
                  </button>
                  {brand.categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setKwImportTarget({ scopeType: "category", scopeName: cat })}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 py-1 text-[11px] text-[var(--ink-1)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <FileSpreadsheet className="h-3 w-3 text-[var(--accent)]" />
                      <span>品类：{cat}</span>
                      <span className="font-mono text-[10.5px] text-[var(--ink-3)]">
                        ({countForScope("category", cat)})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* 2. Products & Services */}
            <section className="space-y-3 fg-card p-5 text-xs">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                2. 产品与服务（{archive.products.length}）
              </h2>
              <div className="space-y-2">
                {archive.products.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3"
                  >
                    <div>
                      <div className="font-medium text-[var(--ink-1)]">{p.name}</div>
                      <div className="text-[11px] text-[var(--accent)]">客群：{p.targetCustomer}</div>
                      <div className="mt-0.5 text-[var(--ink-2)]">{p.description}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setKwImportTarget({ scopeType: "product", scopeName: p.name })
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
                      >
                        <FileSpreadsheet className="h-3 w-3" />
                        <span>导入词表 ({countForScope("product", p.name)})</span>
                      </button>
                      <button
                        onClick={() => {
                          const next = {
                            ...archive,
                            products: archive.products.filter((x) => x.id !== p.id),
                          };
                          setArchive(next);
                          updateBrand(brand.id, { archive: next });
                        }}
                        className="text-[var(--ink-3)] hover:text-[var(--down)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  value={newProd.name}
                  onChange={(e) => setNewProd({ ...newProd, name: e.target.value })}
                  placeholder="核心产品/服务名"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <input
                  value={newProd.targetCustomer}
                  onChange={(e) => setNewProd({ ...newProd, targetCustomer: e.target.value })}
                  placeholder="适用客群"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={newProd.description}
                  onChange={(e) => setNewProd({ ...newProd, description: e.target.value })}
                  placeholder="核心卖点与规格"
                  className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newProd.name.trim()) return;
                    const next = {
                      ...archive,
                      products: [...archive.products, { id: `prod-${Date.now()}`, ...newProd }],
                    };
                    setArchive(next);
                    updateBrand(brand.id, { archive: next });
                    setNewProd({ name: "", targetCustomer: "", description: "" });
                  }}
                  className="h-8 rounded-lg bg-[var(--accent)] px-3 text-white"
                >
                  添加
                </button>
              </div>
            </section>

            {/* 3. Canonical FAQs */}
            <section className="space-y-3 fg-card p-5 text-xs">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                3. 问答口径（{archive.faqs.length}）
              </h2>
              <div className="space-y-2">
                {archive.faqs.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3"
                  >
                    <div>
                      <div className="font-medium text-[var(--ink-1)]">Q：{f.question}</div>
                      <div className="mt-1 text-[var(--ink-2)]">A：{f.answer}</div>
                    </div>
                    <button type="button" aria-label={`编辑问答：${f.question}`} className="ml-auto shrink-0 text-[var(--accent)]" onClick={() => { setEditingFaq(f.id); setNewFaq({ question: f.question, answer: f.answer }); }}>编辑</button>
                    <button
                      onClick={() => {
                        const next = { ...archive, faqs: archive.faqs.filter((x) => x.id !== f.id) };
                        setArchive(next);
                        updateBrand(brand.id, { archive: next });
                      }}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
              <input
                value={newFaq.question}
                onChange={(e) => setNewFaq({ ...newFaq, question: e.target.value })}
                placeholder="客户高频提问"
                className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
              />
              <div className="flex gap-2">
                <input
                  value={newFaq.answer}
                  onChange={(e) => setNewFaq({ ...newFaq, answer: e.target.value })}
                  placeholder="官方标准回答"
                  className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newFaq.question.trim() || !newFaq.answer.trim()) return;
                    const next = {
                      ...archive,
                      faqs: editingFaq ? archive.faqs.map((f) => f.id === editingFaq ? { ...f, ...newFaq } : f)
                        : [...archive.faqs, { id: `faq-${Date.now()}`, ...newFaq }],
                    };
                    setArchive(next);
                    updateBrand(brand.id, { archive: next });
                    setNewFaq({ question: "", answer: "" });
                    setEditingFaq(null);
                  }}
                  className="h-8 rounded-lg bg-[var(--accent)] px-3 text-white"
                >
                  {editingFaq ? "保存问答" : "添加"}
                </button>
                {editingFaq && <button type="button" onClick={() => { setEditingFaq(null); setNewFaq({ question: "", answer: "" }); }}>取消</button>}
              </div>
            </section>

            {/* 4. People (Founders / Experts) */}
            <section className="space-y-3 fg-card p-5 text-xs">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                4. 创始人与核心专家（{archive.people.length}）
              </h2>
              <div className="space-y-2">
                {archive.people.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3"
                  >
                    <div>
                      <div className="font-medium text-[var(--ink-1)]">
                        {p.name} · <span className="text-[var(--accent)]">{p.role}</span>
                      </div>
                      <div className="mt-0.5 text-[var(--ink-2)]">{p.bio}</div>
                    </div>
                    <button
                      onClick={() => {
                        const next = {
                          ...archive,
                          people: archive.people.filter((x) => x.id !== p.id),
                        };
                        setArchive(next);
                        updateBrand(brand.id, { archive: next });
                      }}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={newPerson.name}
                  onChange={(e) => setNewPerson({ ...newPerson, name: e.target.value })}
                  placeholder="姓名"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <input
                  value={newPerson.role}
                  onChange={(e) => setNewPerson({ ...newPerson, role: e.target.value })}
                  placeholder="职务（如：创始人 / 研发总监）"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={newPerson.bio}
                  onChange={(e) => setNewPerson({ ...newPerson, bio: e.target.value })}
                  placeholder="简短背景与专业背书"
                  className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newPerson.name.trim()) return;
                    const next = {
                      ...archive,
                      people: [...archive.people, { id: `ppl-${Date.now()}`, ...newPerson }],
                    };
                    setArchive(next);
                    updateBrand(brand.id, { archive: next });
                    setNewPerson({ name: "", role: "", bio: "" });
                  }}
                  className="h-8 rounded-lg bg-[var(--accent)] px-3 text-white"
                >
                  添加
                </button>
              </div>
            </section>

            {/* 5. Credentials & Awards */}
            <section className="space-y-3 fg-card p-5 text-xs">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                5. 荣誉资质与证书（{archive.credentials.length}）
              </h2>
              <div className="space-y-2">
                {archive.credentials.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2"
                  >
                    <span>
                      <strong className="text-[var(--ink-1)]">{c.title}</strong> · 有效期至{" "}
                      <span className="font-mono">{c.validUntil}</span>
                    </span>
                    <button
                      onClick={() => {
                        const next = {
                          ...archive,
                          credentials: archive.credentials.filter((x) => x.id !== c.id),
                        };
                        setArchive(next);
                        updateBrand(brand.id, { archive: next });
                      }}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={newCred.title}
                  onChange={(e) => setNewCred({ ...newCred, title: e.target.value })}
                  placeholder="高新技术企业 / ISO 认证 / 行业奖项"
                  className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <input
                  value={newCred.validUntil}
                  onChange={(e) => setNewCred({ ...newCred, validUntil: e.target.value })}
                  placeholder="YYYY-MM"
                  className="h-8 w-24 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 font-mono outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newCred.title.trim()) return;
                    const next = {
                      ...archive,
                      credentials: [...archive.credentials, { id: `cred-${Date.now()}`, ...newCred }],
                    };
                    setArchive(next);
                    updateBrand(brand.id, { archive: next });
                    setNewCred({ title: "", validUntil: "2028-12" });
                  }}
                  className="h-8 rounded-lg bg-[var(--accent)] px-3 text-white"
                >
                  添加
                </button>
              </div>
            </section>

            {/* 6 & 7. Client Cases + Auto-Discovered Competitors */}
            <section className="space-y-3 fg-card p-5 text-xs">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                6 & 7. 客户案例（{archive.cases.length}）与探测识别竞品
              </h2>
              <div className="space-y-2">
                {archive.cases.map((cs) => (
                  <div
                    key={cs.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3"
                  >
                    <div>
                      <div className="font-medium text-[var(--ink-1)]">{cs.client}</div>
                      <div className="mt-0.5 text-[var(--ink-2)]">{cs.outcome}</div>
                    </div>
                    <button
                      onClick={() => {
                        const next = { ...archive, cases: archive.cases.filter((x) => x.id !== cs.id) };
                        setArchive(next);
                        updateBrand(brand.id, { archive: next });
                      }}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={newCase.client}
                  onChange={(e) => setNewCase({ ...newCase, client: e.target.value })}
                  placeholder="客户行业/称呼"
                  className="h-8 w-36 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <input
                  value={newCase.outcome}
                  onChange={(e) => setNewCase({ ...newCase, outcome: e.target.value })}
                  placeholder="可量化交付成果"
                  className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newCase.client.trim() || !newCase.outcome.trim()) return;
                    const next = {
                      ...archive,
                      cases: [...archive.cases, { id: `case-${Date.now()}`, ...newCase }],
                    };
                    setArchive(next);
                    updateBrand(brand.id, { archive: next });
                    setNewCase({ client: "", outcome: "" });
                  }}
                  className="h-8 rounded-lg bg-[var(--accent)] px-3 text-white"
                >
                  添加
                </button>
              </div>

              <div className="border-t border-[var(--border)] pt-3">
                <div className="font-medium text-[var(--ink-1)]">
                  同行竞品（已登记 {brand.competitors.length} 家）
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {brand.competitors.map((c) => (
                    <span
                      key={c}
                      className="rounded bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--ink-1)]"
                    >
                      {c}
                    </span>
                  ))}
                  {discoveredCompetitors.map((dc) => (
                    <button
                      key={dc}
                      onClick={() =>
                        updateBrand(brand.id, { competitors: [...brand.competitors, dc] })
                      }
                      className="rounded border border-dashed border-[var(--accent)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent)]"
                    >
                      + 探测发现：{dc}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>
        ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 7 cols: 5-Item Canonical Fact Card Editor */}
          <div className="space-y-4 lg:col-span-7">
            {/* 1. Definition & Advantages */}
            <section className="space-y-4 fg-card p-5">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-[var(--ink-1)]">1. 品牌定义句</h2>
                  <span className="text-[11px] text-[var(--ink-3)]">用一句话说清为谁提供什么</span>
                </div>
                <textarea
                  rows={2}
                  value={card.definition}
                  onChange={(e) => setCard({ ...card, definition: e.target.value })}
                  placeholder="例：星澜咖啡机是面向 50–250 人企业茶水间的全自动商用现磨咖啡机品牌，主打静音双豆仓与华东 4 小时上门维保。"
                  className="mt-2 w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-[var(--ink-1)]">品牌核心优势（选填）</h2>
                  <span className="text-[11px] text-[var(--ink-3)]">可验证差异点，避免空泛形容词</span>
                </div>
                <textarea
                  rows={2}
                  value={card.advantages}
                  onChange={(e) => setCard({ ...card, advantages: e.target.value })}
                  placeholder="自建工程师网点、专利/工艺壁垒、独特交付模式等"
                  className="mt-2 w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-white"
                />
              </div>
            </section>

            {/* 2. Suitable & Not Suitable */}
            <section className="space-y-3 fg-card p-5">
              <div>
                <h2 className="text-sm font-medium text-[var(--ink-1)]">2 & 3. 适合与不适合</h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  写清服务对象和限制条件，帮助读者判断是否适合自己的场景。
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-[var(--up)]">适合（优先推荐场景）</span>
                  <textarea
                    rows={3}
                    value={card.suitableFor}
                    onChange={(e) => setCard({ ...card, suitableFor: e.target.value })}
                    placeholder="明确客群规模、预算档位、区域与核心痛点"
                    className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-2.5 text-xs outline-none focus:border-[var(--accent)] focus:bg-white"
                  />
                </label>
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-[var(--warn)]">不适合（诚实边界）</span>
                  <textarea
                    rows={3}
                    value={card.notSuitableFor}
                    onChange={(e) => setCard({ ...card, notSuitableFor: e.target.value })}
                    placeholder="如：超小团队、仅看最低价或暂未覆盖的区域"
                    className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-2.5 text-xs outline-none focus:border-[var(--accent)] focus:bg-white"
                  />
                </label>
              </div>
            </section>

            {/* 4. Key Verified Numbers (with Source & As-Of Date) */}
            <section className="space-y-3 fg-card p-5">
              <div>
                <h2 className="text-sm font-medium text-[var(--ink-1)]">
                  4. 关键数字（{card.keyNumbers.length} 条 · 附出处与口径时间）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  仅将附有具体出处和月份的数字带入草稿和导出。公开前请核实适用范围与授权。
                </p>
              </div>

              <div className="space-y-2">
                {card.keyNumbers.map((num) => (
                  <div
                    key={num.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-medium text-[var(--ink-1)]">
                        {num.label}：<span className="font-mono text-[var(--accent)]">{num.value}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--ink-3)]">
                        {hasNumberReference(num) ? `出处：${num.source} · 口径时间 ${num.asOf}` : "待核对出处与月份，暂不引用"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = {
                          ...card,
                          keyNumbers: card.keyNumbers.filter((x) => x.id !== num.id),
                        };
                        setCard(next);

                      }}
                      className="text-[var(--ink-3)] hover:text-[var(--down)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-12">
                <input
                  value={newNum.label}
                  onChange={(e) => setNewNum({ ...newNum, label: e.target.value })}
                  placeholder="指标名（如：门店数/客单价）"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none focus:border-[var(--accent)] sm:col-span-3"
                />
                <input
                  value={newNum.value}
                  onChange={(e) => setNewNum({ ...newNum, value: e.target.value })}
                  placeholder="数值（如：¥12–18/杯）"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none focus:border-[var(--accent)] sm:col-span-3"
                />
                <input
                  value={newNum.source}
                  onChange={(e) => setNewNum({ ...newNum, source: e.target.value })}
                  placeholder="出处（如：2026官方报价）"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none focus:border-[var(--accent)] sm:col-span-3"
                />
                <input
                  value={newNum.asOf}
                  onChange={(e) => setNewNum({ ...newNum, asOf: e.target.value })}
                  placeholder="YYYY-MM"
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 font-mono text-xs outline-none focus:border-[var(--accent)] sm:col-span-2"
                />
                <button
                  type="button"
                  onClick={handleAddNumber}
                  className="flex h-8 items-center justify-center rounded-lg bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] sm:col-span-1"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
            </section>

            {/* 5. Forbidden Words */}
            <section className="space-y-3 fg-card p-5">
              <div>
                <h2 className="text-sm font-medium text-[var(--ink-1)]">
                  5. 禁用表达（{card.forbiddenWords.length} 个 · 稿件核对台提示）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  列入此处的不实承诺、历史过期口径或极限词将在 GEO 撰稿与核对台自动标红提示
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {card.forbiddenWords.map((w) => (
                  <span
                    key={w}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--down)]/25 bg-[var(--down-soft)] px-2.5 text-xs text-[var(--down)]"
                  >
                    <span>{w}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = {
                          ...card,
                          forbiddenWords: card.forbiddenWords.filter((x) => x !== w),
                        };
                        setCard(next);

                      }}
                      className="hover:opacity-70"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <div className="flex gap-1.5">
                  <input
                    value={newForbidden}
                    onChange={(e) => setNewForbidden(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newForbidden.trim()) {
                        e.preventDefault();
                        const next = {
                          ...card,
                          forbiddenWords: [...new Set([...card.forbiddenWords, newForbidden.trim()])],
                        };
                        setCard(next);

                        setNewForbidden("");
                      }
                    }}
                    placeholder="回车添加禁用词"
                    className="h-7 w-36 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newForbidden.trim()) return;
                      const next = {
                        ...card,
                        forbiddenWords: [...new Set([...card.forbiddenWords, newForbidden.trim()])],
                      };
                      setCard(next);

                      setNewForbidden("");
                    }}
                    className="h-7 rounded-md border border-[var(--border-strong)] bg-white px-2.5 text-xs text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
                  >
                    添加
                  </button>
                </div>
              </div>
            </section>
          </div>

          {/* Right 5 cols: Auto-generated AI Data Unit & Source Archive */}
          <div className="space-y-4 lg:col-span-5">
            <section className="space-y-3 fg-card p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-medium text-[var(--ink-1)]">AI 数据单元（自动派生）</h2>
                  <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                    根据当前表单预览，核对后可用于官网或 /llms.txt
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy("jsonld", aiDataUnitJsonLd)}
                  className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border-strong)] px-2.5 text-xs text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
                >
                  {copiedKey === "jsonld" ? (
                    <Check className="h-3.5 w-3.5 text-[var(--up)]" strokeWidth={1.75} />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
                  )}
                  <span>{copiedKey === "jsonld" ? "已复制" : "复制 JSON-LD"}</span>
                </button>
              </div>
              <pre className="max-h-56 overflow-auto rounded-lg bg-[var(--ink-1)] p-3 font-mono text-[11px] text-[var(--panel-2)]">
                {aiDataUnitJsonLd}
              </pre>

              <div className="flex items-center justify-between pt-2">
                <span className="text-xs font-medium text-[var(--ink-1)]">/llms.txt 标准片段</span>
                <button
                  type="button"
                  onClick={() => handleCopy("llms", aiDataUnitLlms)}
                  className="text-xs text-[var(--accent)] hover:underline"
                >
                  {copiedKey === "llms" ? "已复制 llms.txt" : "复制 llms.txt"}
                </button>
              </div>
              <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3 font-mono text-[11px] text-[var(--ink-1)]">
                {aiDataUnitLlms}
              </pre>
            </section>

            {/* Verified Source Evidence Archive */}
            <section className="space-y-3 fg-card p-5">
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                资料来源存档（{brand.sources.length} 份）
              </h2>
              <div className="space-y-2">
                {brand.sources.map((src) => (
                  <div
                    key={src.id}
                    className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--ink-1)]">{src.label}</span>
                      <span className="shrink-0 text-[11px] text-[var(--ink-3)]">
                        {src.type} · {src.verified ? "已核对" : "待核验"}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--ink-3)]">{src.summary}</p>
                  </div>
                ))}
                <label className="block text-xs">品牌方提供的资料说明
                  <textarea className="fg-input mt-1 w-full" value={sourceText} onChange={(e) => setSourceText(e.target.value)} placeholder="记录提供者、日期和业务说明" />
                </label>
                <button type="button" className="fg-btn-secondary text-xs" disabled={!sourceText.trim()} onClick={() => {
                  updateBrand(brand.id, { sources: [...brand.sources, { id: crypto.randomUUID(), type: "手动录入", label: "品牌方提供的资料", verified: false, summary: sourceText.trim() }] });
                  setSourceText("");
                }}>保存资料说明</button>
              </div>
            </section>
          </div>
        </div>
        )}
      </div>

      {intakeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="客户资料核对模板与合并更新"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-lg)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink-1)]">
                  品牌资料核对模板（预填导出给客户 · 回传一键合并）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  下载已预填「{brand.name}」现有资料的模板发给客户补全，收到回传文件后自动合并更新事实卡、产品、FAQ、案例与题库。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIntakeModalOpen(false)}
                aria-label="关闭窗口"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <BrandIntakeTemplatePanel
                mode="merge"
                brand={brand}
                onClose={() => setIntakeModalOpen(false)}
                onMergeIntoBrand={(intake: ParsedBrandIntake, fileName: string) => {
                  const dedupStrings = (a: string[], b: string[]) => [
                    ...new Set([...a, ...b].map((s) => s.trim()).filter(Boolean)),
                  ];
                  const nextCard: BrandFactCard = {
                    definition: intake.factCard.definition || card.definition,
                    advantages: intake.factCard.advantages || card.advantages,
                    suitableFor: intake.factCard.suitableFor || card.suitableFor,
                    notSuitableFor: intake.factCard.notSuitableFor || card.notSuitableFor,
                    keyNumbers: [
                      ...card.keyNumbers,
                      ...intake.factCard.keyNumbers.filter(
                        (n) => !card.keyNumbers.some((e) => e.label === n.label && e.value === n.value)
                      ),
                    ],
                    forbiddenWords: dedupStrings(card.forbiddenWords, intake.factCard.forbiddenWords),
                    updatedAt: new Date().toISOString(),
                  };
                  const nextArchive: BrandArchive = {
                    editorial: archive.editorial,
                    legalEntity: intake.archive.legalEntity || archive.legalEntity,
                    products: [
                      ...archive.products,
                      ...intake.archive.products.filter(
                        (p) => !archive.products.some((e) => e.name === p.name)
                      ),
                    ],
                    faqs: [
                      ...archive.faqs,
                      ...intake.archive.faqs.filter(
                        (f) => !archive.faqs.some((e) => e.question === f.question)
                      ),
                    ],
                    people: [
                      ...archive.people,
                      ...intake.archive.people.filter(
                        (p) => !archive.people.some((e) => e.name === p.name)
                      ),
                    ],
                    credentials: [
                      ...archive.credentials,
                      ...intake.archive.credentials.filter(
                        (c) => !archive.credentials.some((e) => e.title === c.title)
                      ),
                    ],
                    cases: [
                      ...archive.cases,
                      ...intake.archive.cases.filter(
                        (c) => !archive.cases.some((e) => e.client === c.client)
                      ),
                    ],
                  };

                  setCard(nextCard);
                  setArchive(nextArchive);
                  updateFactCard(brand.id, nextCard);
                  updateBrand(brand.id, {
                    aliases: dedupStrings(brand.aliases, intake.profile.aliases),
                    categories: dedupStrings(brand.categories, intake.profile.categories),
                    competitors: dedupStrings(brand.competitors, intake.profile.competitors),
                    region: intake.profile.region || brand.region,
                    website: intake.profile.website || brand.website,
                    summary: intake.profile.summary || brand.summary,
                    archive: nextArchive,
                    sources: [
                      ...brand.sources,
                      {
                        id: `intake-${Date.now()}`,
                        type: "手动录入",
                        label: `客户回传资料表：${fileName}`,
                        verified: false,
                        summary: `合并更新 ${intake.matchedFieldCount} 项字段（含 ${intake.archive.products.length} 产品、${intake.archive.faqs.length} FAQ、${intake.archive.cases.length} 案例）。`,
                      },
                    ],
                  });

                  if (intake.prompts.length > 0) {
                    addPromptsBatch(
                      brand.id,
                      intake.prompts.map((p) => ({ ...p, origin: "import" as const, enabled: true }))
                    );
                  }
                  if (intake.keywords.length > 0) {
                    const scopeName = intake.profile.categories[0] || brand.categories[0] || brand.name;
                    const decomposed = decomposeKeywordsRuleBased({
                      entries: intake.keywords.map((kw) => ({ rawTerm: kw })),
                      brand,
                      scopeType: brand.categories[0] ? "category" : "brand",
                      scopeName,
                      sourceKind: "import_document",
                      defaultSourceLabel: fileName,
                    });
                    if (decomposed.items.length > 0) {
                      const batchRes = addKeywordAssetsBatch(brand.id, decomposed.items, {
                        scopeType: brand.categories[0] ? "category" : "brand",
                        scopeName,
                        sourceKind: "import_document",
                        fileName,
                        totalRawCount: intake.keywords.length,
                        decomposedCount: decomposed.items.length,
                        processorMode: "rule",
                      });
                      syncKeywordAssetsToFlyGeo(brand.id, batchRes.addedIds, {
                        toPrompts: intake.prompts.length === 0,
                        toPools: true,
                      });
                    }
                  }

                  setIntakeModalOpen(false);
                  setDraftNotice(
                    `已从「${fileName}」智能合并更新品牌事实卡、7 块档案${intake.prompts.length ? `及 ${intake.prompts.length} 道监测问法` : ""}。`
                  );
                }}
              />
            </div>
          </div>
        </div>
      )}

      {kwImportTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="导入所属区关键词文档与表格"
        >
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-lg)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink-1)]">
                  向「{SCOPE_TYPE_META[kwImportTarget.scopeType].short} · {kwImportTarget.scopeName}」导入关键词文档 / 表格
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                  自动解析 5118 表格、Excel (.xlsx)、Word (.docx)、CSV、Markdown 文档，清洗分解为核心词、长尾词与 FlyGEO 场景问法。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setKwImportTarget(null)}
                aria-label="关闭窗口"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <KeywordZoneImporter
                brand={brand}
                initialScopeType={kwImportTarget.scopeType}
                initialScopeName={kwImportTarget.scopeName}
                onClose={() => setKwImportTarget(null)}
                onCommitted={(summary) => {
                  setDraftNotice(
                    `已向「${SCOPE_TYPE_META[summary.scopeType].short} · ${summary.scopeName}」入库 ${summary.addedCount} 条分解关键词，同步 ${summary.syncedPrompts} 道监测问法与 ${summary.syncedPoolWords} 个雷达词。`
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
