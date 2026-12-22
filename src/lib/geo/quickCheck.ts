import { buildEntityMatcher, visibleAnswerText } from "./diagnostics";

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
  const prose = visibleAnswerText(text);
  const match = buildEntityMatcher([brand]);
  if (!match) return { verdict: "待判断", others: [] };
  const names = new Set<string>();
  const add = (raw: string) => {
    const name = raw.replace(/[*_]/g, "").trim();
    if (
      /^[\p{L}\d][\p{L}\d ·&-]{1,29}$/u.test(name) &&
      !match.test(name) &&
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
  const clauses = prose
    .replace(/\*\*/g, "")
    .split(/[。！？!?\n,，;；]/)
    .filter((s) => match.test(s));
  const conditional = prose
    .split(/[。！？!?\n]/)
    .some(
      (line) =>
        /(?:如果|除非|假如|只有|倘若).+[,，]/.test(line) && match.test(line) && /推荐|首选|建议/.test(line),
    );
  let yes = false,
    no = false,
    unclear = conditional;
  for (const clause of clauses) {
    const hit = match.exec(clause)!;
    const prefix = clause.slice(0, hit.index).trim();
    const tail = clause.slice(hit.index + hit[0].length).trim();
    const uncertain =
      /如果|除非|可能|未必|无法|难以|不确定|不一定|不能|是否|没法|并非|不太|不宜|没有|不会|暂不|不作|不做|不是|能否|不敢/.test(
        clause,
      );
    if (uncertain) {
      unclear = true;
      continue;
    }
    if (/^(?:不推荐|不值得推荐|不建议选择|不适合这个项目)$/.test(tail) && !prefix) {
      no = true;
      continue;
    }
    if (/^(?:是(?:我|我们)?的?首选|值得推荐|是第一选择)$/.test(tail) && !prefix) {
      yes = true;
      continue;
    }
    if (
      /不推荐|不建议|避免选择/.test(prefix.slice(-10)) &&
      /(?:不推荐(?:选择)?|不建议(?:选择)?|避免选择)[:：]?\s*$/.test(prefix)
    )
      no = true;
    else if (/不推荐|不建议|不适合/.test(clause)) unclear = true;
    else if (
      /(?:^|我|我们|优先|特别|值得|可以|首先)(?:推荐|首选|建议优先考虑|第一选择是)[:：]?\s*$/.test(prefix)
    )
      yes = true;
  }
  return {
    verdict: !clauses.length
      ? "未提及"
      : (yes && no) || unclear
        ? "待判断"
        : yes
          ? "明确推荐"
          : no
            ? "明确不推荐"
            : "提及",
    others: [...names],
  };
}

export function decisionQuotes(text: string, brand: string) {
  const match = buildEntityMatcher([brand]);
  if (!match) return [];
  const statements = visibleAnswerText(text)
    .split(/[。！？!?\n]/)
    .map((line) => line.trim())
    .filter((line) => match.test(line.replace(/\*\*/g, "")));
  const evidence = statements.filter((line) => /推荐|首选|建议|第一选择|考虑|适合/.test(line));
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
