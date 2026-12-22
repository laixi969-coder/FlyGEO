import type { UserQuestionSource, VoiceChannel } from "@/types/geo";
import { splitCsvRecords } from "./exportText";
import { splitCsvLine } from "./diagnostics";
import { pageKey } from "./verification";

export const voiceChannels: VoiceChannel[] = ["客服咨询", "销售沟通", "用户访谈", "站内搜索", "公开社区"];
export const questionKey = (text: string) => text.normalize("NFKC").trim().toLowerCase();

// Describe what was asked. A monitoring category alone says nothing about the customer's decision.
const inquiries = [
  {
    pattern: /多少钱|怎么(?:收费|计费|算钱)|如何(?:收费|计费)|(?:报价|价格|起步价|费用|运费|单价|收费)(?:是|为|大概|大约)?(?:多少|怎么算|[?？])|how much/i,
    label: "询价",
    check: "核对同地区、同规格的有效价目表，确认计价单位。费用范围未知时，请读者逐项问清是否另收",
  },
  {
    pattern: /(?:能否|能不能|可以|怎么|如何|支持|能).{0,5}退(?:货|款|换|吗|[?？])|退[货款换].{0,12}[?？吗]/,
    label: "询问退换条件",
    check: "核对适用商品的退换规则，说明起算日、例外和费用承担方",
  },
  {
    pattern: /(?:几天|多久|什么时候).{0,6}(?:到|送|发货)|(?:能否|能不能).{0,6}(?:送到|到货|发货)|(?:送到|到货|发货).{0,8}[吗?？]/,
    label: "询问交付时间",
    check: "核对收货地区、下单截止时间和履约记录，区分发货时间与送达时间",
  },
];
export function inquiryFor(text: string) {
  if (/投诉|被拒|拒绝退|不肯退|不给退|还没到账|未到账|已(?:经)?申请退|骗钱/.test(text)) return;
  return inquiries.find(({pattern}) => pattern.test(text));
}

export type SourceInput = Omit<UserQuestionSource, "brandId" | "id">;
export function referenceKey(s: SourceInput) {
  const ref = s.reference.trim();
  return JSON.stringify([s.channel, s.channel === "公开社区" ? pageKey(ref) ?? ref : ref]);
}
const sourceKey = (s: SourceInput) => JSON.stringify([referenceKey(s), questionKey(s.text)]);

export function parseSourceFile(content: string): SourceInput[] {
  const lines = splitCsvRecords(content);
  const header = splitCsvLine(lines.shift() || "");
  for (const field of ["用户原话","核心词","来源渠道","来源编号或链接","提问日期"]) {
    if (!header.includes(field)) throw new Error("CSV 缺少列：" + field);
  }
  return lines.map((line, i) => {
    const cells = splitCsvLine(line);
    if (cells.length !== header.length) throw new Error("CSV 第 " + (i+2) + " 行列数与表头不符。");
    const get = (key: string) => cells[header.indexOf(key)] || "";
    return { text:get("用户原话"), core:get("核心词"), longTail:get("长尾词"), channel:get("来源渠道") as VoiceChannel,
      reference:get("来源编号或链接"), observedOn:get("提问日期") };
  });
}

export function collectSources(brandId: string, existing: UserQuestionSource[], input: SourceInput[], makeId: () => string) {
  const seen = new Set(existing.filter(s => s.brandId === brandId).map(sourceKey));
  const fresh: UserQuestionSource[] = [];
  for (const row of input) {
    const text = row.text.trim(), core = row.core.trim(), reference = row.reference.trim();
    if (!text || !core || !reference || !voiceChannels.includes(row.channel)) throw new Error("请填写原话、核心词和可回查的来源编号或链接。");
    if (text.length > 3000 || core.length > 160 || reference.length > 2000) throw new Error("单条原话、核心词或来源过长，请分条录入。");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.observedOn) || !Number.isFinite(Date.parse(row.observedOn)) || new Date(row.observedOn).toISOString().slice(0,10) !== row.observedOn) throw new Error("请填写有效的原话日期。");
    if (row.channel === "公开社区") {
      let url: URL | undefined;
      try { url = new URL(reference); } catch { /* A public post needs a link. */ }
      if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("公开社区来源需要可回查的网页链接。");
    }
    const key = sourceKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push({ id: makeId(), brandId, core, text, longTail:row.longTail?.trim().slice(0,500), channel:row.channel, reference, observedOn:row.observedOn });
  }
  return fresh;
}

export function groupSources(rows: UserQuestionSource[]) {
  const groups = new Map<string, UserQuestionSource[]>();
  for (const row of rows) {
    const key = questionKey(row.core);
    const current = groups.get(key);
    if (current) current.push(row); else groups.set(key, [row]);
  }
  return [...groups.values()].map(group => {
    const sorted = group.sort((a,b) => b.observedOn.localeCompare(a.observedOn));
    const references = new Set(sorted.map(referenceKey));
    return { core:sorted[0].core, latest:sorted[0].observedOn, references:references.size, rows:sorted };
  }).sort((a,b) => b.references-a.references || b.latest.localeCompare(a.latest));
}

// Text can identify a decision context, never an order or verified business capability.
const contexts = [
  [/送不到就|赶不上就|来不及就/, "交付前提", "先确认最晚收货日和地区，核对是否可取消，未确认时不承诺必达"],
  [/不买了|不再购买|暂不考虑|别再联系|先用旧的/, "暂不购买", "尊重当前选择，停止催单。复盘保留原方案的理由，不推测流失原因"],
  [/已(?:经)?申请退[货款]|申请了退货/, "售后自述", "先查订单、申请时间与处理记录，确认进度后回复，不把申请写成已退款"],
  [/复购了|回购了|又买了/, "复购自述", "回看上次使用场景和这次选择的变化，确认订单后再统计复购"],
  [/送给|送朋友|送礼|伴手礼|生日礼物|纪念日/, "送礼场景", "只在列出的款式中选。用一个共同记忆或收礼人常用物品的配色对照实物样张，说明为什么有纪念意义"],
  [/颜值|好看|配色|质感|仪式感|审美|刻字/, "外观与体验", "用同一光线下的实物图或样品展示材质与细节，让使用者判断是否合意"],
  [/租还是买|租和买|租赁还是购买|买还是租|自购还是租|租还是自购/, "租买比较", "按同一用量和周期核对租金、购置、维护与退出费用，写明各自适用条件"],
  [/换掉|替换|沿用|现有方案|继续用|换供应商/, "更换选择", "把沿用现状列作选项，核对迁移时间、停用损失和新增收益的依据"],
  [/(?<!不)怕.{0,5}加价|(?<!不)担心.{0,5}(?:费用|收费|涨价)/, "费用顾虑", "对照报价和结算条款核对加收条件，分清必付与可选项目"],
] as const;

export function decisionFor(text: string) {
  const context = contexts.find(([pattern, label]) => {
    if ((label.endsWith("自述") || label === "暂不购买") && /[?？吗]|假如|如果|要是|没(?:有)?(?:再买|回购|复购)/.test(text)) return false;
    return pattern.test(text);
  });
  const inquiry = inquiryFor(text);
  if (!context) return inquiry;
  const [, label, check] = context;
  if (!inquiry || label === "暂不购买" || label === "售后自述") return { label, check };
  return { label: label + " · " + inquiry.label, check: inquiry.check + "。" + check };
}
