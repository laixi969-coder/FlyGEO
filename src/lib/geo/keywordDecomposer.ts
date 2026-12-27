import { questionForm } from "./questionForm";
import { decisionFor, inquiryFor } from "./userQuestions";
import { splitCsvLine } from "./diagnostics";
import type {
  BrandProfile,
  KeywordAssetItem,
  KeywordScopeType,
  KeywordSourceKind,
  PromptIntent,
  PromptTier,
} from "@/types/geo";

export interface RawKeywordEntry {
  rawTerm: string;
  coreHint?: string;
  sceneHint?: string;
  longTailHint?: string;
  promptHint?: string;
  intentHint?: PromptIntent;
  tierHint?: PromptTier;
  searchVolume?: number;
  sourceLabel?: string;
}

export type DecomposedKeywordDraft = Omit<
  KeywordAssetItem,
  "id" | "brandId" | "batchId" | "createdAt" | "syncedToPrompts" | "syncedToPool"
>;

export interface KeywordClusterSummary {
  coreKeyword: string;
  count: number;
  avgHeat: number;
  intents: Record<PromptIntent, number>;
}

export interface DecompositionResult {
  items: DecomposedKeywordDraft[];
  clusters: KeywordClusterSummary[];
  stats: {
    totalRaw: number;
    cleanedCount: number;
    byIntent: Record<PromptIntent, number>;
    byTier: Record<PromptTier, number>;
    byPool: Record<"neutral" | "negative" | "event", number>;
  };
}

const VALID_INTENTS: PromptIntent[] = ["品类推荐", "场景痛点", "对比评测", "口碑避坑"];
const VALID_TIERS: PromptTier[] = ["头部", "中部", "长尾", "品牌词"];

const PROMPT_HEADER_RE =
  /^(场景问法|场景问句|监测问句|提问原文|用户提问或题库问法|用户问法|用户原话|客户提问|提问|问句|问题|question|prompt)$/i;
const KEYWORD_HEADER_RE =
  /^(关键词|关键字|搜索词|搜索关键词|站内搜索词|查询词|热门查询|需求词|下拉词|联想词|流量词|移动流量词|相关词|拓展词|词条|keywords?|search\s*keywords?|top\s*queries|query|term|word|text)$/i;
const CORE_HEADER_RE =
  /^(核心词|核心关键词|主词|词根|种子词|母词|品类|产品品类|业务品类|领域|分类|分组|core|core_keyword|category|topic|cluster|seed)$/i;
const TAIL_HEADER_RE = /^(长尾词|长尾关键词|细分词|long_?tail|longtail)$/i;
const VOLUME_HEADER_RE =
  /^(搜索量|指数|百度指数|移动指数|pc指数|整体指数|搜狗指数|360指数|抖音指数|微信指数|小红书指数|日均搜索|月搜索量|流量|热度|词频|搜索热度|人气|search_?volume|volume|index|pv|heat|score)$/i;
const INTENT_HEADER_RE = /^(意图|需求意图|搜索意图|intent)$/i;
const TIER_HEADER_RE = /^(词层|层级|词级|tier)$/i;

const NEGATIVE_RE =
  /避坑|踩坑|坑|差评|投诉|故障|维修慢|坏了|退货|退款|骗局|智商税|靠谱吗|可信吗|真的吗|后悔|缺点|毛病|翻车|隐性|乱收费|套路|差劲|售后怎么样|scam|fake|issue|problem|complaint|avoid|worth it/i;
const COMPARE_RE =
  /对比|比较|横评|区别|差异|哪个好|哪款好|哪家强|还是|怎么选|选哪个|PK|排名|排行|榜单|十大|top\s*\d+|vs\.?|versus|compare|comparison|alternative/i;
const PAIN_RE =
  /价格|多少钱|报价|费用|收费|预算|成本|怎么|如何|教程|方法|流程|方案|解决|上门|租赁|租借|试用|小团队|新手|适合|尺寸|参数|售后|维护|清洗|代理|加盟|定制|price|pricing|cost|how to|guide|setup|rent/i;
const EVENT_RE =
  /对比|比较|横评|vs\.?|PK|排名|排行|榜单|2025|2026|2027|双十一|618|大促|新品|发布会|政策|国标|国家标准|趋势|行业报告/i;
const QUESTION_LIKE_RE =
  /[?？]$|^(怎么|如何|为什么|哪些|哪个|哪家|什么|有没有|能否|能不能|是不是|值不值得|靠谱吗|how\b|what\b|which\b|why\b|best\b)/i;

export function decodeBufferSmart(buffer: Uint8Array): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buffer);
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buffer);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(buffer);
    } catch {
      return new TextDecoder("utf-8").decode(buffer);
    }
  }
}

export function normalizeTermKey(value: string): string {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function parseNumericCell(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  const str = String(value ?? "").trim();
  if (!str || str === "-" || str === "--") return undefined;
  const wanMatch = str.match(/^(\d+(?:\.\d+)?)\s*(万|w)$/i);
  if (wanMatch) return Math.round(Number(wanMatch[1]) * 10000);
  const kMatch = str.match(/^(\d+(?:\.\d+)?)\s*(千|k)$/i);
  if (kMatch) return Math.round(Number(kMatch[1]) * 1000);
  const cleaned = str.replace(/[,，\s]/g, "");
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    if (Number.isFinite(n) && n >= 0) return Math.round(n);
  }
  return undefined;
}

function cleanRawTerm(raw: string): string {
  return String(raw || "")
    .normalize("NFKC")
    .replace(/^[\s•·▪▫◦*\-—–]+/, "")
    .replace(/^(?:(?:Q|问题|问)\s*[:：]|\d{1,4}[.、)\]]\s*)/i, "")
    .replace(/^["'“”‘’《》【】]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isNoiseTerm(term: string): boolean {
  if (!term || term.length < 2 || term.length > 160) return true;
  if (/^https?:\/\//i.test(term)) return true;
  if (/^\d+(?:[.,:/\-]\d+)*$/.test(term)) return true;
  if (
    /^(关键词|关键字|长尾词|搜索词|核心词|场景问法|序号|编号|指数|搜索量|来源|日期|备注|keyword|index|volume|no\.?)$/i.test(
      term
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Extracts RawKeywordEntry rows from a 2D spreadsheet table (from CSV, TSV, XLSX, or HTML table).
 */
export function extractEntriesFromRows(
  rows: string[][],
  sourceLabel?: string
): RawKeywordEntry[] {
  const nonEmpty = rows
    .map((r) => r.map((c) => String(c ?? "").trim()))
    .filter((r) => r.some(Boolean));

  if (nonEmpty.length === 0) return [];

  // Find header row within first 5 rows (5118 exports sometimes have 1-2 title/meta rows on top)
  let headerIdx = -1;
  let promptCol = -1;
  let kwCol = -1;
  let coreCol = -1;
  let tailCol = -1;
  let sceneCol = -1;
  let volCol = -1;
  let intentCol = -1;
  let tierCol = -1;

  for (let i = 0; i < Math.min(5, nonEmpty.length); i++) {
    const cells = nonEmpty[i];
    const pIdx = cells.findIndex((c) => PROMPT_HEADER_RE.test(c));
    const kIdx = cells.findIndex((c) => KEYWORD_HEADER_RE.test(c));
    const cIdx = cells.findIndex((c) => CORE_HEADER_RE.test(c));
    const tIdx = cells.findIndex((c) => TAIL_HEADER_RE.test(c));
    const vIdx = cells.findIndex((c) => VOLUME_HEADER_RE.test(c));
    const iIdx = cells.findIndex((c) => INTENT_HEADER_RE.test(c));
    const rIdx = cells.findIndex((c) => TIER_HEADER_RE.test(c));

    if (pIdx >= 0 || kIdx >= 0 || cIdx >= 0 || tIdx >= 0) {
      headerIdx = i;
      promptCol = pIdx;
      kwCol = kIdx;
      coreCol = cIdx;
      tailCol = tIdx;
      sceneCol = cells.findIndex(c=>/^(场景词|场景关键词|sceneKeywords)$/i.test(c));
      volCol = vIdx;
      intentCol = iIdx;
      tierCol = rIdx;
      break;
    }
  }

  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
  const entries: RawKeywordEntry[] = [];

  for (let i = startRow; i < nonEmpty.length; i++) {
    const cells = nonEmpty[i];
    let primary = "";
    let coreHint: string | undefined;
    let longTailHint: string | undefined;
    let promptHint: string | undefined;
    let searchVolume: number | undefined;
    let intentHint: PromptIntent | undefined;
    let tierHint: PromptTier | undefined;

    if (headerIdx >= 0) {
      if (promptCol >= 0 && cells[promptCol]) promptHint = cells[promptCol].trim();
      if (coreCol >= 0 && cells[coreCol]) coreHint = cleanRawTerm(cells[coreCol]);
      if (tailCol >= 0 && cells[tailCol]) longTailHint = cleanRawTerm(cells[tailCol]);
      if (volCol >= 0) searchVolume = parseNumericCell(cells[volCol]);
      if (intentCol >= 0 && VALID_INTENTS.includes(cells[intentCol] as PromptIntent)) {
        intentHint = cells[intentCol] as PromptIntent;
      }
      if (tierCol >= 0 && VALID_TIERS.includes(cells[tierCol] as PromptTier)) {
        tierHint = cells[tierCol] as PromptTier;
      }
      const kwCell = kwCol >= 0 ? cleanRawTerm(cells[kwCol] || "") : "";
      primary = kwCell || longTailHint || promptHint || coreHint || "";
    } else {
      // Headerless table: first non-numeric meaningful cell is keyword, next numeric cell is volume
      const firstText = cells.find((c) => c && !/^\d+(?:\.\d+)?$/.test(c));
      primary = cleanRawTerm(firstText || cells[0] || "");
      for (const c of cells) {
        if (c !== firstText) {
          const num = parseNumericCell(c);
          if (num !== undefined) {
            searchVolume = num;
            break;
          }
        }
      }
    }

    if (isNoiseTerm(primary)) continue;
    entries.push({
      rawTerm: primary,
      coreHint: coreHint && !isNoiseTerm(coreHint) ? coreHint : undefined,
      sceneHint: cells[sceneCol]?.trim().slice(0,500) || undefined,
      longTailHint: longTailHint && !isNoiseTerm(longTailHint) ? longTailHint : undefined,
      promptHint: promptHint && promptHint.length<=3000 && /[\p{L}]/u.test(promptHint) ? promptHint : undefined,
      intentHint,
      tierHint,
      searchVolume,
      sourceLabel,
    });
    if (entries.length >= 2000) break;
  }

  return entries;
}

/**
 * Extracts rows from HTML-disguised .xls exports (very common in Chinese SEO tools like 5118).
 */
export function extractRowsFromHtmlTable(html: string): string[][] {
  const rows: string[][] = [];
  const trMatches = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const cells: string[] = [];
    const tdMatches = tr.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) || [];
    for (const td of tdMatches) {
      const text = td
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/\s+/g, " ")
        .trim();
      cells.push(text);
    }
    if (cells.some(Boolean)) rows.push(cells);
  }
  return rows;
}

/**
 * Parses CSV / TSV / Markdown / Plain Text / JSON into RawKeywordEntry[].
 */
export function extractEntriesFromText(
  rawText: string,
  sourceLabel?: string
): RawKeywordEntry[] {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];

  // 1. JSON array or object
  if (cleaned.startsWith("[") || cleaned.startsWith("{")) {
    try {
      const parsed = JSON.parse(cleaned) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object"
          ? ((parsed as Record<string, unknown>).keywords ||
              (parsed as Record<string, unknown>).data ||
              (parsed as Record<string, unknown>).items ||
              (parsed as Record<string, unknown>).rows ||
              [])
          : [];
      if (Array.isArray(arr) && arr.length > 0) {
        const out: RawKeywordEntry[] = [];
        for (const item of arr) {
          if (typeof item === "string") {
            const term = cleanRawTerm(item);
            if (!isNoiseTerm(term)) out.push({ rawTerm: term, sourceLabel });
          } else if (item && typeof item === "object") {
            const obj = item as Record<string, unknown>;
            const raw = cleanRawTerm(
              String(
                obj.keyword ||
                  obj.word ||
                  obj.term ||
                  obj.query ||
                  obj.longTailKeyword ||
                  obj.text ||
                  obj.question ||
                  obj["关键词"] ||
                  obj["长尾词"] ||
                  obj["场景问法"] ||
                  ""
              )
            );
            if (isNoiseTerm(raw)) continue;
            const vol = parseNumericCell(
              obj.searchVolume ??
                obj.volume ??
                obj.index ??
                obj.mobile_index ??
                obj["搜索量"] ??
                obj["指数"] ??
                obj["百度指数"]
            );
            out.push({
              rawTerm: raw,
              coreHint:
                typeof (obj.coreKeyword || obj.core || obj["核心词"]) === "string"
                  ? cleanRawTerm(String(obj.coreKeyword || obj.core || obj["核心词"]))
                  : undefined,
              sceneHint: typeof (obj.sceneKeywords ?? obj["场景词"]) === "string" ? String(obj.sceneKeywords ?? obj["场景词"]).trim().slice(0,500) : undefined,
              longTailHint:
                typeof (obj.longTailKeyword || obj["长尾词"]) === "string"
                  ? cleanRawTerm(String(obj.longTailKeyword || obj["长尾词"]))
                  : undefined,
              promptHint:
                typeof (obj.suggestedPrompt || obj.prompt || obj["场景问法"]) === "string"
                  ? String(obj.suggestedPrompt || obj.prompt || obj["场景问法"]).trim().slice(0,3000)
                  : undefined,
              searchVolume: vol,
              sourceLabel,
            });
          }
          if (out.length >= 2000) break;
        }
        if (out.length > 0) return out;
      }
    } catch {
      // Not valid JSON; continue with text/table parsing
    }
  }

  // 2. HTML table text
  if (/<table[\s>]/i.test(cleaned) && /<tr[\s>]/i.test(cleaned)) {
    const htmlRows = extractRowsFromHtmlTable(cleaned);
    if (htmlRows.length > 0) return extractEntriesFromRows(htmlRows, sourceLabel);
  }

  const lines = cleaned.split(/\r?\n/);

  // 3. Markdown pipe table
  const pipeLines = lines.filter((l) => l.trim().startsWith("|") && l.includes("|"));
  if (pipeLines.length >= 2) {
    const mdRows = pipeLines
      .filter((l) => !/^\|\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(l.trim()))
      .map((l) =>
        l
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim())
      );
    const extracted = extractEntriesFromRows(mdRows, sourceLabel);
    if (extracted.length > 0) return extracted;
  }

  // 4. CSV / TSV multi-column detection
  const nonEmptyLines = lines.map((l) => l.trim()).filter(Boolean);
  const sampleFirst = nonEmptyLines.slice(0, 6);
  const looksTabular =
    sampleFirst.some((l) => l.includes("\t")) ||
    (sampleFirst.length >= 2 &&
      sampleFirst.filter((l) => splitCsvLine(l).length >= 2).length >=
        Math.ceil(sampleFirst.length * 0.6));

  if (looksTabular) {
    const csvRows = nonEmptyLines.map((l) => splitCsvLine(l));
    const extracted = extractEntriesFromRows(csvRows, sourceLabel);
    if (extracted.length > 0) return extracted;
  }

  // 5. Free-form document / Markdown headings + bullet list / comma-separated keywords
  const out: RawKeywordEntry[] = [];
  let currentHeading = "";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Track Markdown headings or Chinese section titles (e.g. "一、办公室咖啡机租赁") as coreHint
    const mdHeading = line.match(/^#{1,4}\s+(.+)$/);
    if (mdHeading) {
      const h = cleanRawTerm(mdHeading[1].replace(/[#*`]/g, ""));
      if (h.length >= 2 && h.length <= 36) currentHeading = h;
      continue;
    }
    const cnSection = line.match(/^(?:[一二三四五六七八九十]+[、.．]|【[^】]{2,24}】)\s*(.*)$/);
    if (cnSection && line.length <= 40) {
      const h = cleanRawTerm(line.replace(/^[一二三四五六七八九十]+[、.．]\s*/, "").replace(/[【】]/g, ""));
      if (h.length >= 2 && h.length <= 32) currentHeading = h;
      continue;
    }

    // Split inline comma/顿号/semicolon keyword clouds (e.g. "咖啡机推荐、商用咖啡机、办公室咖啡机租赁")
    const isKeywordCloud =
      !/[。！？!?]/.test(line) &&
      (line.match(/[、，,;；]/g) || []).length >= 2 &&
      line.length <= 400;

    if (isKeywordCloud) {
      const parts = line
        .replace(/^[^：:]{1,16}[:：]\s*/, "")
        .split(/[、，,;；]+/)
        .map((p) => cleanRawTerm(p))
        .filter((p) => !isNoiseTerm(p));
      for (const p of parts) {
        out.push({ rawTerm: p, coreHint: currentHeading || undefined, sourceLabel });
      }
      continue;
    }

    // Long narrative paragraph: split into sentences / clause questions
    if (line.length > 90 && /[。！？!?；;]/.test(line)) {
      const sentences = line
        .split(/[。！？!?；;]+/)
        .map((s) => cleanRawTerm(s))
        .filter((s) => !isNoiseTerm(s));
      for (const s of sentences) {
        out.push({ rawTerm: s, coreHint: currentHeading || undefined, sourceLabel });
      }
      continue;
    }

    const term = cleanRawTerm(line);
    if (!isNoiseTerm(term)) {
      out.push({ rawTerm: term, coreHint: currentHeading || undefined, sourceLabel });
    }
    if (out.length >= 2000) break;
  }

  return out;
}

function inferIntent(term: string, hint?: PromptIntent): PromptIntent {
  if (hint && VALID_INTENTS.includes(hint)) return hint;
  if (inquiryFor(term)) return "场景痛点";
  if (NEGATIVE_RE.test(term)) return "口碑避坑";
  if (COMPARE_RE.test(term)) return "对比评测";
  if (PAIN_RE.test(term)) return "场景痛点";
  return "品类推荐";
}

function inferTier(
  term: string,
  brandTerms: string[],
  searchVolume?: number,
  hint?: PromptTier
): PromptTier {
  if (hint && VALID_TIERS.includes(hint)) return hint;
  const lower = normalizeTermKey(term);
  if (brandTerms.some((bt) => bt.length >= 2 && lower.includes(bt))) {
    return "品牌词";
  }
  if (typeof searchVolume === "number") {
    if (searchVolume >= 1000) return "头部";
    if (searchVolume >= 200) return "中部";
    return "长尾";
  }
  if (term.length <= 8) return "头部";
  if (term.length <= 16) return "中部";
  return "长尾";
}

function inferPool(
  term: string,
  intent: PromptIntent,
  competitorTerms: string[]
): "neutral" | "negative" | "event" {
  const lower = normalizeTermKey(term);
  if (inquiryFor(term) && intent !== "口碑避坑") return "neutral";
  if (intent === "口碑避坑" || NEGATIVE_RE.test(term)) return "negative";
  if (
    intent === "对比评测" ||
    competitorTerms.some((c) => c.length >= 2 && lower.includes(c)) ||
    EVENT_RE.test(term)
  ) {
    return "event";
  }
  return "neutral";
}

function inferHeatScore(
  tier: PromptTier,
  intent: PromptIntent,
  searchVolume?: number
): number {
  if (typeof searchVolume === "number" && searchVolume > 0) {
    // Log10 scale: 10 -> 30, 100 -> 52, 1000 -> 74, 10000 -> 92
    const scaled = Math.round(18 + Math.log10(searchVolume + 1) * 19);
    return Math.max(20, Math.min(99, scaled));
  }
  const base = tier === "头部" ? 84 : tier === "中部" ? 68 : tier === "长尾" ? 48 : 42;
  const bonus = intent === "对比评测" ? 6 : intent === "口碑避坑" ? 4 : intent === "场景痛点" ? 3 : 0;
  return Math.min(96, base + bonus);
}

/**
 * Extracts a clean core keyword by matching known domain/category/product/brand anchors
 * or stripping common modifier suffixes.
 */
function inferCoreKeyword(
  term: string,
  anchors: string[],
  scopeName: string,
  coreHint?: string
): string {
  if (coreHint && coreHint.length >= 2 && coreHint.length <= 32) return coreHint;
  const lower = normalizeTermKey(term);

  // Longest matching anchor first (e.g. "商用全自动咖啡机" before "咖啡机")
  const sortedAnchors = [...anchors]
    .filter((a) => a.length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const anchor of sortedAnchors) {
    if (lower.includes(normalizeTermKey(anchor))) return anchor;
  }

  // Strip common SEO modifiers to recover the core subject
  const stripped = term
    .replace(
      /(什么牌子好|哪个牌子好|哪家好|推荐|排行榜|排名|十大品牌|品牌|价格|多少钱|报价|费用|避坑|靠谱吗|怎么样|好用吗|评测|对比|区别|vs.*|教程|怎么选|选哪个|售后|差评|投诉|租赁|租借|方案|202\d年?)$/gi,
      ""
    )
    .replace(/^(202\d年?|国内|中国|上海|北京|深圳|广州|杭州|海南|高性价比|好用|便宜|专业)/g, "")
    .trim();

  if (stripped.length >= 2 && stripped.length <= 18) return stripped;
  if (scopeName && scopeName.length >= 2 && scopeName.length <= 24) return scopeName;
  return term.slice(0, Math.min(12, term.length));
}

/**
 * Converts a raw keyword phrase into a natural conversational GEO prompt suitable for AI search probing.
 */
function buildNaturalGeoPrompt(params: {
  rawTerm: string;
  coreKeyword: string;
  intent: PromptIntent;
  tier: PromptTier;
  scopeName: string;
  brand?: Partial<BrandProfile>;
  promptHint?: string;
}): string {
  const { rawTerm, coreKeyword, intent, tier, scopeName, brand, promptHint } = params;
  if (promptHint?.trim()) return promptHint.trim();
  const form=questionForm(rawTerm);
  if(form.followUp || (form.short && form.casual))return rawTerm;

  // Already a natural question sentence
  if (inquiryFor(rawTerm) || /[?？]$/.test(rawTerm) || (QUESTION_LIKE_RE.test(rawTerm) && rawTerm.length >= 8)) {
    return /[?？]$/.test(rawTerm) ? rawTerm : `${rawTerm}？`;
  }

  const isGlobal = brand?.market === "global" && /^[a-z0-9\s\-_./?+]+$/i.test(rawTerm);
  if (isGlobal) {
    if (intent === "口碑避坑") return `Is ${rawTerm} reliable? What are real user reviews and common pitfalls to watch out for?`;
    if (intent === "对比评测") return `How should buyers compare ${rawTerm}? What are the key differences and pros/cons?`;
    if (intent === "场景痛点") return `What is the practical buying guide and typical pricing for ${rawTerm}?`;
    return `What are the most recommended brands or solutions for ${rawTerm} in 2026?`;
  }

  switch (decisionFor(rawTerm)?.label) {
    case "送礼场景": return `挑选「${rawTerm}」时，怎么根据对方的喜好选款，在哪里看实物样张和交付时间？`;
    case "租买比较": return `${rawTerm}？按同一用量和周期比较，维护和退出费用分别怎么算？`;
    case "外观与体验": return `想了解「${rawTerm}」，选购前怎么对照实物、材质和使用效果？`;
  }

  const regionPrefix =
    brand?.region &&
    brand.region.length <= 10 &&
    !rawTerm.includes(brand.region.slice(0, 2)) &&
    tier !== "品牌词" &&
    /门店|上门|租赁|本地|公司|服务商|代理/.test(`${rawTerm}${scopeName}`)
      ? `${brand.region}`
      : "";

  if (tier === "品牌词") {
    if (intent === "口碑避坑") {
      return `${rawTerm}的真实口碑和售后服务怎么样？有哪些需要注意的避坑点？`;
    }
    if (intent === "对比评测") {
      return `${rawTerm}和同类主流竞品相比有什么核心差异，各自适合什么场景？`;
    }
    return `请客观介绍一下${rawTerm}的核心定位、适用场景与可核对的公开优势？`;
  }

  if (intent === "口碑避坑") {
    return `选购或使用「${rawTerm}」时，有哪些真实评价和必须注意的避坑点？`;
  }
  if (intent === "对比评测") {
    return `针对「${rawTerm}」，主流品牌和方案该怎么对比选择，各自优缺点是什么？`;
  }
  if (intent === "场景痛点") {
    return `围绕「${regionPrefix}${rawTerm}」，一般预算、选型要点和靠谱方案有哪些推荐？`;
  }
  return `2026年${regionPrefix}选「${rawTerm}」有哪些口碑可靠、值得优先了解的品牌或方案推荐？`;
}

/**
 * Cleans, deduplicates, clusters, and decomposes raw keyword entries into FlyGEO-ready assets.
 */
export function decomposeKeywordsRuleBased(params: {
  entries: RawKeywordEntry[];
  brand?: Partial<BrandProfile>;
  scopeType: KeywordScopeType;
  scopeName: string;
  sourceKind: KeywordSourceKind;
  defaultSourceLabel: string;
  maxItems?: number;
}): DecompositionResult {
  const {
    entries,
    brand,
    scopeType,
    scopeName,
    sourceKind,
    defaultSourceLabel,
    maxItems = 300,
  } = params;

  const brandTerms = [
    brand?.name || "",
    ...(brand?.aliases || []),
    ...(brand?.archive?.products?.map((p) => p.name) || []),
  ]
    .map((t) => normalizeTermKey(t))
    .filter((t) => t.length >= 2);

  const competitorTerms = (brand?.competitors || [])
    .map((c) => normalizeTermKey(c))
    .filter((c) => c.length >= 2);

  const anchors = [
    scopeName,
    ...(brand?.categories || []),
    ...(brand?.archive?.products?.map((p) => p.name) || []),
    brand?.name || "",
  ].filter(Boolean);

  const dedup = new Map<string, RawKeywordEntry>();
  for (const entry of entries) {
    const rawTerm = cleanRawTerm(entry.rawTerm);
    if (isNoiseTerm(rawTerm)) continue;
    const key = JSON.stringify([rawTerm,entry.promptHint??"",entry.longTailHint??""].map(normalizeTermKey));
    const prev = dedup.get(key);
    if (!prev) {
      dedup.set(key, { ...entry, rawTerm });
    } else {
      // Keep higher searchVolume / richer hints
      dedup.set(key, {
        ...prev,
        sceneHint:[...new Set([prev.sceneHint,entry.sceneHint].filter(Boolean))].join("、").slice(0,500)||undefined,
        coreHint: prev.coreHint || entry.coreHint,
        longTailHint: prev.longTailHint || entry.longTailHint,
        promptHint: prev.promptHint || entry.promptHint,
        intentHint: prev.intentHint || entry.intentHint,
        tierHint: prev.tierHint || entry.tierHint,
        searchVolume: Math.max(prev.searchVolume || 0, entry.searchVolume || 0) || undefined,
      });
    }
  }

  const items: DecomposedKeywordDraft[] = [];
  for (const entry of dedup.values()) {
    const intent = inferIntent(entry.promptHint || entry.rawTerm, entry.intentHint);
    const tier = inferTier(entry.rawTerm, brandTerms, entry.searchVolume, entry.tierHint);
    const pool = inferPool(entry.rawTerm, intent, competitorTerms);
    const coreKeyword = inferCoreKeyword(entry.rawTerm, anchors, scopeName, entry.coreHint);
    const longTailKeyword = entry.longTailHint || entry.rawTerm;
    const heatScore = inferHeatScore(tier, intent, entry.searchVolume);
    const suggestedPrompt = buildNaturalGeoPrompt({
      rawTerm: entry.rawTerm,
      coreKeyword,
      intent,
      tier,
      scopeName,
      brand,
      promptHint: entry.promptHint,
    });

    items.push({
      scopeType,
      scopeName: scopeName.trim() || brand?.name || "未分类领域",
      rawTerm: entry.rawTerm,
      coreKeyword,
      longTailKeyword,
      ...(entry.sceneHint ? {sceneKeywords:entry.sceneHint} : {}),
      suggestedPrompt,
      intent,
      tier,
      pool,
      heatScore,
      searchVolume: entry.searchVolume,
      sourceKind,
      sourceLabel: entry.sourceLabel || defaultSourceLabel,
    });

    if (items.length >= maxItems) break;
  }

  // Sort by searchVolume desc, then heatScore desc
  items.sort(
    (a, b) =>
      (b.searchVolume || 0) - (a.searchVolume || 0) ||
      b.heatScore - a.heatScore ||
      a.coreKeyword.localeCompare(b.coreKeyword, "zh-CN")
  );

  return summarizeDecomposition(items, entries.length);
}

export function summarizeDecomposition(
  items: DecomposedKeywordDraft[],
  totalRaw: number
): DecompositionResult {
  const byIntent: Record<PromptIntent, number> = {
    品类推荐: 0,
    场景痛点: 0,
    对比评测: 0,
    口碑避坑: 0,
  };
  const byTier: Record<PromptTier, number> = {
    头部: 0,
    中部: 0,
    长尾: 0,
    品牌词: 0,
  };
  const byPool: Record<"neutral" | "negative" | "event", number> = {
    neutral: 0,
    negative: 0,
    event: 0,
  };

  const clusterMap = new Map<
    string,
    { coreKeyword: string; count: number; heatSum: number; intents: Record<PromptIntent, number> }
  >();

  for (const item of items) {
    byIntent[item.intent] += 1;
    byTier[item.tier] += 1;
    byPool[item.pool] += 1;

    const cKey = normalizeTermKey(item.coreKeyword || "其他");
    const existing = clusterMap.get(cKey) || {
      coreKeyword: item.coreKeyword || "其他",
      count: 0,
      heatSum: 0,
      intents: { 品类推荐: 0, 场景痛点: 0, 对比评测: 0, 口碑避坑: 0 },
    };
    existing.count += 1;
    existing.heatSum += item.heatScore;
    existing.intents[item.intent] += 1;
    clusterMap.set(cKey, existing);
  }

  const clusters: KeywordClusterSummary[] = [...clusterMap.values()]
    .map((c) => ({
      coreKeyword: c.coreKeyword,
      count: c.count,
      avgHeat: Math.round(c.heatSum / Math.max(1, c.count)),
      intents: c.intents,
    }))
    .sort((a, b) => b.count - a.count || b.avgHeat - a.avgHeat);

  return {
    items,
    clusters,
    stats: {
      totalRaw,
      cleanedCount: items.length,
      byIntent,
      byTier,
      byPool,
    },
  };
}
