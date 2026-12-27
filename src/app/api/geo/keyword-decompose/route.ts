import { inquiryFor } from "@/lib/geo/userQuestions";
import { InvalidOfficeFile, maxUploadBytes, officeTextArchive, readOfficeSheets } from "@/lib/server/officeUpload";
import { BusinessError } from "@/lib/business/database";
import { assertServerKeyBudget } from "@/lib/business/entitlements";
import { BodyTooLarge } from "@/lib/server/boundedBody";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import mammoth from "mammoth";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { UNTRUSTED_DATA_POLICY, wrapUntrusted } from "@/lib/llm/promptGuard";
import {
  decodeBufferSmart,
  decomposeKeywordsRuleBased,
  extractEntriesFromRows,
  extractEntriesFromText,
  extractRowsFromHtmlTable,
  normalizeTermKey,
  summarizeDecomposition,
  type DecomposedKeywordDraft,
  type RawKeywordEntry,
} from "@/lib/geo/keywordDecomposer";
import type {
  BrandProfile,
  KeywordScopeType,
  KeywordSourceKind,
  PromptIntent,
  PromptTier,
  TextEngineConfig,
} from "@/types/geo";

export const runtime = "nodejs";

const VALID_SCOPES: KeywordScopeType[] = ["brand", "category", "product", "industry"];
const VALID_INTENTS: PromptIntent[] = ["品类推荐", "场景痛点", "对比评测", "口碑避坑"];
const VALID_TIERS: PromptTier[] = ["头部", "中部", "长尾", "品牌词"];
const VALID_POOLS = ["neutral", "negative", "event"] as const;

interface ParsedPayload {
  file?: File;
  rawText: string;
  fileName: string;
  scopeType: KeywordScopeType;
  scopeName: string;
  brand?: Partial<BrandProfile>;
  useAi: boolean;
  primaryEngine?: TextEngineConfig;
}

function safeJsonParse<T>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

async function parseRequestPayload(req: Request): Promise<ParsedPayload> {
  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const fileEntry = form.get("file");
    const file = fileEntry instanceof File && fileEntry.size > 0 ? fileEntry : undefined;
    const rawText = String(form.get("rawText") || "");
    const scopeTypeRaw = String(form.get("scopeType") || "category") as KeywordScopeType;
    const scopeType = VALID_SCOPES.includes(scopeTypeRaw) ? scopeTypeRaw : "category";
    const scopeName = String(form.get("scopeName") || "").trim().slice(0, 80);
    const brand = safeJsonParse<Partial<BrandProfile>>(String(form.get("brand") || ""));
    const primaryEngine = safeJsonParse<TextEngineConfig>(String(form.get("primaryEngine") || ""));
    const useAi = String(form.get("useAi") || "true") !== "false";
    const fileName = file?.name || String(form.get("fileName") || "手动粘贴词表");
    return { file, rawText, fileName, scopeType, scopeName, brand, useAi, primaryEngine };
  }

  const body = (await req.json()) as {
    rawText?: string;
    fileName?: string;
    scopeType?: KeywordScopeType;
    scopeName?: string;
    brand?: Partial<BrandProfile>;
    useAi?: boolean;
    primaryEngine?: TextEngineConfig;
  };
  const scopeType = VALID_SCOPES.includes(body.scopeType as KeywordScopeType)
    ? (body.scopeType as KeywordScopeType)
    : "category";
  return {
    rawText: String(body.rawText || ""),
    fileName: String(body.fileName || "手动粘贴词表"),
    scopeType,
    scopeName: String(body.scopeName || "").trim().slice(0, 80),
    brand: body.brand,
    useAi: body.useAi !== false,
    primaryEngine: body.primaryEngine,
  };
}

async function extractFromUploadedFile(file: File): Promise<{
  entries: RawKeywordEntry[];
  plainDocumentText: string;
  sourceKind: KeywordSourceKind;
  warnings: string[];
}> {
  if (file.size > maxUploadBytes) throw new BodyTooLarge();
  const name = file.name || "未命名文件";
  const ext = name.toLowerCase().split(".").pop() || "";
  const buffer = Buffer.from(await file.arrayBuffer());
  const warnings: string[] = [];

  // 1. Excel .xlsx
  if (ext === "xlsx") {
    const sheets = await readOfficeSheets(buffer);
    const allEntries: RawKeywordEntry[] = [];
    for (const sheet of sheets) {
      const rows = sheet.data.map((row) =>
        row.map((cell) => {
          if (cell === null || cell === undefined) return "";
          if (cell instanceof Date) return cell.toISOString().slice(0, 10);
          return String(cell).trim();
        })
      );
      const sheetLabel = sheets.length > 1 ? `${name} · ${sheet.sheet}` : name;
      const extracted = extractEntriesFromRows(rows, sheetLabel);
      allEntries.push(...extracted);
      if (allEntries.length >= 2000) break;
    }
    return {
      entries: allEntries,
      plainDocumentText: "",
      sourceKind: "import_spreadsheet",
      warnings,
    };
  }

  // 2. Legacy .xls (often HTML-table exports from 5118 / Chinese SEO tools)
  if (ext === "xls") {
    // Check OLE2 magic bytes D0 CF 11 E0 (binary BIFF8 .xls)
    const isBinaryOle =
      buffer.length >= 4 &&
      buffer[0] === 0xd0 &&
      buffer[1] === 0xcf &&
      buffer[2] === 0x11 &&
      buffer[3] === 0xe0;

    if (isBinaryOle) {
      throw new Error(
        "检测到旧版二进制 .xls 文件，请在 Excel / WPS 中另存为 .xlsx 或 .csv 后重新导入（5118 网页端导出的 HTML 格式 .xls 与标准 .xlsx/.csv 可直接解析）。"
      );
    }
    const decoded = decodeBufferSmart(buffer);
    if (/<table[\s>]/i.test(decoded)) {
      const rows = extractRowsFromHtmlTable(decoded);
      return {
        entries: extractEntriesFromRows(rows, name),
        plainDocumentText: "",
        sourceKind: "import_spreadsheet",
        warnings,
      };
    }
    return {
      entries: extractEntriesFromText(decoded, name),
      plainDocumentText: decoded.slice(0, 6000),
      sourceKind: "import_spreadsheet",
      warnings,
    };
  }

  // 3. Word .docx
  if (ext === "docx") {
    const { value } = await mammoth.extractRawText({ buffer: await officeTextArchive(buffer, "docx") });
    const text = (value || "").trim();
    return {
      entries: extractEntriesFromText(text, name),
      plainDocumentText: text.slice(0, 9000),
      sourceKind: "import_document",
      warnings,
    };
  }

  // 4. CSV / TSV
  if (ext === "csv" || ext === "tsv") {
    const text = decodeBufferSmart(buffer);
    return {
      entries: extractEntriesFromText(text, name),
      plainDocumentText: "",
      sourceKind: "import_spreadsheet",
      warnings,
    };
  }

  // 5. Markdown / TXT / JSON
  if (["md", "markdown", "txt", "json"].includes(ext)) {
    const text = decodeBufferSmart(buffer);
    return {
      entries: extractEntriesFromText(text, name),
      plainDocumentText: ext === "json" ? "" : text.slice(0, 9000),
      sourceKind: ext === "json" ? "import_spreadsheet" : "import_document",
      warnings,
    };
  }

  throw new Error(
    `暂不支持 .${ext || "未知"} 文件，请上传 .xlsx、.xls（HTML表）、.csv、.tsv、.docx、.md、.txt 或 .json 文件。`
  );
}

async function refineWithAi(params: {
  engine: TextEngineConfig;
  brand?: Partial<BrandProfile>;
  scopeType: KeywordScopeType;
  scopeName: string;
  sourceKind: KeywordSourceKind;
  fileName: string;
  plainDocumentText: string;
  ruleItems: DecomposedKeywordDraft[];
}): Promise<{ items: DecomposedKeywordDraft[]; modelUsed: string } | null> {
  const {
    engine,
    brand,
    scopeType,
    scopeName,
    sourceKind,
    fileName,
    plainDocumentText,
    ruleItems,
  } = params;

  const isDocHeavy = sourceKind === "import_document" && plainDocumentText.length >= 160;
  const sampleForAi = ruleItems.slice(0, 50);

  const systemPrompt = `你是 FlyGEO 资深关键词架构师与 GEO（生成式引擎优化）场景问法拆解专家。
你的任务是将用户导入的原始关键词表格（如 5118 长尾词/需求图谱/下拉词）或非结构化行业/产品文档，梳理、去噪、聚类并分解为可直接用于 AI 搜索引擎探测的 FlyGEO 结构化资产。
${UNTRUSTED_DATA_POLICY}

严格要求：
1. 归属区明确：当前归属类型为 ${scopeType}（brand=品牌区, category=产品品类区, product=具体产品区, industry=行业与竞品区），归属名称为「${scopeName}」。
2. 输出每一项必须包含：
   - rawTerm: 原始词或提炼出的核心搜索词
   - coreKeyword: 归纳后的核心母词（2-14字，同类词尽量归到同一 coreKeyword 下便于聚合）
   - longTailKeyword: 具体的长尾词（包含使用者、场景、想获得的体验、预算或替代方案）
   - suggestedPrompt: 拟一条待验证的口语问题，聚焦一次实际选择，区分喜爱理由、顾虑与决定（禁止僵硬关键词堆砌，禁止无中生有虚构品牌名）
   - intent: 只能取 "品类推荐" | "场景痛点" | "对比评测" | "口碑避坑"
   - tier: 只能取 "头部" | "中部" | "长尾" | "品牌词"
   - pool: 只能取 "neutral" | "negative" | "event"（负向/避坑/投诉归 negative，竞品对比/榜单/节点归 event，其余归 neutral）
   - heatScore: 20-98 整数，仅评估选题优先级，不推测搜索量
3. 严禁输出 Markdown 代码块或额外解释，严格只输出纯 JSON：
{"items":[{"rawTerm":"...","coreKeyword":"...","longTailKeyword":"...","suggestedPrompt":"...","intent":"...","tier":"...","pool":"...","heatScore":78}]}`;

  const brandContext = {
    品牌名: brand?.name || "",
    别名: brand?.aliases || [],
    业务品类: brand?.categories || [],
    地域: brand?.region || "",
    市场: brand?.market || "domestic",
    竞品: brand?.competitors || [],
    当前归属区: `${scopeType}:${scopeName}`,
  };

  const userPrompt = isDocHeavy
    ? `品牌与归属区上下文：${JSON.stringify(brandContext)}\n\n请从以下原始文档中提炼并拆解出 至多 35 条有材料依据的高价值、去重、覆盖不同意图（品类推荐/场景痛点/对比评测/口碑避坑）的 FlyGEO 关键词与场景问法：\n\n${wrapUntrusted("上传的原始文档", plainDocumentText, 6000)}`
    : `品牌与归属区上下文：${JSON.stringify(brandContext)}\n\n以下是初步解析出的 ${sampleForAi.length} 条关键词（含已有搜索量），请对它们进行深度核心词聚类、长尾梳理，并将生硬搜索词改写为自然的 AI 场景问法（保留全部高价值词条，去除明显垃圾词）：\n${wrapUntrusted("导入词表样本", JSON.stringify(
        sampleForAi.map((it) => ({
          rawTerm: it.rawTerm,
          core: it.coreKeyword,
          vol: it.searchVolume,
        }))
      ), 6000)}`;

  const res = await callTextEngine({
    engine,
    systemPrompt,
    userPrompt,
    temperature: 0.35,
    maxTokens: 3200,
    timeoutMs: 45000,
  });

  const start = res.text.indexOf("{");
  const end = res.text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const parsed = JSON.parse(res.text.slice(start, end + 1)) as { items?: unknown[] };
  if (!Array.isArray(parsed.items) || parsed.items.length === 0) return null;

  // Map original searchVolume & sourceLabel back by rawTerm
  const volumeByRaw = new Map<string, { vol?: number; sourceLabel: string }>();
  for (const r of ruleItems) {
    volumeByRaw.set(normalizeTermKey(r.rawTerm), {
      vol: r.searchVolume,
      sourceLabel: r.sourceLabel,
    });
  }

  const aiItems: DecomposedKeywordDraft[] = [];
  const seen = new Set<string>();

  for (const raw of parsed.items) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const rawTerm = String(obj.rawTerm || obj.longTailKeyword || obj.coreKeyword || "").trim();
    const suggestedPrompt = String(obj.suggestedPrompt || "").trim();
    if (rawTerm.length < 2 || suggestedPrompt.length < 4) continue;

    const key = normalizeTermKey(rawTerm);
    if (seen.has(key)) continue;
    seen.add(key);

    const orig = volumeByRaw.get(key);
    const direct = inquiryFor(rawTerm);
    const intent = direct ? "场景痛点" : VALID_INTENTS.includes(obj.intent as PromptIntent)
      ? (obj.intent as PromptIntent)
      : "品类推荐";
    const tier = VALID_TIERS.includes(obj.tier as PromptTier)
      ? (obj.tier as PromptTier)
      : "中部";
    const pool = direct ? "neutral" : (VALID_POOLS as readonly string[]).includes(String(obj.pool))
      ? (obj.pool as "neutral" | "negative" | "event")
      : intent === "口碑避坑"
        ? "negative"
        : intent === "对比评测"
          ? "event"
          : "neutral";
    const heatRaw = Number(obj.heatScore);
    const heatScore = Number.isFinite(heatRaw)
      ? Math.max(20, Math.min(99, Math.round(heatRaw)))
      : 68;

    aiItems.push({
      scopeType,
      scopeName,
      rawTerm: rawTerm.slice(0, 140),
      coreKeyword: String(obj.coreKeyword || scopeName || rawTerm).trim().slice(0, 40),
      longTailKeyword: String(obj.longTailKeyword || rawTerm).trim().slice(0, 120),
      suggestedPrompt: direct ? rawTerm.slice(0, 260) : suggestedPrompt.slice(0, 260),
      intent,
      tier,
      pool,
      heatScore,
      searchVolume: orig?.vol,
      sourceKind,
      sourceLabel: orig?.sourceLabel || fileName,
    });
  }

  if (aiItems.length === 0) return null;

  // If input was a large spreadsheet (>50 rows), keep the remaining rule-based rows appended
  if (!isDocHeavy && ruleItems.length > sampleForAi.length) {
    for (const extra of ruleItems.slice(sampleForAi.length)) {
      const k = normalizeTermKey(extra.rawTerm);
      if (!seen.has(k)) {
        seen.add(k);
        aiItems.push(extra);
      }
    }
  }

  return { items: aiItems, modelUsed: res.model };
}

async function handlePost(req: Request, customerId?: string) {
  try {
    const payload = await parseRequestPayload(req);
    const scopeName = payload.scopeName || payload.brand?.name || "未分类领域";

    let entries: RawKeywordEntry[] = [];
    let plainDocumentText = "";
    let sourceKind: KeywordSourceKind = "import_paste";
    let warnings: string[] = [];

    if (payload.file) {
      const extracted = await extractFromUploadedFile(payload.file);
      entries = extracted.entries;
      plainDocumentText = extracted.plainDocumentText;
      sourceKind = extracted.sourceKind;
      warnings = extracted.warnings;
    }

    if (payload.rawText.trim()) {
      const pastedEntries = extractEntriesFromText(payload.rawText, payload.fileName);
      entries = [...entries, ...pastedEntries];
      if (!plainDocumentText) plainDocumentText = payload.rawText.trim().slice(0, 9000);
    }

    if (entries.length === 0 && plainDocumentText.length < 10) {
      return NextResponse.json(
        { error: "未从上传文档或粘贴内容中识别到有效关键词，请检查文件内容或格式。" },
        { status: 400 }
      );
    }

    const ruleResult = decomposeKeywordsRuleBased({
      entries,
      brand: payload.brand,
      scopeType: payload.scopeType,
      scopeName,
      sourceKind,
      defaultSourceLabel: payload.fileName,
      maxItems: 300,
    });

    let finalItems = ruleResult.items;
    let processorMode: "ai" | "rule" = "rule";
    let modelUsed: string | undefined;

    if (payload.useAi && payload.primaryEngine && isEngineLive(payload.primaryEngine)) {
      if (customerId && !payload.primaryEngine.apiKey?.trim() && payload.primaryEngine.id !== "ollama")
        assertServerKeyBudget(customerId, 1);
      try {
        const aiRes = await refineWithAi({
          engine: payload.primaryEngine,
          brand: payload.brand,
          scopeType: payload.scopeType,
          scopeName,
          sourceKind,
          fileName: payload.fileName,
          plainDocumentText,
          ruleItems: ruleResult.items,
        });
        if (aiRes && aiRes.items.length > 0) {
          // A labelled source row is authoritative. A model may omit a row or rewrite its question.
          const labelled=new Set(entries.filter(r=>r.sceneHint || r.promptHint || r.longTailHint).map(r=>normalizeTermKey(r.rawTerm)));
          const proposed=aiRes.items.filter(r=>!labelled.has(normalizeTermKey(r.rawTerm)));
          const retained=new Set(proposed.map(r=>normalizeTermKey(r.rawTerm)));
          finalItems = [...proposed,...ruleResult.items.filter(r=>!retained.has(normalizeTermKey(r.rawTerm)))];
          processorMode = "ai";
          modelUsed = aiRes.modelUsed;
        }
      } catch {
        warnings.push("AI 深度语义梳理暂未成功，已自动回退至本地规则引擎完成结构化分解。");
      }
    }

    const finalSummary = summarizeDecomposition(
      finalItems,
      Math.max(entries.length, finalItems.length)
    );

    return NextResponse.json({
      processorMode,
      modelUsed,
      sourceKind,
      fileName: payload.fileName,
      scopeType: payload.scopeType,
      scopeName,
      warnings,
      ...finalSummary,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "关键词文档解析与分解失败" },
      { status: err instanceof BusinessError ? err.status : err instanceof BodyTooLarge ? 413 : err instanceof InvalidOfficeFile ? 400 : 500 }
    );
  }
}

export const POST = workspacePost(handlePost, { upload: true });
