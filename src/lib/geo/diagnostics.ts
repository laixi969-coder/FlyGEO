import { usesProviderOrigin } from "@/data/engines";
import { extractUrlsFromText, stripAnswerUrls } from "./sourceLinks";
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

type QuestionBrand = Pick<BrandProfile, "name"> & Partial<Pick<BrandProfile, "aliases" | "archive">>;

/** A demand tier describes search volume. Only the named entities or an explicit review set the question type. */
export function classifyQuestion(brand: QuestionBrand, prompt: Pick<MonitorPrompt, "text" | "questionKind">) {
  const text = prompt.text.normalize("NFKC");
  const manual = prompt.questionKind === "brand" || prompt.questionKind === "product" || prompt.questionKind === "natural" || prompt.questionKind === "follow_up"
    ? prompt.questionKind : undefined;
  const brandedPrompt = manual ? manual === "brand" :
    Boolean(buildEntityMatcher([brand.name, ...(brand.aliases ?? [])])?.test(text));
  const productPrompt = manual ? manual === "product" : !brandedPrompt && (
    Boolean(buildEntityMatcher((brand.archive?.products ?? []).map(p => p.name))?.test(text)) ||
    /(?:属于|隶属|出自|由|是)\s*(?:哪[个家]?(?:公司|品牌|厂家|厂商|牌子)|谁)(?:旗下|的|生产|出品|制造|开发|[?？]|$)|谁(?:开发|生产|出品|制造|做)的|(?:谁|哪)家的[?？]?$|who (?:makes|owns|manufactures)\b/i.test(text)
  );
  return { questionKind: manual, brandedPrompt, productPrompt };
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

// Reference headings and attributed source titles are not the model's own advice.
// Link extraction still operates on the original answer.
export function answerBody(text: string) {
  const lines: string[] = [];
  // Detect inline references before URL removal so "来源：https://…" cannot
  // turn into a standalone heading and hide the next recommendation.
  for (const line of String(text || "").normalize("NFKC").replace(/[\u200b-\u200f\ufeff]/g, "").split(/\r?\n/)) {
    const heading = line.trim().replace(/\*\*/g, "").match(
      /^(?:#{1,5}\s*)?(?:参考工具页面|参考资料|参考来源|参考链接|引用来源|参考文献|资料来源|信息来源|来源|sources?|references)\s*(?::\s*(.*))?$/i,
    );
    if (!heading) lines.push(line);
    else if (!heading[1]) break;
  }
  return visibleAnswerText(lines.join("\n"));
}

const POSITIVE_CUES =
  /推荐|首选|值得|口碑好|性价比高|高品质|可靠|专业|领先|好评|扎实|出色|优势|适合|不错|recommended|top choice|reliable|strong/gi;
const NEGATIVE_CUES =
  /不推荐|不建议|避坑|差评|投诉|争议|偏贵|翻车|谨慎|风险|失望|虚假|延误|scam|poor|overpriced|avoid/gi;

const NEGATED_POSITIVE_RE =
  /(?:不|不太|并不|并非|不够|难以|没那么|谈不上|未必|(?:并无|未见|没有)(?:明显)?)\s*(?:推荐|建议|适合|值得|可靠|专业|出色|不错|领先|首选|高品质|好评|扎实|优势)/g;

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
    detail: "本轮取得的回答都未提及品牌，原因未知。",
    nextStep: "先核对问法与品牌业务是否相关，再查看回答和引用。",
    priority: "高",
  },
  search_gap: {
    label: "有检索回执的模型未提及",
    detail: "本轮仅在未观测到检索的模型中看到品牌。现有记录无法解释差异。",
    nextStep: "核对有检索回执的回答引用了哪些页面，检查页面是否适用于本题。",
    priority: "高",
  },
  not_indexed: {
    label: "仅有检索回执的模型提及",
    detail: "未观测到检索的模型在本轮未提及品牌。模型收录情况未知。",
    nextStep: "核对原文与来源，保持题目和模型配置一致再复测。",
    priority: "中",
  },
  inconsistent: {
    label: "模型间有差异",
    detail: "本轮部分模型提到品牌，其他模型未提。仅凭提及情况无法判断推荐原因。",
    nextStep: "逐条对照原文和引用，核对适用对象、地区及有效期。",
    priority: "中",
  },
  unstable: {
    label: "本轮提及有波动",
    detail: "各模型均提到过品牌，但并非每次都提。",
    nextStep: "对照同一模型的多次回答，核查差异能否复现。",
    priority: "中",
  },
  stable: {
    label: "本轮均有提及",
    detail: "所有已取得的回答均提及品牌，推荐态度和信息准确性需另行核验。",
    nextStep: "核对原话中的价格、参数与适用条件。",
    priority: "低",
  },
};

// The monitor describes one round. Never fill a missing response from a previous round.
export function diagnoseCrossModel(history: ProbeResult[]): CrossModelDiagnosis | null {
  const rows = history.filter(p => p.answerText?.trim() && p.providerMode === "live" && p.observationChannel === "api");
  if (!rows.length) return null;
  const last = rows.reduce((a,b) => a.createdAt > b.createdAt ? a : b);
  const protocol = last.promptProtocol || last.protocolHash;
  const samples = last.roundId && protocol ? rows.filter(p =>
    p.brandId === last.brandId && p.promptText === last.promptText && p.providerMode === last.providerMode &&
    p.roundId === last.roundId && (p.promptProtocol || p.protocolHash) === protocol
  ) : [last];

  const byModel = new Map<string, ProbeResult[]>();
  for (const p of samples) {
    const key = JSON.stringify([p.engineId, p.model]);
    if (!byModel.has(key)) byModel.set(key, []);
    byModel.get(key)!.push(p);
  }
  const groups = [...byModel.values()];
  const silent = groups.filter(group => !group.some(p => p.mentioned));
  const speaking = groups.filter(group => group.some(p => p.mentioned));
  const allSearched = (groups: ProbeResult[][]) => groups.every(g => g.every(p => p.searchEvidence === "confirmed"));
  const noneObserved = (groups: ProbeResult[][]) => groups.every(g => g.every(p => p.searchEvidence === "not_observed"));
  const totalSamples = samples.length;
  const totalMentioned = samples.filter(p => p.mentioned).length;
  let code: DiagnosisCode;
  if (!speaking.length) code = "corpus_gap";
  else if (!silent.length) code = totalMentioned === totalSamples ? "stable" : "unstable";
  else if (noneObserved(silent) && allSearched(speaking)) code = "not_indexed";
  else if (allSearched(silent) && noneObserved(speaking)) code = "search_gap";
  else code = "inconsistent";

  return {
    code,
    ...DIAGNOSIS_META[code],
    samples: totalSamples,
    modelCount: groups.length,
    mentionRate: Math.round((totalMentioned / totalSamples) * 100),
  };
}

/**
 * Deterministic cross-environment protocol fingerprint (no secrets included).
 * Used to verify whether two probe rounds were executed under identical conditions.
 */
export function computeProtocolHash(params: {
  brand: Pick<BrandProfile, "name" | "market" | "region" | "aliases">;
  prompts: Pick<MonitorPrompt, "text">[];
  engines: (Pick<TextEngineConfig, "id" | "model" | "retrievalMode" | "probeWebSearch"> & { baseUrl?: string })[];
  samplesPerPrompt: number;
}): string {
  const payload = JSON.stringify({
    v: 6,
    brand: params.brand.name.trim(),
    market: params.brand.market,
    region: params.brand.region?.trim() || "",
    aliases: [...(params.brand.aliases || [])].sort(),
    prompts: params.prompts.map((p) => p.text.trim()).sort(),
    engines: params.engines
      .map((e) => {
        const key = `${e.id}:${e.model}:${e.retrievalMode || "none"}` +
          (e.probeWebSearch === true && e.retrievalMode === "web" ? ":native-search-v1" : "");
        // Preserve the fingerprint for preset connections. Never persist a custom URL or its query.
        if (!e.baseUrl || usesProviderOrigin({id:e.id, baseUrl:e.baseUrl})) return key;
        try {
          const url = new URL(e.baseUrl);
          return key + ":" + url.origin + url.pathname.replace(/\/+$/, "");
        } catch { return key + ":invalid"; }
      })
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
  ["消费动机", /(?:顾客|买家|消费者|用户|客户).{0,24}(?:都是因为|就是因为|之所以|真正想要|其实是|都怕|都担心|嫌贵)|(?:询价|问价|问价格|问多少钱|没回[复音]).{0,8}(?:说明|代表|就是|意味着)/],
  ["限时限量", /仅剩|限时|限量|最后.{0,5}(?:名额|席|份|件|小时)|错过.{0,6}(?:再等|没有|涨价)/],
  ["服务承诺", /(?:可|支持|提供|免费)(?:以|先|免费)?试用|(?:费用|报价|起步价)(?:已|均|都)?包[含括]|必赔|包赔|保证.{0,8}(?:送达|到货|退款|有效)|无条件退|不满意.{0,5}退|超时.{0,6}(?:赔|免单)|[0-9一二三四五六七八九十]+天无理由/],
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
    /(?:买家|顾客|客户|用户)(?:普遍|一致|纷纷)(?:反馈|表示|认为|认可)|研究表明|调查显示|数据显示|实测(?:显示|来看)|据.{1,24}(?:研究|报告|统计)|according to|research (?:shows|suggests)|study (?:found|shows)/i,
  ],
];

/**
 * Advisory source-gap scanner: flags factual claims and promises
 * that have no accompanying URL citation or explicit Fact-Card attribution.
 */
export function inspectClaimSignals(markdownOrText: string): ClaimSignal[] {
  const blocks = String(markdownOrText || "")
    .split(/\r?\n|(?<=[。！？；])/)
    .map((b) => b.trim())
    .filter(Boolean)
    .slice(0, 120);

  const signals: ClaimSignal[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const withoutUrls = stripAnswerUrls(block);
    const match = CLAIM_PATTERNS.find(([, re]) => re.test(withoutUrls));
    if (!match) continue;
    // A vague attribution such as “官方报价” is not a retrievable reference.
    const hasSourceUrl = extractUrlsFromText(block).length > 0 ||
      /(?:口径来源|出处|来源)[：:]\s*(?!暂无|未知|待补|未填|企业提供资料|官方报价|无(?:[。；，\s]|$))[^\s。；，]{2,}/.test(block);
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
): Array<Pick<MonitorPrompt, "text" | "intent" | "tier" | "heatScore" | "coreKeyword" | "longTailKeyword" | "sceneKeywords"> & { enabled?:false;updateIntent: boolean; updateTier: boolean }> {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 500);

  if (lines.length === 0) return [];

  const firstCells = splitCsvLine(lines[0]);
  const questionCol = firstCells.findIndex((c) => /^(场景问法|场景问句|监测问句|问题|问句|客户提问|提问原文|用户提问或题库问法|用户原话|question)$/i.test(c));
  const coreCol = firstCells.findIndex((c) => /^(核心词|核心关键词|关键词)$/.test(c));
  const stateCol=firstCells.indexOf("状态");
  const sceneCol = firstCells.findIndex(c=>/^(场景词|场景关键词|sceneKeywords)$/i.test(c));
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
    if (!/[\p{L}]/u.test(term) || term.length > 3000) continue;
    const key = term.normalize("NFKC").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const inferred = inferIntentAndTier(term, brandName);
    const intent = cells[intentCol] as PromptIntent;
    const tier = cells[tierCol] as PromptTier;
    const updateIntent = ["品类推荐", "场景痛点", "对比评测", "口碑避坑"].includes(intent);
    const updateTier = ["头部", "中部", "长尾", "品牌词"].includes(tier);
    results.push({ text: term, ...inferred, updateIntent, updateTier,
      ...(["候选","待验证","词库补充","未入题库"].includes(cells[stateCol])?{enabled:false as const}:{}),
      intent: updateIntent ? intent : inferred.intent,
      tier: updateTier ? tier : inferred.tier,
      ...(cells[sceneCol] ? {sceneKeywords:cells[sceneCol].slice(0,500)} : {}),
      coreKeyword: cells[coreCol] || undefined, longTailKeyword: cells[tailCol] || undefined });
    if (results.length >= 80) break;
  }

  return results;
}
