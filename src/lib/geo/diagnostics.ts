import { stripAnswerUrls } from "./sourceLinks";
import type {
  BrandProfile,
  ClaimSignal,
  EditorialDimensionKey,
  MonitorPrompt,
  ProbeResult,
  PromptIntent,
  PromptTier,
  SentimentType,
  TextEngineConfig,
} from "@/types/geo";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Latin names can touch Chinese prose, but "Apple" inside "Pineapple" is another word.
const LATIN_WORD_PART = /[\p{Script=Latin}\p{M}\p{N}_]/u;

function namePattern(term: string): string {
  const letters = Array.from(term);
  const before = LATIN_WORD_PART.test(letters[0] || "") ? `(?<!${LATIN_WORD_PART.source})` : "";
  const after = LATIN_WORD_PART.test(letters[letters.length - 1] || "")
    ? `(?!${LATIN_WORD_PART.source})`
    : "";
  return before + escapeRegExp(term) + after;
}

/**
 * Unicode-aware, word-boundary-safe entity matcher.
 * Prevents "Apple" matching "Pineapple" while matching CJK brand names cleanly.
 */
export function buildEntityMatcher(terms: string[]): RegExp | null {
  const names = [
    ...new Set(
      terms
        .filter((t) => typeof t === "string")
        .map((t) => t.normalize("NFKC").trim())
        .filter((t) => t.length >= 2)
    ),
  ];
  return names.length > 0 ? new RegExp(names.map(namePattern).join("|"), "iu") : null;
}

/**
 * Strips Markdown link destinations, reference definitions, HTML tags, and raw URLs
 * so brand mention detection only inspects visible prose (not URL slugs).
 */
export function visibleAnswerText(text: string): string {
  const refs = new Set<string>();
  const prose = String(text || "").replace(/^ {0,3}\[([^\]\n]+)\]:[ \t]*\S[^\n]*$/gm, (_, id) => {
    refs.add(String(id).toLowerCase());
    return " ";
  });
  const labels = prose
    .replace(/\[([^\]\n]+)\]\[([^\]\n]*)\]/g, (match, label, id) =>
      refs.has(String(id || label).toLowerCase()) ? label : match
    )
    .replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "]")
    .replace(/<!--[\s\S]*?-->|<\/?[a-z][a-z0-9-]*(?:\s[^>\n]*)?\/?>/gi, " ");
  return stripAnswerUrls(labels).normalize("NFKC");
}

const POSITIVE_CUES =
  /推荐|首选|值得|口碑好|性价比高|高品质|可靠|专业|领先|好评|扎实|出色|优势|适合|不错|recommended|top choice|reliable|strong/gi;
const NEGATIVE_CUES =
  /不推荐|不建议|避坑|差评|投诉|争议|偏贵|翻车|谨慎|风险|失望|虚假|延误|scam|poor|overpriced|avoid/gi;

const NEGATED_POSITIVE_RE =
  /(?:不|不太|并不|并非|不够|难以|没那么|谈不上)\s*(?:推荐|建议|适合|值得|可靠|专业|出色|不错|领先|首选|高品质|好评|扎实|优势)/g;

/**
 * Sentence-scoped sentiment around entity mentions.
 * Removes negated positive phrases before counting positive cues so negation never flips polarity.
 */
export function analyzeSentimentScoped(prose: string, matcher: RegExp): SentimentType {
  const sentences = prose
    .split(/[。！？!?\n]+/)
    .filter((s) => matcher.test(s));
  const scoped = sentences.join(" ");
  if (!scoped) return "neutral";
  const neg = (scoped.match(NEGATIVE_CUES) || []).length;
  const pos = (scoped.replace(NEGATED_POSITIVE_RE, "").match(POSITIVE_CUES) || []).length;
  if (pos > neg) return "positive";
  if (neg > pos) return "negative";
  return "neutral";
}

export type DiagnosisCode =
  | "corpus_gap"
  | "search_gap"
  | "not_indexed"
  | "inconsistent"
  | "unstable"
  | "stable";

export interface CrossModelDiagnosis {
  code: DiagnosisCode;
  label: string;
  detail: string;
  nextStep: string;
  priority: "高" | "中" | "低";
  samples: number;
  modelCount: number;
  mentionRate: number;
}

const DIAGNOSIS_META: Record<
  DiagnosisCode,
  { label: string; detail: string; nextStep: string; priority: "高" | "中" | "低" }
> = {
  corpus_gap: {
    label: "本轮均未提及",
    detail: "参与本轮探测的模型均未提到品牌，需核对问题贴合度并排查缺失的高权信源。",
    nextStep: "先查看 AI 原话提到了哪些竞品与引用页面，补充可核验事实内容后再复测。",
    priority: "高",
  },
  search_gap: {
    label: "联网侧未提及",
    detail: "不联网模型记得品牌，但联网检索模型未提及，说明最新公开检索页面缺乏品牌覆盖。",
    nextStep: "优先在联网侧引用的高权域名或官网补齐最新评测与 FAQ 数据单元。",
    priority: "高",
  },
  not_indexed: {
    label: "仅联网侧提及",
    detail: "联网检索能查到品牌，但纯内参模型尚未记忆，属于品牌声量仍在爬坡期。",
    nextStep: "保持联网信源信息准确与持续更新，核对联网回答中有无过期参数。",
    priority: "中",
  },
  inconsistent: {
    label: "模型间有差异",
    detail: "部分模型主动推荐了品牌，另一些模型完全未提，反映各生态信源覆盖不均。",
    nextStep: "针对未提及的弱势引擎，去「GEO 行动中心」按其偏好阵地针对性铺稿。",
    priority: "中",
  },
  unstable: {
    label: "本轮提及有波动",
    detail: "各模型均提到过品牌，但多次抽样并非每次都提，推荐稳定性仍有提升空间。",
    nextStep: "强化品牌事实卡关键数字与适用边界表述，保持定期复测观察波动区间。",
    priority: "中",
  },
  stable: {
    label: "本轮稳定提及",
    detail: "所有抽样均提及品牌；注意提及不等于信息完全准确，建议人工核验原话。",
    nextStep: "打开原话抽屉完成人工 5 态核验，确认价格、参数与定位无误。",
    priority: "低",
  },
};

/**
 * 6-tier scientific cross-model diagnosis separating web-retrieval vs non-web engines.
 */
export function diagnoseCrossModel(probesForPrompt: ProbeResult[]): CrossModelDiagnosis | null {
  if (probesForPrompt.length === 0) return null;

  const byEngine = new Map<string, ProbeResult[]>();
  for (const p of probesForPrompt) {
    byEngine.set(p.engineId, [...(byEngine.get(p.engineId) || []), p]);
  }

  const summaries = [...byEngine.values()].map((group) => {
    const mentionedSamples = group.filter((r) => r.mentioned).length;
    return {
      engineId: group[0].engineId,
      retrieval: group[0].retrievalMode || "none",
      samples: group.length,
      mentionedSamples,
      mentionRate: Math.round((mentionedSamples / group.length) * 100),
    };
  });

  const silent = summaries.filter((s) => s.mentionedSamples === 0);
  let code: DiagnosisCode;

  if (silent.length === summaries.length) {
    code = "corpus_gap";
  } else if (silent.length > 0) {
    const speaking = summaries.filter((s) => s.mentionedSamples > 0);
    const allSilentWeb = silent.every((s) => s.retrieval === "web");
    const allSilentNone = silent.every((s) => s.retrieval === "none");
    const allSpeakWeb = speaking.every((s) => s.retrieval === "web");
    const allSpeakNone = speaking.every((s) => s.retrieval === "none");
    if (allSilentNone && allSpeakWeb) code = "not_indexed";
    else if (allSilentWeb && allSpeakNone) code = "search_gap";
    else code = "inconsistent";
  } else {
    code = summaries.every((s) => s.mentionRate === 100) ? "stable" : "unstable";
  }

  const totalSamples = probesForPrompt.length;
  const totalMentioned = probesForPrompt.filter((p) => p.mentioned).length;

  return {
    code,
    ...DIAGNOSIS_META[code],
    samples: totalSamples,
    modelCount: summaries.length,
    mentionRate: Math.round((totalMentioned / totalSamples) * 100),
  };
}

/**
 * Deterministic cross-environment protocol fingerprint (no secrets included).
 * Used to verify whether two probe rounds were executed under identical conditions.
 */
export function computeProtocolHash(params: {
  brand: BrandProfile;
  prompts: MonitorPrompt[];
  engines: TextEngineConfig[];
  samplesPerPrompt: number;
}): string {
  const payload = JSON.stringify({
    v: 5,
    brand: params.brand.name.trim(),
    aliases: [...(params.brand.aliases || [])].sort(),
    prompts: params.prompts.map((p) => p.text.trim()).sort(),
    engines: params.engines
      .map((e) => `${e.id}:${e.model}:${e.retrievalMode || "none"}`)
      .sort(),
    samples: params.samplesPerPrompt,
  });
  // Deterministic 64-bit hex FNV-1a (identical in browser & Node without async subtle crypto)
  let h1 = 0xdeadbeef ^ payload.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0"));
}

const CLAIM_PATTERNS: Array<[ClaimSignal["kind"], RegExp]> = [
  [
    "数据或价格",
    /\d+(?:[.,]\d+)*\s*(?:%|％|元|万元|亿元|美元|人|家|倍|小时|天|dB|杯|million|users|customers)|[¥￥$€]\s*\d/i,
  ],
  [
    "比较结论",
    /行业第一|排名第一|提升\s*\d|降低\s*\d|缩短\s*\d|优于|领先于|高于行业|twice as|\d+(?:\.\d+)?\s*x\s+(?:faster|better|higher)/i,
  ],
  [
    "研究归因",
    /研究表明|调查显示|数据显示|实测显示|据.{1,24}(?:研究|报告|统计)|according to|research (?:shows|suggests)|study (?:found|shows)/i,
  ],
];

/**
 * Advisory source-gap scanner: flags paragraphs containing numbers, comparisons, or research claims
 * that have no accompanying URL citation or explicit Fact-Card attribution.
 */
export function inspectClaimSignals(markdownOrText: string): ClaimSignal[] {
  const blocks = String(markdownOrText || "")
    .split(/\n\s*\n|\r?\n(?=\s*[-*•]\s)/)
    .map((b) => b.trim())
    .filter((b) => b.length >= 12)
    .slice(0, 120);

  const signals: ClaimSignal[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const withoutUrls = block.replace(/https?:\/\/\S+/g, "");
    const match = CLAIM_PATTERNS.find(([, re]) => re.test(withoutUrls));
    if (!match) continue;
    const hasSourceUrl =
      /https?:\/\/[^\s)）\]>,"']+/.test(block) || /口径来源|出处|报告\s*#|SLA|官方报价/.test(block);
    signals.push({
      blockIndex: i + 1,
      kind: match[0],
      excerpt: block.replace(/\s+/g, " ").slice(0, 140),
      hasSourceUrl,
    });
    if (signals.length >= 15) break;
  }
  return signals;
}

export const EDITORIAL_DIMENSIONS: Array<{
  key: EditorialDimensionKey;
  label: string;
  hint: string;
}> = [
  { key: "industry", label: "行业规范", hint: "术语准确、参数符合行业通行标准" },
  { key: "brand", label: "企业口径", hint: "与品牌事实卡定义句、数字和边界一致" },
  { key: "legal", label: "法律法规", hint: "无广告法极限词、无虚假收益或疗效承诺" },
  { key: "ethics", label: "伦理与隐私", hint: "不含个人手机号/身份证或未经授权的客户隐私" },
  { key: "channel", label: "平台规则", hint: "符合知乎/小红书/公众号等发布平台社区规范" },
];

export const HUMAN_VERDICT_META: Record<
  "correct_recommend" | "mentioned_not_recommended" | "incorrect_info" | "not_recommended" | "absent",
  { label: string; tone: string }
> = {
  correct_recommend: { label: "适用场景正确推荐", tone: "bg-[var(--up-soft)] text-[var(--up)]" },
  mentioned_not_recommended: { label: "提及但非推荐", tone: "bg-[var(--panel-2)] text-[var(--ink-2)]" },
  incorrect_info: { label: "推荐信息有误（需修正）", tone: "bg-[var(--down-soft)] text-[var(--down)]" },
  not_recommended: { label: "明确不推荐 / 负面", tone: "bg-[var(--warn-soft)] text-[var(--warn)]" },
  absent: { label: "未提及", tone: "bg-[var(--panel-2)] text-[var(--ink-3)]" },
};

const KEYWORD_HEADER_RE =
  /^(关键词|关键字|搜索词|搜索关键词|站内搜索词|查询词|热门查询|长尾词|长尾关键词|流量词|移动流量词|相关词|下拉词|问题|客户提问|问句|keywords?|search keywords?|top queries|query|question|text|word)$/i;

export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === "," || ch === "\t") && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function inferIntentAndTier(
  text: string,
  brandName: string
): { intent: PromptIntent; tier: PromptTier; heatScore: number } {
  const lower = text.toLowerCase();
  const hasBrand = Boolean(brandName.trim()) && lower.includes(brandName.trim().toLowerCase());
  const intent: PromptIntent = /避坑|坑|靠谱|真实口碑|怎么样|智商税|差评/.test(text)
    ? "口碑避坑"
    : /对比|比较|和.+哪个|怎么选|区别|vs/i.test(text)
      ? "对比评测"
      : /预算|多少钱|价格|售后|小团队|新手|上门|租赁/.test(text)
        ? "场景痛点"
        : "品类推荐";

  const tier: PromptTier = hasBrand
    ? "品牌词"
    : text.length <= 14
      ? "头部"
      : text.length <= 24
        ? "中部"
        : "长尾";

  const heatScore = tier === "头部" ? 84 : tier === "中部" ? 66 : tier === "长尾" ? 36 : 20;
  return { intent, tier, heatScore };
}

/**
 * Parses CSV / TSV / 5118 keyword exports or plain line-by-line customer questions
 * into clean deduplicated MonitorPrompt drafts.
 */
export function parseKeywordImport(
  rawText: string,
  brandName: string
): Array<Pick<MonitorPrompt, "text" | "intent" | "tier" | "heatScore" | "coreKeyword" | "longTailKeyword"> & { updateIntent: boolean; updateTier: boolean }> {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 500);

  if (lines.length === 0) return [];

  const firstCells = splitCsvLine(lines[0]);
  const questionCol = firstCells.findIndex((c) => /^(场景问法|场景问句|监测问句|问题|问句|客户提问|question)$/i.test(c));
  const coreCol = firstCells.findIndex((c) => /^(核心词|核心关键词|关键词)$/.test(c));
  const tailCol = firstCells.findIndex((c) => /^(长尾词|长尾关键词)$/.test(c));
  const intentCol = firstCells.indexOf("意图");
  const tierCol = firstCells.indexOf("词层");
  const kwCol = questionCol >= 0 ? questionCol : firstCells.findIndex((c) => KEYWORD_HEADER_RE.test(c) || c === "核心词");
  const hasHeader = kwCol >= 0;
  const startRow = hasHeader ? 1 : 0;

  const seen = new Set<string>();
  const results: ReturnType<typeof parseKeywordImport> = [];

  for (let i = startRow; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const rawTerm = (hasHeader ? cells[kwCol] : cells[0]) || "";
    const term = rawTerm
      .replace(/^(?:(?:Q|问题|问)\s*[:：]|\d+[.、)])\s*/i, "")
      .trim();
    if (term.length < 3 || term.length > 120) continue;
    const key = term.normalize("NFKC").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const inferred = inferIntentAndTier(term, brandName);
    const intent = cells[intentCol] as PromptIntent;
    const tier = cells[tierCol] as PromptTier;
    const updateIntent = ["品类推荐", "场景痛点", "对比评测", "口碑避坑"].includes(intent);
    const updateTier = ["头部", "中部", "长尾", "品牌词"].includes(tier);
    results.push({ text: term, ...inferred, updateIntent, updateTier,
      intent: updateIntent ? intent : inferred.intent,
      tier: updateTier ? tier : inferred.tier,
      coreKeyword: cells[coreCol] || undefined, longTailKeyword: cells[tailCol] || undefined });
    if (results.length >= 80) break;
  }

  return results;
}
