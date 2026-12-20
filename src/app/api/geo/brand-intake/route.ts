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
  parseBrandIntakeRows,
  parseBrandIntakeText,
  type ParsedBrandIntake,
} from "@/lib/geo/brandIntakeTemplate";
import {
  decodeBufferSmart,
  extractRowsFromHtmlTable,
} from "@/lib/geo/keywordDecomposer";
import type {
  BrandIdentity,
  MarketScope,
  PromptIntent,
  PromptTier,
  TextEngineConfig,
} from "@/types/geo";

export const runtime = "nodejs";

const VALID_INTENTS: PromptIntent[] = ["品类推荐", "场景痛点", "对比评测", "口碑避坑"];
const VALID_TIERS: PromptTier[] = ["头部", "中部", "长尾", "品牌词"];

function safeJsonParse<T>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

async function extractIntakeFromFile(file: File, aiAvailable: boolean): Promise<{
  parsed: ParsedBrandIntake;
  plainText: string;
}> {
  if (file.size > maxUploadBytes) throw new BodyTooLarge();
  const name = file.name || "brand-intake";
  const ext = name.toLowerCase().split(".").pop() || "";
  const buffer = Buffer.from(await file.arrayBuffer());

  if (ext === "xlsx") {
    const sheets = await readOfficeSheets(buffer);
    const allRows: string[][] = [];
    for (const sheet of sheets) {
      for (const row of sheet.data) {
        allRows.push(
          row.map((cell) => {
            if (cell === null || cell === undefined) return "";
            if (cell instanceof Date) return cell.toISOString().slice(0, 10);
            return String(cell).trim();
          })
        );
      }
    }
    const plainText = allRows.map((r) => r.filter(Boolean).join(" | ")).join("\n");
    return { parsed: parseBrandIntakeRows(allRows), plainText };
  }

  if (ext === "docx") {
    const input = { buffer: await officeTextArchive(buffer, "docx") };
    const { value: html } = await mammoth.convertToHtml(input, {
      externalFileAccess: false, includeEmbeddedStyleMap: false,
      convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
    });
    if (/<table[\s>]/i.test(html)) {
      const tableRows = extractRowsFromHtmlTable(html);
      const fromTable = parseBrandIntakeRows(tableRows);
      if (fromTable.matchedFieldCount >= 2) {
        const needsContext = !fromTable.matchedTemplate || fromTable.matchedFieldCount < 3 || !fromTable.factCard.definition;
        const plainText = aiAvailable && needsContext ? (await mammoth.extractRawText(input)).value.trim() : "";
        return { parsed: fromTable, plainText };
      }
    }
    const plainText = (await mammoth.extractRawText(input)).value.trim();
    return { parsed: parseBrandIntakeText(plainText), plainText };
  }

  if (ext === "doc" || ext === "xls") {
    const isBinaryOle =
      buffer.length >= 4 &&
      buffer[0] === 0xd0 &&
      buffer[1] === 0xcf &&
      buffer[2] === 0x11 &&
      buffer[3] === 0xe0;
    if (isBinaryOle) {
      throw new Error(
        `检测到旧版二进制 .${ext} 文件，请用 Word / WPS / Excel 另存为 .docx、.xlsx 或 .csv 后上传（FlyGEO 下载的 .doc 模板可直接解析）。`
      );
    }
    const decoded = decodeBufferSmart(buffer);
    if (/<table[\s>]/i.test(decoded)) {
      const tableRows = extractRowsFromHtmlTable(decoded);
      const plainText = tableRows.map((r) => r.filter(Boolean).join(" | ")).join("\n");
      return { parsed: parseBrandIntakeRows(tableRows), plainText };
    }
    return { parsed: parseBrandIntakeText(decoded), plainText: decoded };
  }

  if (["csv", "tsv", "md", "markdown", "txt", "json"].includes(ext)) {
    const decoded = decodeBufferSmart(buffer);
    return { parsed: parseBrandIntakeText(decoded), plainText: decoded };
  }

  throw new Error(
    `暂不支持 .${ext || "未知"} 文件，请上传 .docx、.doc（FlyGEO模板）、.xlsx、.csv、.md、.txt 或 .json。`
  );
}

async function extractWithAi(params: {
  engine: TextEngineConfig;
  plainText: string;
  base: ParsedBrandIntake;
}): Promise<{ intake: ParsedBrandIntake; modelUsed: string } | null> {
  const { engine, plainText, base } = params;
  const systemPrompt = `你是 FlyGEO 企业资料结构化抽取引擎。请从用户提供的企业/品牌资料文档中，严谨抽取品牌档案、权威事实卡、产品/FAQ/团队/资质/案例及首批监测问法。
${UNTRUSTED_DATA_POLICY}
规则：
1. 只抽取文档中明确出现或有依据的事实，没有依据的字段必须留空字符串或空数组，绝不编造数字、案例、官网或竞品。
2. 严格输出纯 JSON（不要 markdown 代码块），结构如下：
{
  "profile": {
    "name": "品牌名",
    "aliases": ["别名"],
    "market": "domestic 或 global",
    "identity": "brand_owner 或 dealer 或 service_provider",
    "region": "主营地域",
    "categories": ["品类1"],
    "website": "官网或空",
    "summary": "60-120字简介",
    "competitors": ["竞品1"]
  },
  "factCard": {
    "definition": "品牌定义句",
    "advantages": "差异化优势",
    "suitableFor": "适合人群",
    "notSuitableFor": "不适合人群",
    "keyNumbers": [{"label":"指标","value":"数值","source":"出处","asOf":"YYYY-MM"}],
    "forbiddenWords": ["禁用词"]
  },
  "archive": {
    "legalEntity": "公司全称",
    "products": [{"name":"产品名","targetCustomer":"客群","description":"说明"}],
    "faqs": [{"question":"问题","answer":"回答"}],
    "people": [{"name":"姓名","role":"职务","bio":"简介"}],
    "credentials": [{"title":"证书","validUntil":"YYYY-MM"}],
    "cases": [{"client":"客户","outcome":"成果"}]
  },
  "prompts": [{"text":"自然口语问法","coreKeyword":"核心词","longTailKeyword":"长尾词","intent":"品类推荐|场景痛点|对比评测|口碑避坑","tier":"头部|中部|长尾|品牌词","heatScore":75}],
  "keywords": ["关键词1"]
}`;

  const res = await callTextEngine({
    engine,
    systemPrompt,
    userPrompt: `请抽取以下企业资料：\n\n${wrapUntrusted("上传的企业资料文档", plainText, 7500)}`,
    temperature: 0.25,
    maxTokens: 2800,
    timeoutMs: 45000,
  });

  const start = res.text.indexOf("{");
  const end = res.text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const obj = JSON.parse(res.text.slice(start, end + 1)) as Record<string, unknown>;
  const p = (obj.profile || {}) as Record<string, unknown>;
  const fc = (obj.factCard || {}) as Record<string, unknown>;
  const ar = (obj.archive || {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const ym = now.slice(0, 7);

  const strArr = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => String(x || "").trim()).filter(Boolean) : [];

  const aiPrompts = Array.isArray(obj.prompts)
    ? obj.prompts
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => ({
          text: String(x.text || "").trim(),
          coreKeyword: typeof x.coreKeyword === "string" ? x.coreKeyword.trim() : undefined,
          longTailKeyword:
            typeof x.longTailKeyword === "string" ? x.longTailKeyword.trim() : undefined,
          intent: VALID_INTENTS.includes(x.intent as PromptIntent)
            ? (x.intent as PromptIntent)
            : ("品类推荐" as PromptIntent),
          tier: VALID_TIERS.includes(x.tier as PromptTier)
            ? (x.tier as PromptTier)
            : ("中部" as PromptTier),
          heatScore: Number.isFinite(Number(x.heatScore))
            ? Math.max(20, Math.min(98, Math.round(Number(x.heatScore))))
            : 68,
        }))
        .filter((x) => x.text.length >= 4)
    : [];

  const merged: ParsedBrandIntake = {
    matchedTemplate: base.matchedTemplate,
    matchedFieldCount: Math.max(base.matchedFieldCount, 1),
    profile: {
      name: base.profile.name || String(p.name || "").trim(),
      aliases: base.profile.aliases.length > 0 ? base.profile.aliases : strArr(p.aliases),
      market:
        base.profile.name && base.matchedTemplate
          ? base.profile.market
          : p.market === "global"
            ? ("global" as MarketScope)
            : ("domestic" as MarketScope),
      identity:
        base.profile.name && base.matchedTemplate
          ? base.profile.identity
          : (["brand_owner", "dealer", "service_provider"].includes(String(p.identity))
              ? (p.identity as BrandIdentity)
              : "brand_owner"),
      region: base.profile.region || String(p.region || "").trim(),
      categories:
        base.profile.categories.length > 0 ? base.profile.categories : strArr(p.categories),
      website: base.profile.website || String(p.website || "").trim(),
      summary: base.profile.summary || String(p.summary || "").trim(),
      competitors:
        base.profile.competitors.length > 0 ? base.profile.competitors : strArr(p.competitors),
    },
    factCard: {
      definition: base.factCard.definition || String(fc.definition || "").trim(),
      advantages: base.factCard.advantages || String(fc.advantages || "").trim(),
      suitableFor: base.factCard.suitableFor || String(fc.suitableFor || "").trim(),
      notSuitableFor: base.factCard.notSuitableFor || String(fc.notSuitableFor || "").trim(),
      keyNumbers:
        base.factCard.keyNumbers.length > 0
          ? base.factCard.keyNumbers
          : Array.isArray(fc.keyNumbers)
            ? fc.keyNumbers
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                .map((x, idx) => ({
                  id: `num-ai-${idx}-${Date.now()}`,
                  label: String(x.label || "").trim(),
                  value: String(x.value || "").trim(),
                  source: String(x.source || "企业提供资料").trim(),
                  asOf: String(x.asOf || ym).trim().slice(0, 7),
                }))
                .filter((x) => x.label && x.value)
            : [],
      forbiddenWords:
        base.factCard.forbiddenWords.length > 0
          ? base.factCard.forbiddenWords
          : strArr(fc.forbiddenWords),
      updatedAt: now,
    },
    archive: {
      legalEntity: base.archive.legalEntity || String(ar.legalEntity || "").trim(),
      products:
        base.archive.products.length > 0
          ? base.archive.products
          : Array.isArray(ar.products)
            ? ar.products
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                .map((x, idx) => ({
                  id: `prod-ai-${idx}-${Date.now()}`,
                  name: String(x.name || "").trim(),
                  targetCustomer: String(x.targetCustomer || "").trim(),
                  description: String(x.description || "").trim(),
                }))
                .filter((x) => x.name)
            : [],
      faqs:
        base.archive.faqs.length > 0
          ? base.archive.faqs
          : Array.isArray(ar.faqs)
            ? ar.faqs
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                .map((x, idx) => ({
                  id: `faq-ai-${idx}-${Date.now()}`,
                  question: String(x.question || "").trim(),
                  answer: String(x.answer || "").trim(),
                }))
                .filter((x) => x.question && x.answer)
            : [],
      people:
        base.archive.people.length > 0
          ? base.archive.people
          : Array.isArray(ar.people)
            ? ar.people
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                .map((x, idx) => ({
                  id: `ppl-ai-${idx}-${Date.now()}`,
                  name: String(x.name || "").trim(),
                  role: String(x.role || "").trim(),
                  bio: String(x.bio || "").trim(),
                }))
                .filter((x) => x.name)
            : [],
      credentials:
        base.archive.credentials.length > 0
          ? base.archive.credentials
          : Array.isArray(ar.credentials)
            ? ar.credentials
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                .map((x, idx) => ({
                  id: `cred-ai-${idx}-${Date.now()}`,
                  title: String(x.title || "").trim(),
                  validUntil: String(x.validUntil || "长期有效").trim(),
                }))
                .filter((x) => x.title)
            : [],
      cases:
        base.archive.cases.length > 0
          ? base.archive.cases
          : Array.isArray(ar.cases)
            ? ar.cases
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                .map((x, idx) => ({
                  id: `case-ai-${idx}-${Date.now()}`,
                  client: String(x.client || "").trim(),
                  outcome: String(x.outcome || "").trim(),
                }))
                .filter((x) => x.client && x.outcome)
            : [],
    },
    prompts: base.prompts.length > 0 ? base.prompts : aiPrompts,
    keywords: base.keywords.length > 0 ? base.keywords : strArr(obj.keywords),
    warnings: [],
  };

  if (!merged.profile.name) {
    merged.warnings.push("未能自动识别品牌名称，请在载入后手动补填品牌名。");
  }
  return { intake: merged, modelUsed: res.model };
}

async function handlePost(req: Request, customerId?: string) {
  try {
    const contentType = req.headers.get("content-type") || "";
    let file: File | undefined;
    let rawText = "";
    let useAi = true;
    let primaryEngine: TextEngineConfig | undefined;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const f = form.get("file");
      if (f instanceof File && f.size > 0) file = f;
      rawText = String(form.get("rawText") || "");
      useAi = String(form.get("useAi") || "true") !== "false";
      primaryEngine = safeJsonParse<TextEngineConfig>(String(form.get("primaryEngine") || ""));
    } else {
      const body = (await req.json()) as {
        rawText?: string;
        useAi?: boolean;
        primaryEngine?: TextEngineConfig;
      };
      rawText = String(body.rawText || "");
      useAi = body.useAi !== false;
      primaryEngine = body.primaryEngine;
    }

    if (!file && !rawText.trim()) {
      return NextResponse.json(
        { error: "请上传已填写的企业资料模板，或直接粘贴企业资料文本。" },
        { status: 400 }
      );
    }

    let parsed: ParsedBrandIntake;
    let plainText = rawText.trim();

    if (file) {
      const extracted = await extractIntakeFromFile(file, Boolean(useAi && primaryEngine && isEngineLive(primaryEngine)));
      parsed = extracted.parsed;
      plainText = extracted.plainText || plainText;
    } else {
      parsed = parseBrandIntakeText(rawText);
    }

    let processorMode: "template" | "ai" = "template";
    let modelUsed: string | undefined;

    const needsAiExtraction = !parsed.matchedTemplate || parsed.matchedFieldCount < 3;
    if (useAi && (needsAiExtraction || !parsed.factCard.definition) && primaryEngine && isEngineLive(primaryEngine) && plainText.length >= 20) {
      if (customerId && !primaryEngine.apiKey?.trim() && primaryEngine.id !== "ollama") assertServerKeyBudget(customerId, 1);
      try {
        const aiRes = await extractWithAi({
          engine: primaryEngine,
          plainText,
          base: parsed,
        });
        if (aiRes) {
          parsed = aiRes.intake;
          processorMode = "ai";
          modelUsed = aiRes.modelUsed;
        }
      } catch {
        if (needsAiExtraction) {
          parsed.warnings.push(
            "该文档不是标准模板格式，且 AI 抽取调用失败。建议先下载 FlyGEO 标准模板填写，或检查模型 API Key。"
          );
        }
      }
    } else if (useAi && needsAiExtraction && (!primaryEngine || !isEngineLive(primaryEngine))) {
      parsed.warnings.push(
        "检测到非标准模板文档：下载并使用 FlyGEO 标准模板（Word/Excel/MD）无需大模型即可毫秒级 100% 精准读取；或配置大模型 Key 以自动抽取自由文档。"
      );
    }

    return NextResponse.json({
      processorMode,
      modelUsed,
      fileName: file?.name || "粘贴的企业资料",
      intake: parsed,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "企业资料解析失败" },
      { status: err instanceof BusinessError ? err.status : err instanceof BodyTooLarge ? 413 : err instanceof InvalidOfficeFile ? 400 : 500 }
    );
  }
}

export const POST = workspacePost(handlePost, { upload: true });
