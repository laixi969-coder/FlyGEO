import type { ArticleClaimEvidence, GeoArticle } from "@/types/geo";
import { calendarDate } from "./customerBilling";
import { inspectClaimSignals } from "./diagnostics";
import { safeLink, stripAnswerUrls } from "./sourceLinks";

type Draft = Pick<GeoArticle, "revision" | "title" | "content" | "claimEvidence">;

// Only strip exact legacy template lines in a reading copy. A raw dispatch must stop instead.
export function editorialLine(line: string, targetPrompt?: string) {
  const label = line.trim().replace(/^(?:#{1,6}|[-+*>])\s+/, "").replace(/\*\*/g, "");
  const question = label.match(/^目标问题[：:]\s*(.*)$/)?.[1];
  return (question !== undefined && (targetPrompt === undefined || question === targetPrompt.trim().replace(/\*\*/g, ""))) ||
    /^(?:编辑核对|卖点复核|编辑参考|内部行动建议)\s*·/.test(label) ||
    label === "编辑说明：本地草稿取自本工作区的品牌资料，公开使用前请核对出处。";
}

export function publicTextIssue(text: string) {
  if (text.split(/\r?\n/).some(line => editorialLine(line)) ||
    /(?:内部(?:资料|备注|指令|信息|口径|使用|参考)|仅供内部|禁止外发|不得外发)\s*[：:·】\]]/.test(text.replace(/\*\*/g,"")))
    return "请先从原稿中移除内部资料或编辑提示。";
  if (/https?:\/\/[^\s/]+@|[?&#](?:token|auth|session|access_token|api[_-]?key|signature|password|x-amz-signature)=/i.test(text))
    return "链接可能含登录或授权信息，请先改用公开链接。";
  return "";
}
export type ArticleSentence = {
  position: number;
  sentence: string;
  kind?: string;
  evidence?: ArticleClaimEvidence;
  issue: string;
};

export function evidenceDateValid(date: string, today = calendarDate(), until = "") {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])(?:-\d\d)?$/.test(date)) return false;
  const start = date.length === 7 ? date + "-01" : date;
  const validDay = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  return validDay(start) && start <= today && (!until || (validDay(until) && until >= today));
}

// Allow a wording change only when the surrounding model, conditions and negation survive.
export const comparableTerm = (text: string) => text.replace(/^\s*[#>-]+\s+/, "").replace(/[\s*]/g, "")
  .replace(/[。！；]+$/, "").replace(/(?:可以|支持|可)(?=(?:免费)?(?:试用|刻字|定制))/g, "可");

export const asksForTerms = (text: string) =>
  /^(?:请|建议)?(?:先|提前)?(?:向.{1,10})?(?:确认|询问|咨询|核实|核对|问清)(?:是否|有无|能否)[^，,；;\d]+$/.test(comparableTerm(text));

// A workflow the reader can try is distinct from a feature the product promises.
// Check clauses separately so an initial question cannot excuse a later assertion.
export function promisedFeatures(text: string) {
  const features = new Set<string>();
  for (const clause of comparableTerm(text).split(/[，,。；;！]/)) {
    if (/^(?:若|如果|假如)|[?？]$/.test(clause)) continue;
    const first = clause.search(/支持|提供|内置|自带|具备|一键|(?:可以?|能够?)(?:直接)?(?:批量|自动|无水印|不限量|免费商用|中文配音|商用授权)/);
    if (first < 0 || /是否|能否|能不能|可否|有没有/.test(clause.slice(0, first))) continue;
    for (const m of clause.slice(first).matchAll(/不限量导出|无水印导出|批量(?:制作|生成|导出|发布)|中文配音|自动配音|自动(?:生成)?字幕|(?:一键|自动)生成(?:商品|产品)?(?:短)?视频|一键去水印|免费商用|商用授权/g))
      features.add(m[0].replace("自动生成字幕", "自动字幕"));
  }
  return [...features];
}

// Compare equivalent price formats without converting currencies, quantities or periods.
function normalizeAmounts(text: string) {
  return text.replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])/g, v => v.replaceAll(",", ""))
    .replace(/／/g, "/")
    .replace(/每(人次|小时|公里|人|台|组|月|天|件|份|次|年)(?:费用)?(?:为|是|[:：])?(\d+(?:\.\d+)?(?:万元|美元|欧元|元))/g, "$2/$1")
    .replace(/元每(?=人|台|组|月|天|件|份|次|年|小时|公里)/g, "元/");
}
const amount = /(?:[¥￥$€]\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*(?:万元|美元|欧元|元|[%％]|人|家|倍|小时|天|dB|杯|公里|个月|年|件|份|席|名额))(?:\/(?:人次|小时|公里|人|台|组|月|天|件|份|次|年|[\p{L}]{1,3}))?/gu;
const feeLabel = /(?:起步价|押金|定金|订金|总价|运费|配送费|里程费|服务费|安装费|维修费|租金)(?=(?:为|是|[:：=]|约为)?$)/;
function feeAt(text: string, offset: number) {
  return text.slice(Math.max(0, offset - 12), offset).match(feeLabel)?.[0];
}
const sourceNote = /[（(](?:来源|出处)[：:]([^）)]*)[）)]|(?:^|[，,])(?:来源|出处)[：:](.+)$|\[(?:来源|出处)\]\(([^)]+)\)/g;
const placeholder = /^(?:来源|出处|未知|待核实?|待补充?|暂无|无|未提供|不详|企业提供资料|官方报价|[-—]+|n\/a)$/i;

const service = /(?:免费)?(?:刻字|试用|定制)|免费配送|无条件退款/g;
const edition = /(?:基础|入门|标准|专业|企业|旗舰|付费|免费|试用|高级|个人|团队)版/g;
const negative = /(?:不|未|无法|禁止)(?:支持|可|提供|承诺|含|保证|允许)/;
function termsIssue(claim: string, excerpt: string, features: string[]) {
  const services = claim.match(service) ?? [];
  if (!features.length && !services.length) return "";
  const options = (text:string) => text.replaceAll("自动生成字幕","自动字幕").split(/[，,。；;！]/);
  const source = options(excerpt).filter(s => !/[?？]$|是否|能否|可否/.test(s));
  const statements = options(claim);
  for (const term of new Set([...features,...services])) {
    const quotes = source.filter(s => s.includes(term));
    if (!quotes.length) return "原文未确认相同的服务条款或产品能力";
    for (const sentence of statements.filter(s => s.includes(term))) {
      const agrees = quotes.filter(q => negative.test(q) === negative.test(sentence));
      if (!agrees.length) return "核对该项服务或产品能力的否定条件";
      const plans: string[] = sentence.match(edition) ?? [];
      if (!agrees.some(q => {
        const codes: string[] = q.match(edition) ?? [];
        return plans.every(plan => codes.includes(plan)) && codes.every(code => plans.includes(code));
      })) return "产品版本或适用范围与原文不符";
    }
  }
  return "";
}

function evidenceIssue(row: ArticleClaimEvidence, today: string) {
  const { source, location, quote, sourceDate, permission, scopeChecked } = row;
  if ([source, location, quote].some(s => !s.trim() || placeholder.test(s.trim()))) return "补全资料名称、位置和原文摘录";
  if (/^\w+:\/\//.test(source) && !safeLink(source)) return "请使用可核对的网页地址";
  if (!evidenceDateValid(sourceDate, today)) return "资料日期无效或晚于今天";
  if (!evidenceDateValid(sourceDate, today, row.validUntil)) return "资料已过期或截止日期无效";
  if (permission !== "public") return permission === "internal" ? "仅限内部使用" : "待确认公开授权";
  const text = comparableTerm(row.sentence);
  const origin = comparableTerm(source);
  for (const match of text.matchAll(sourceNote)) {
    const note = match[1] ?? match[2] ?? match[3];
    if (![origin, origin + "，" + sourceDate, origin + "," + sourceDate].includes(note)) return "文中出处或日期与凭据不符";
  }
  const claim = normalizeAmounts(stripAnswerUrls(text.replace(sourceNote, "")));
  const excerpt = normalizeAmounts(comparableTerm(quote));
  const features = promisedFeatures(claim);
  if (features.length) {
    const supported = promisedFeatures(excerpt);
    if (features.some(f => !supported.includes(f))) return "原文未确认相同的产品能力";
  }
  const terms = termsIssue(claim, excerpt, features);
  if (terms) return terms;
  if (/(?:顾客|客户|买家|用户).{0,8}(?:好评|认可|称赞)/.test(claim) && !/好评|认可|称赞/.test(excerpt))
    return "原文未确认对应的用户评价";
  const amounts = [...excerpt.matchAll(amount)];
  for (const m of claim.matchAll(amount)) {
    if (!amounts.some(v => v[0] === m[0])) return "原文未列出相同数值和单位";
    const fee = feeAt(claim, m.index);
    if (fee && !amounts.some(v => v[0] === m[0] && feeAt(excerpt, v.index) === fee)) return "收费项目与原文不符";
  }
  const limit = excerpt.match(/(?:仅限|只限|仅适用(?:于)?|仅(?=[^，,。；;]{1,12}(?:版|会员|用户|账户)))([^，,。；;]{1,20}?)(?=可|提供|支持|享受|有效|免费|[，,。；;]|$)/);
  if (limit && !claim.includes(limit[1])) return "未保留原文适用范围";
  const thresholds = excerpt.match(/(?:满|至少|超过|不少于)\d+(?:\.\d+)?(?:元|件|份|人|台|次)/g);
  if (thresholds?.some(bound => !claim.includes(bound))) return "未保留原文的数量或金额门槛";
  for (const exception of excerpt.matchAll(/(?:^|[，,。；;])([^，,。；;]{1,20})(?:除外|不适用)/g)) {
    if (!claim.includes(exception[1] + "除外") && !claim.includes(exception[1] + "不适用")) return "未保留原文的例外条件";
  }
  const extraFee = /另(?:行)?(?:收|计|付)|加收|单独收费|需额外支付/;
  if (/(?:只|仅)收|费用全包|无(?:其他|额外)费用|一口价/.test(claim) && extraFee.test(excerpt) && !extraFee.test(claim))
    return "原文另有收费条件，不能承诺费用全包";
  if (!features.length && !claim.match(service) && negative.test(excerpt) && !negative.test(claim))
    return "核对原文的否定条件";
  if (!scopeChecked) return "待核对适用范围和例外";
  return "";
}

export function isEvidenceRow(row: ArticleClaimEvidence) {
  return !!row && Number.isSafeInteger(row.revision) && row.revision > 0 &&
    Number.isSafeInteger(row.position) && row.position > 0 &&
    [row.sentence, row.source, row.location, row.quote, row.sourceDate].every(s => typeof s === "string") &&
    (row.validUntil === undefined || typeof row.validUntil === "string") &&
    typeof row.scopeChecked === "boolean" && ["pending", "internal", "public"].includes(row.permission);
}

// Scan every sentence independently, including claims beyond the advisory preview limit.
// A saved binding belongs to one revision, position and exact full sentence.
export function articleSentences(draft: Draft, today = calendarDate()): ArticleSentence[] {
  const evidence = new Map<number, ArticleClaimEvidence>();
  if (Array.isArray(draft.claimEvidence)) for (const row of draft.claimEvidence) {
    if (isEvidenceRow(row) && row.revision === (draft.revision ?? 1)) evidence.set(row.position, row);
  }
  return (draft.title + "\n" + draft.content).split(/\r?\n|(?<=[。！？；])|(?<=[.?!;])\s+/)
    .map(s => s.trim()).filter(Boolean).map((sentence, i) => {
      const position = i + 1;
      const match = evidence.get(position);
      const binding = match?.sentence === sentence ? match : undefined;
      const text = stripAnswerUrls(sentence).replace(/\*\*/g, "");
      if (!binding && asksForTerms(text)) return { position, sentence, issue: "" };
      // “不要伪造顾客评价” describes an editorial instruction. Keep checking other clauses for real claims.
      const opinion = text.replace(/(?:不要|不得|严禁|禁止|切勿|勿|别)(?:伪造|编造|虚构|捏造|(?:将|把)[^，。！？；]{1,15}?(?:写成|冒充|当成|包装成))(?:顾客|客户|消费者|买家|用户)(?:评价|反馈|好评)(?=[，。！？；]|$)/g, "");
      const kind = inspectClaimSignals(sentence)[0]?.kind ||
        (/功效|显著(?:缓解|改善|降低)|有效(?:缓解|改善|预防)|治愈|根治|改善睡眠|缓解疼痛|clinically proven|guaranteed to/i.test(text) ? "效果主张" :
         /(?:顾客|客户|消费者|买家|用户).{0,8}(?:评价|好评|称赞|反馈|认可)|好评率|满意度|customers? (?:say|report)/i.test(opinion) ? "用户评价" :
         /(?:支持|提供|可|可以)(?:免费)?(?:刻字|定制|试用)|免费配送|free trial/i.test(text) ? "服务条款" :
         promisedFeatures(text).length ? "产品能力" :
         /比.{1,12}(?:更快|更好|更省|更低|更高|更便宜)|better than|faster than/i.test(text) ? "比较结论" :
         binding ? "人工标记" : undefined);
      return { position, sentence, kind, evidence: binding, issue: binding ? evidenceIssue(binding, today) : kind ? "待补依据" : "" };
    });
}

export function publicationEvidenceIssue(draft: Draft, today = calendarDate()) {
  const revision = draft.revision ?? 1;
  // Old versions can contain legacy evidence fields. They can neither approve nor block this revision.
  if (draft.claimEvidence !== undefined && (!Array.isArray(draft.claimEvidence) || !draft.claimEvidence.every(row =>
    isEvidenceRow(row) || (Number.isSafeInteger(row?.revision) && row.revision > 0 && row.revision < revision))))
    return "稿件依据格式有误，请重新核对";
  const current = draft.claimEvidence?.filter(row => row.revision === revision) ?? [];
  const sentences = articleSentences(draft, today);
  if (current.length !== sentences.filter(s => s.evidence).length) return "稿件依据与当前正文不匹配，请重新核对";
  const first = sentences.find(s => s.issue);
  return first ? "第 " + first.position + " 句" + first.issue + "，请在稿件工坊核对依据" : "";
}
