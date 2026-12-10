"use client";

import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import React, { useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  generateBrandIntakeCsv,
  generateBrandIntakeMarkdown,
  generateBrandIntakeWordDoc,
  type ParsedBrandIntake,
} from "@/lib/geo/brandIntakeTemplate";
import { isEngineConfigured } from "@/data/engines";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandProfile } from "@/types/geo";

interface BrandIntakeTemplatePanelProps {
  mode: "create" | "merge";
  brand?: BrandProfile;
  onLoadDraft?: (intake: ParsedBrandIntake, fileName: string) => void;
  onDirectCreate?: (intake: ParsedBrandIntake, fileName: string) => void;
  onMergeIntoBrand?: (intake: ParsedBrandIntake, fileName: string) => void;
  onClose?: () => void;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BrandIntakeTemplatePanel({
  mode,
  brand,
  onLoadDraft,
  onDirectCreate,
  onMergeIntoBrand,
  onClose,
}: BrandIntakeTemplatePanelProps) {
  const { engines, envConfiguredIds, primaryEngineId } = useGeoStore();
  const primaryEngine = engines.find((e) => e.id === primaryEngineId) || engines[0];
  const hasLiveLlm = isEngineConfigured(primaryEngine, envConfiguredIds);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [useAiFallback, setUseAiFallback] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<{
    processorMode: "template" | "ai";
    modelUsed?: string;
    fileName: string;
    intake: ParsedBrandIntake;
  } | null>(null);

  const prefix = brand?.name
    ? `FlyGEO-${brand.name}-品牌资料核对表`
    : "FlyGEO-企业品牌GEO建档资料采集表";

  const handleDownloadWord = () => {
    triggerDownload(
      `${prefix}.doc`,
      generateBrandIntakeWordDoc(mode === "merge" ? brand : undefined),
      "application/msword;charset=utf-8"
    );
  };

  const handleDownloadCsv = () => {
    triggerDownload(
      `${prefix}.csv`,
      generateBrandIntakeCsv(mode === "merge" ? brand : undefined),
      "text/csv;charset=utf-8"
    );
  };

  const handleDownloadMd = () => {
    triggerDownload(
      `${prefix}.md`,
      generateBrandIntakeMarkdown(mode === "merge" ? brand : undefined),
      "text/markdown;charset=utf-8"
    );
  };

  const handleParse = async (pickedFile?: File) => {
    const targetFile = pickedFile ?? file;
    if (busy) return;
    if (!targetFile && !pasteText.trim()) {
      setErrorMsg("请先选择已填写的企业资料文档/表格，或直接在下方粘贴内容。");
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const form = new FormData();
      if (targetFile) form.append("file", targetFile);
      if (pasteText.trim()) form.append("rawText", pasteText.trim());
      form.append("useAi", String(useAiFallback && hasLiveLlm));
      if (useAiFallback && hasLiveLlm && primaryEngine) {
        form.append("primaryEngine", JSON.stringify(primaryEngine));
      }

      const { response: res, data } = await fetchBrandUsage(mode === "merge" ? brand?.id : undefined, "/api/geo/brand-intake", {
        method: "POST",
        body: form,
      });
      if (!res.ok) throw new Error(data.error || "解析企业资料失败");
      setResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "解析失败");
    } finally {
      setBusy(false);
    }
  };

  const intake = result?.intake;
  const factCount = intake
    ? [
        Boolean(intake.factCard.definition),
        intake.factCard.keyNumbers.length > 0,
        Boolean(intake.factCard.suitableFor),
        Boolean(intake.factCard.notSuitableFor),
        intake.factCard.forbiddenWords.length > 0,
      ].filter(Boolean).length
    : 0;

  return (
    <div className="space-y-4 text-xs">
      {/* Step 1: Download Client-Facing Templates */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/70 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[var(--ink-1)]">
              第一步：下载{mode === "merge" && brand ? `「${brand.name}」预填核对模板` : "标准企业资料填报模板"}发给品牌方填写
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">
              涵盖基础身份、品牌权威事实卡（定义/优势/边界/关键数字/禁用词）、产品清单、FAQ、专家、资质、案例与首批问法。按模板填写后回传，FlyGEO 毫秒级 100% 精准直读，无需反复沟通。
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleDownloadWord}
            className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
          >
            <Download className="h-3.5 w-3.5" />
            <span>下载 Word 版（.doc · 推荐发客户）</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>下载 Excel 表格版（.csv）</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadMd}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
          >
            <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>下载文档版（.md · 飞书/Notion）</span>
          </button>
        </div>
      </div>

      {/* Step 2: Upload Filled Template or Free Company Brief */}
      <div className="space-y-3">
        <div className="text-sm font-semibold text-[var(--ink-1)]">
          第二步：上传客户填好的资料表（或任意公司介绍文档）自动读取
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) {
              setFile(dropped);
              setErrorMsg(null);
              void handleParse(dropped);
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
            accept=".docx,.doc,.xlsx,.xls,.csv,.tsv,.md,.markdown,.txt,.json"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0] || null;
              setFile(picked);
              setErrorMsg(null);
              e.target.value = "";
              if (picked) void handleParse(picked);
            }}
          />
          {file ? (
            <div className="flex items-center justify-center gap-2 font-medium text-[var(--ink-1)]">
              <FileText className="h-4 w-4 text-[var(--accent)]" />
              <span>{file.name}</span>
              <span className="font-mono text-[11px] text-[var(--ink-3)]">
                ({Math.max(1, Math.round(file.size / 1024))} KB)
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFile(null);
                  setResult(null);
                }}
                className="text-[var(--ink-3)] hover:text-[var(--down)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-1)]">
                <Upload className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                <span>点击选择或拖拽已填好的模板文件（选完即刻自动解析）</span>
              </div>
              <p className="text-[11px] text-[var(--ink-3)]">
                支持 .docx、.doc（FlyGEO Word模板）、.xlsx、.csv、.md、.txt、.json；非模板自由企业简介文档在接入大模型后也可自动抽取。
              </p>
            </div>
          )}
        </div>

        <details className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/40 px-3.5 py-2.5">
          <summary className="cursor-pointer font-medium text-[var(--ink-2)]">
            或者直接粘贴填好的文本 / 公司介绍（点击展开）
          </summary>
          <div className="mt-2.5 space-y-2">
            <textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={"品牌名称：星澜咖啡机\n核心业务品类：商用全自动咖啡机、办公室咖啡机租赁\n主营地域：上海及华东地区\n一句话生意简介：..."}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] p-2.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-2)]">
                <input
                  type="checkbox"
                  checked={useAiFallback && hasLiveLlm}
                  disabled={!hasLiveLlm}
                  onChange={(e) => setUseAiFallback(e.target.checked)}
                />
                <span>
                  非标准文档时启用 AI 补全抽取
                  {hasLiveLlm ? ` (${primaryEngine?.shortName})` : "（标准模板无需大模型即可直读）"}
                </span>
              </label>
              <button
                type="button"
                disabled={busy || (!file && !pasteText.trim())}
                onClick={() => handleParse()}
                className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                <span>{busy ? "正在解析..." : "解析粘贴内容"}</span>
              </button>
            </div>
          </div>
        </details>
      </div>

      {busy && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel-2)] px-4 py-3 text-xs text-[var(--ink-2)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
          <span>正在读取并结构化解析企业资料...</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-[var(--down)]/25 bg-[var(--down-soft)] px-3.5 py-2.5 text-xs text-[var(--down)]">
          {errorMsg}
        </div>
      )}

      {/* Step 3: Instant Parsed Preview & One-Click Apply */}
      {result && intake && (
        <div className="space-y-3 rounded-xl border border-[var(--accent)]/35 bg-[var(--bg)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[var(--up)]" />
              <span className="text-sm font-semibold text-[var(--ink-1)]">
                解析完成：{intake.profile.name || "未命名品牌"}
              </span>
              <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)]">
                {result.processorMode === "ai"
                  ? `AI 智能抽取 · ${result.modelUsed || ""}`
                  : `模板高速直读 · 命中 ${intake.matchedFieldCount} 项`}
              </span>
            </div>
            <span className="text-[11px] text-[var(--ink-3)]">{result.fileName}</span>
          </div>

          {intake.warnings.length > 0 && (
            <div className="rounded-lg border border-[var(--warn)]/25 bg-[var(--warn-soft)] px-3 py-2 text-[11.5px] text-[var(--warn)]">
              {intake.warnings.join(" ")}
            </div>
          )}

          {/* Structured Summary Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-2.5">
              <div className="text-[11px] text-[var(--ink-3)]">基础身份</div>
              <div className="mt-1 font-medium text-[var(--ink-1)]">
                {intake.profile.name || "待补"}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-[var(--ink-2)]">
                {intake.profile.categories.length} 个品类 · {intake.profile.competitors.length} 个竞品
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-2.5">
              <div className="text-[11px] text-[var(--ink-3)]">品牌权威事实卡</div>
              <div className="mt-1 font-mono text-sm font-semibold text-[var(--accent)]">
                {factCount} / 5 项
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">
                {intake.factCard.keyNumbers.length} 个数字 · {intake.factCard.forbiddenWords.length} 个禁用词
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-2.5">
              <div className="text-[11px] text-[var(--ink-3)]">品牌档案 7 块</div>
              <div className="mt-1 font-medium text-[var(--ink-1)]">
                {intake.archive.products.length} 产品 · {intake.archive.faqs.length} FAQ
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">
                {intake.archive.people.length} 专家 · {intake.archive.credentials.length} 资质 · {intake.archive.cases.length} 案例
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-2.5">
              <div className="text-[11px] text-[var(--ink-3)]">联动监测与词库</div>
              <div className="mt-1 font-medium text-[var(--ink-1)]">
                {intake.prompts.length} 道监测问法
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">
                {intake.keywords.length} 个重点关键词
              </div>
            </div>
          </div>

          {/* Preview Key Details */}
          <div className="space-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--panel-2)]/40 p-3 text-[11.5px] text-[var(--ink-2)]">
            {intake.archive.legalEntity && (
              <div>
                <span className="text-[var(--ink-3)]">登记主体：</span>
                <span className="text-[var(--ink-1)]">{intake.archive.legalEntity}</span>
              </div>
            )}
            {intake.profile.categories.length > 0 && (
              <div>
                <span className="text-[var(--ink-3)]">业务品类：</span>
                <span className="text-[var(--ink-1)]">{intake.profile.categories.join("、")}</span>
              </div>
            )}
            {(intake.factCard.definition || intake.profile.summary) && (
              <div>
                <span className="text-[var(--ink-3)]">核心定义/简介：</span>
                <span className="text-[var(--ink-1)]">
                  {intake.factCard.definition || intake.profile.summary}
                </span>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="fg-btn-secondary h-9 px-3.5 text-xs"
              >
                取消
              </button>
            )}
            {mode === "create" ? (
              <>
                {onLoadDraft && (
                  <button
                    type="button"
                    onClick={() => onLoadDraft(intake, result.fileName)}
                    className="fg-btn-secondary h-9 px-4 text-xs font-medium"
                  >
                    载入建档草稿复核
                  </button>
                )}
                {onDirectCreate && (
                  <button
                    type="button"
                    disabled={!intake.profile.name.trim()}
                    onClick={() => onDirectCreate(intake, result.fileName)}
                    className="fg-btn-primary h-9 px-4 text-xs font-medium disabled:opacity-40"
                  >
                    一键创建完整品牌档案（含事实卡与题库）
                  </button>
                )}
              </>
            ) : (
              onMergeIntoBrand && (
                <button
                  type="button"
                  onClick={() => onMergeIntoBrand(intake, result.fileName)}
                  className="fg-btn-primary h-9 px-4 text-xs font-medium"
                >
                  智能合并更新至「{brand?.name}」
                </button>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
