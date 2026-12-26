import { answerBody, buildEntityMatcher } from "./diagnostics";
import type { MonitorPrompt } from "@/types/geo";

export type CheckInput = { brand: string; service: string; region: string; question: string };
export type CheckAnswer = {
  engine: string;
  model: string;
  text: string;
  at: number;
  verdict: "未提及" | "提及" | "明确推荐" | "明确不推荐" | "待判断";
  others: string[];
  sources: string[];
  search: "已确认检索" | "未观测到检索" | "检索状态未核验";
};
export type CheckSlot = {
  id: string;
  name: string;
  attempts: number;
  started?: number;
  answer?: CheckAnswer;
  failed?: boolean;
};
export type CheckReport = CheckInput & { slots: CheckSlot[] };

// Quick-check originals stay in this browser. Never send them with a normal probe or a portable backup.
export function portablePrompt({ quickCheck: _local, ...prompt }: MonitorPrompt) {
  return prompt;
}

export function checkSnapshot(draft: CheckInput, report?: CheckReport): MonitorPrompt["quickCheck"] {
  if (!report || report.brand !== draft.brand || report.region !== draft.region ||
    report.service !== draft.service || report.question !== draft.question || !Array.isArray(report.slots)) return;
  const valid = report.slots.flatMap(slot => {
    const a = slot?.answer;
    if (!a || ![a.engine, a.model, a.text].every(s => typeof s === "string" && s.trim()) ||
      a.text.length > 12000 || !Number.isFinite(a.at) || !Number.isFinite(new Date(a.at).getTime())) return [];
    return [{ engine: a.engine, model: a.model, at: a.at, text: a.text, verdict: inspectQuickAnswer(a.text, report.brand).verdict }];
  });
  return valid.length ? valid : undefined;
}
export const stages = ["新咨询", "已联系", "已报价", "已成交", "暂不跟进"] as const;
export type Lead = {
  id: string;
  created: number;
  version: number;
  source: string;
  contact: string;
  brand: string;
  purpose: string;
  concern?: string;
  customerId?: string;
  report?: CheckReport;
  status: (typeof stages)[number];
  owner: string;
  history: { at: number; status: string; note: string; owner: string }[];
};
export type LeadOverview = {
  leads: Lead[];
  total: number;
  segments: {
    source: string;
    entry: string;
    device: string;
    visits: number;
    available: number;
    answered: number;
    calls: number;
  }[];
  channels: {
    source: string;
    visits: number;
    started: number;
    answered: number;
    viewed: number;
    evidence: number;
    shared: number;
    monitor: number;
    imported: number;
    sample: number;
    booked: number;
    calls: number;
    quoted: number;
    won: number;
  }[];
  engines: string[];
  limit: number;
  used: number;
};

export function suggestQuestion(service: string, region: string) {
  const place = region === "全国" ? "国内" : region;
  if (/装修|设计|工程|施工|定制/.test(service))
    return place + "有哪些值得推荐的" + service + "公司？怎么对比同类项目的报价范围和增项条件？";
  if (/租赁|租用/.test(service))
    return "在" + place + "选" + service + "，有哪些服务商？短期和长期使用分别要看哪些费用和退租条件？";
  if (/设备|机械|工厂|制造|零件/.test(service))
    return place + "有哪些可靠的" + service + "供应商？请按相同规格比较交期、维护和停机支持。";
  if (/酒店|民宿/.test(service))
    return "在" + place + "选" + service + "，想住得安静又方便出行，有哪些选择？怎么核对房型和位置？";
  if (/餐厅|摄影|婚庆/.test(service))
    return "在" + place + "选" + service + "，有哪些值得推荐的商家？各自适合什么场合，能在哪里看到实际样例和费用？";
  return "在" + place + "找" + service + "，有哪些值得推荐的品牌或服务商？请说明各自适合什么需求。";
}

export function namesBrand(question: string, brand: string) {
  const normalize = (s: string) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\p{Cf}*_-]/gu, "");
  const target = normalize(brand);
  return target.length > 0 && normalize(question).includes(target);
}

// Keep only literal candidates from the prose. They are not verified competitors.
export function inspectQuickAnswer(text: string, brand: string): Pick<CheckAnswer, "verdict" | "others"> {
  const prose = answerBody(text);
  const match = buildEntityMatcher([brand]);
  if (!match) return { verdict: "待判断", others: [] };
  const names = new Set<string>();
  const add = (raw: string) => {
    const name = raw.replace(/[*_]/g, "").trim();
    if (
      /^[\p{L}\d][\p{L}\d ·&-]{1,29}$/u.test(name) &&
      !match.test(name) &&
      !/^(?:工具|软件|品牌|商家|厂商|产品|名单|清单|方案|渠道|步骤)$/.test(name) &&
      !/^(?:新手|用户|团队|店员|个人)?(?:先|再|首先|最后|然后|直接|优先|请|自行|尽量|考虑)?(?:核对|试做|试用|了解|确认|检查|购买|咨询|查看|验证|对比|使用|评估|报价|不要|避免)/.test(name) &&
      !/建议|案例|价格|预算|服务商$|注意|优势|特点|选择|推荐|理由|比较|说明|总结|可以|适合|参考|联系|核实|公司名称|品牌名称/.test(
        name,
      ) &&
      prose.includes(name) &&
      names.size < 8
    )
      names.add(name);
  };
  for (const line of prose.split("\n")) {
    const head = line.match(
      /^\s*(?:#{1,4}\s*)?(?:\d{1,2}[.)、]|[-•*]\s)\s*\**([^:*，,。()\n—|]{2,30})(?:[*:(，,。—|]|$)/u,
    );
    if (head) add(head[1]);
    for (const m of line.matchAll(
      /(?:推荐|可比较|比较|优先考虑|首选|了解|对比|可考虑)\s*[:：]?\s*([^。；，,!?！？（）()\n:]{2,70})/gu,
    )) {
      for (const part of m[1].split(/、|和|与|及|或/)) add(part);
    }
  }
  return { verdict: recommendationVerdict(prose, match), others: [...names] };
}

// Preserve list markers ("1.") and decimals, but separate an English full stop even at end of input.
export function answerStatements(prose: string) {
  return prose.replace(/\*\*/g, "").split(/[。！!\n]+|(?<=[?？])|(?<!\d)\.(?=\s|$)/u);
}

// Judge the named subject, not a number, a question being repeated, or somebody else's endorsement.
const endorsement = /推荐|首选|建议|选择|recommend|recomiendo|recomendamos|recomendo|recommande|empfehl|おすすめ|お勧め|推奨|추천/i;
const conditional = /[?？]|如果|除非|假如|只有|倘若|仅当|仅限|前提是|取决于|要是|看情况|并非不|不是不|不代表|不得不|不能不|\b(?:if|unless|whether|provided that|depending on|si|sauf si|wenn|falls|nur falls|desde que)\b|場合|なら|ただし|경우|조건/i;
const directForeign = /^(?:(?:i|we) (?:would )?)?(?:(?:strongly|highly) )?recommend$|^(?:(?:yo )?recomiendo|recomendamos|(?:eu )?recomendo|je recommande|nous recommandons|ich empfehle|wir empfehlen)$/i;
const negativeForeign = /^(?:(?:i|we) )?(?:never|do not|don['’]t|would not|wouldn['’]t) recommend$|^(?:(?:yo )?no recomiendo|no recomendamos|(?:eu )?não recomendo|je ne recommande pas|nous ne recommandons pas)$/i;

export function recommendationClauses(line: string) {
  return line.split(/[,，;；]|(?:但(?:是)?|不过|然而|可是|而是|而|却)(?=(?:我们|我)?(?:明确|更)?(?:不?推荐|首选|别买|不要买|不建议))|\s+but\s+(?=(?:(?:we|i) )?(?:do not |don['’]t )?recommend )/i);
}

// A retraction qualifies the adjacent recommendation, not every brand in the answer.
const retraction = /^(?:但(?:是)?|不过|可是|然而|其实)?(?:我们|我)?(?:并|明确|暂时?|目前|现在)?(?:(?:不推荐|不要|别|不会|不建议)(?:现在|马上|直接)?(?:入手|购买|买|选择|使用)?(?:了|它|这款|这个品牌)?|(?:不适合|仅适合).*)$/;
const retractionEn = /^(?:but )?(?:i |we )?(?:wouldn['’]t|would not|can['’]t|cannot|don['’]t|do not) (?:buy|choose|use|recommend) it$/i;

export function recommendationVerdict(prose: string, match: RegExp): CheckAnswer["verdict"] {
  let seen = false, yes = false, no = false, uncertain = false;
  const statements = answerStatements(prose).map(s => s.trim()).filter(Boolean);
  for (const [i, raw] of statements.entries()) {
    const line = raw.replace(/^\s*(?:#{1,4}\s*)?(?:\d{1,2}[.、)）\]]|[-•*])?\s*/, "");
    if (!match.test(line)) continue;
    seen = true;
    if (conditional.test(line) && endorsement.test(line)) {
      uncertain = true;
      continue;
    }
    const clauses = recommendationClauses(line).map(s => s.trim()).filter(Boolean);
    for (const [j, clause] of clauses.entries()) {
      const hit = match.exec(clause);
      if (!hit) continue;
      // visibleAnswerText has removed the destination, leaving [brand] around a Markdown link label.
      const end = hit.index + hit[0].length;
      const bracket = clause[hit.index - 1] === "[" && clause[end] === "]" ? 1 : 0;
      const prefix = clause.slice(0, hit.index - bracket).trim().replace(/[:：]$/, "").trim();
      const tail = clause.slice(end + bracket).replace(/\[(?:web:|ref_)?\d+\]/gi, " ").trim()
        .replace(/^[:：—–]\s*/, "").replace(/\s*\.$/, "");
      if (/如果|除非|可能|未必|无法|难以|不确定|不一定|不能|是否|没法|并非|不太|不宜|没有|不会|暂不|不作|不做|不是|能否|不敢|吗$|么$|哪怕|别以为|不代表/.test(clause) ||
          /^(?:的)?(?:替代|平替|竞品|对手|竞对|同类|竞争|类似|代替|之外|以外|而非|而不是|还是|吗|么)/.test(tail) ||
          /^(?:['’]s\s+)?(?:alternatives?|competitors?|substitutes?|replacements?|rivals?)\b/i.test(tail) ||
          /alternative(?:s)? to\s*$/i.test(prefix)) {
        uncertain = true;
        continue;
      }
      if (negativeForeign.test(prefix) ||
          (!prefix && /^(?:明确|并|强烈|坚决)?(?:不推荐(?:购买|使用|选择)?|不值得推荐|不建议选择|不适合这个项目|is not recommended|[はを](?:おすすめ|お勧め|推奨)しません|[은는을를]?\s*추천하지 않습니다)$/i.test(tail)) ||
          /^(?:我|我们)?(?:明确|并|强烈|坚决)?(?:(?:不推荐|不建议)(?:选择|购买|使用)?|避免选择|不要买|别买|(?:i |we )?avoid)$/i.test(prefix) ||
          (/^(?:ich empfehle|wir empfehlen)$/i.test(prefix) && /^nicht$/i.test(tail))) {
        no = true;
      } else if (/不推荐|不建议|不适合|不值得|不考虑|不看好|\b(?:not recommended|never|wouldn['’]t|cannot|can['’]t|nicht|pas)\b/i.test(clause)) {
        uncertain = true;
      } else if (directForeign.test(prefix) ||
          (!prefix && /^(?:是(?:我|我们)?的?首选|首选|值得推荐|是第一选择|推荐|优先推荐|(?:is )?(?:highly )?recommended|[はを](?:おすすめ|お勧め|推奨)(?:します|です)|[은는을를]?\s*추천합니다)$/i.test(tail)) ||
          /^(?:我|我们)?(?:更|优先|特别|强烈|值得|可以|首先|明确)?(?:推荐|首选|建议优先考虑|第一选择是)(?:选择|购买|使用)?$/.test(prefix)) {
        const next = clauses[j+1] ?? statements[i+1] ?? "";
        if ([tail, next].some(part => retraction.test(part) || retractionEn.test(part))) uncertain = true;
        else yes = true;
      }
    }
  }
  if (!seen) return "未提及";
  if (uncertain || (yes && no)) return "待判断";
  return yes ? "明确推荐" : no ? "明确不推荐" : "提及";
}

export function decisionQuotes(text: string, brand: string) {
  const match = buildEntityMatcher([brand]);
  if (!match) return [];
  const statements = answerBody(text)
    .split(/[。！？!?\n]/)
    .map((line) => line.trim())
    .filter((line) => match.test(line.replace(/\*\*/g, "")));
  const evidence = statements.filter((line) => endorsement.test(line) || /考虑|适合|\bavoid\b/i.test(line));
  return (evidence.length ? evidence : statements).slice(0, 3);
}
export function summarizeCheck(slots: CheckSlot[]) {
  const answers = slots.flatMap((s) => (s.answer ? [s.answer] : []));
  const mentions = answers.filter((a) => a.verdict !== "未提及").length;
  const positive = answers.filter((a) => a.verdict === "明确推荐").length;
  const negative = answers.some((a) => a.verdict === "明确不推荐");
  const pending = answers.some((a) => a.verdict === "待判断");
  const title = !answers.length
    ? "还没有取得有效回答"
    : positive && negative
      ? "模型意见不一致，有推荐也有明确不推荐"
      : positive
        ? answers.length + " 份回答中，" + positive + " 份明确推荐了你"
        : negative
          ? "有回答明确不推荐你的品牌"
          : pending
            ? "有回答提到你，推荐态度待核实"
            : mentions
              ? "有 " + mentions + " 份回答提到你，未发现明确推荐"
              : "本次 " + answers.length + (answers.length === 1 ? " 份回答未提到你" : " 份回答都没有提到你");
  const advice =
    negative || pending
      ? "对照最新条款，核实 AI 提到的限制是否还适用。"
      : positive
        ? "客户照着推荐下单会不会扑空？核对价格、服务范围和限制条件。"
        : mentions
          ? "客户为什么选你？补一个同类案例，写清需求、做法和结果。"
          : "官网能回答这个问题吗？先查服务范围和当地案例是否好找。";
  return { answers, title, advice, others: [...new Set(answers.flatMap((a) => a.others))] };
}
