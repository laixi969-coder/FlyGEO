import {sourceCards,parsePublisherTitles,type SourceCard} from "./pressReferences";
import { validStation } from "./samplingPlan";
import { safeLink } from "./sourceLinks";
import type { BrandProfile, ConsumerContext, ConsumerPlatformId, MonitorPrompt, ProbeResult } from "@/types/geo";
import { analyzeProbeAnswer } from "./analyzeAnswer";
import { consumerEntry, consumerPlatforms, DOMESTIC_PLATFORMS, enabledQuestions } from "./domesticCoverage";
import { classifyQuestion } from "./diagnostics";
import { consumerReceipt, officialConversation, validConsumerAnswer, validObservationTime } from "./consumerEvidence";
import { liveAnswers } from "./measurements";
import { csvCell } from "./exportText";

export interface WebObservation extends Partial<ConsumerContext> {
  platform: string;
  channel?: "official_web" | "official_app";
  model?: string;
  question: string;
  answer: string;
  sourceUrl?: string;
  observedAt: string;
  sentAt?: string;
  citations?: string[];
  references?: SourceCard[];
  publisherTitles?: string[];
  pressSeal?: string;
  device?: "desktop" | "mobile";
}

export function importWebObservations(input: unknown, brand: BrandProfile, prompts: MonitorPrompt[], existing: ProbeResult[]) {
  if (!Array.isArray(input) || !input.length || input.length > 2000) throw new Error("请提供 1 至 2000 条真实回答。");
  const items: ProbeResult[] = [];
  const seen = new Map<string,string | null>();
  for (const p of existing) {
    if (p.brandId !== brand.id || p.providerMode !== "live") continue;
    const receipt = consumerReceipt(p);
    if (!receipt) continue;
    const answer = p.answerText.trim();
    seen.set(receipt, seen.has(receipt) && seen.get(receipt) !== answer ? null : answer);
  }
  const own = prompts.filter(p => p.brandId === brand.id);
  // Keep disabled historical questions importable and prefer the active copy when both exist.
  const questions = new Map([...own, ...enabledQuestions(own)].map(p => [p.text.trim(), p]));
  let duplicates = 0;
  for (const [index, row] of input.entries()) {
    const fail = (reason: string): never => { throw new Error("第 " + (index + 1) + " 条：" + reason); };
    if (!row || typeof row !== "object") fail("格式无效。");
    const platform = consumerPlatforms.find(p => p.id === row.platform) ?? fail("请选择支持的消费者平台。");
    const channel = row.channel ?? "official_web";
    if (channel !== "official_web" && channel !== "official_app") fail("只能录入官网或官方应用的回答。");
    const url = officialConversation(platform.id, row.sourceUrl);
    if (row.sourceUrl && !url) fail("请复制所选平台带会话编号的 HTTPS 对话网址，不能使用首页或其他网站。");
    const proof = typeof row.proof === "string" ? row.proof.trim() : "";
    if (!url && (channel !== "official_app" || !/^sha256:[0-9a-f]{64}$/.test(proof))) fail("需要官方会话网址，应用无网址时可选原始截图作为本机凭据。");
    const prompt = questions.get(typeof row.question === "string" ? row.question.trim() : "") ?? fail("请使用当前品牌题库中的原题。");
    const answer = typeof row.answer === "string" ? row.answer.trim() : "";
    if (!validConsumerAnswer(prompt.text, answer)) fail("缺少有效回答，不能采纳登录、网络错误或重试提示。");
    if (!validObservationTime(row.observedAt) || (row.sentAt !== undefined &&
        (!validObservationTime(row.sentAt) || Date.parse(row.sentAt) > Date.parse(row.observedAt)))) fail("采样时间无效，请核对发题时间和回答时间。");
    const when = Date.parse(row.observedAt);
    if (row.citations !== undefined && (!Array.isArray(row.citations) || row.citations.length > 200 || row.citations.some((v: unknown) => !safeLink(v)))) fail("回答链接中包含无效网址。");
    if (row.device !== undefined && !["desktop", "mobile"].includes(row.device)) fail("取样设备应为 desktop 或 mobile。");
    if (row.session !== undefined && !["guest", "signed_in", "unknown"].includes(row.session)) fail("登录状态无效。");
    for (const field of [row.region, row.mode, row.model]) {
      if (field !== undefined && (typeof field !== "string" || field.length > 100)) fail("地区、模式和模型各限 100 字。");
    }
    if (row.station !== undefined && !validStation(row.station, row.region)) fail("请提供有效的采集点代号和登记城市。");
    const titles = parsePublisherTitles(row.publisherTitles);
    if (!titles || (titles.length && channel !== "official_web")) fail("请检查平台显示的资料标题。");
    const references=sourceCards(row.references);
    if(row.references!==undefined&&(!Array.isArray(row.references)||row.references.length!==references.length))fail("来源卡片格式有误或重复。");
    const domesticPlatform = DOMESTIC_PLATFORMS.find(p => p.id === platform.id)?.id;
    const entry = channel === "official_web" ? "官网" : "应用";
    const item: ProbeResult = {
      id: "web-" + crypto.randomUUID(), brandId: brand.id, promptId: prompt.id, promptText: prompt.text,
      ...(references.length?{references}:{}),
      ...(titles?.length ? { publisherTitles: titles } : {}),
      ...(typeof row.pressSeal==="string"&&row.pressSeal.length<=50000?{pressSeal:row.pressSeal}:{}),
      domesticPlatform, consumerPlatform: platform.id,
      observationChannel: channel, observationDevice: row.device, observationUrl: url || undefined,
      observationContext: { session: row.session || "unknown", region: row.region?.trim() || "未记录",
        mode: row.mode?.trim() || "未记录", ...(row.station ? { station: row.station } : {}), ...(!url ? { proof } : {}) },
      engineId: (channel === "official_web" ? "web/" : "app/") + platform.id,
      engineName: platform.name + "（" + entry + "）", model: row.model?.trim() || platform.name + " · " + entry + "对话",
      providerMode: "live", searchEvidence: "unverified", ...classifyQuestion(brand, prompt),
      answerText: answer, ...analyzeProbeAnswer(answer, brand, row.citations || []),
      latencyMs: 0, createdAt: new Date(when).toISOString(),
    };
    const key = consumerReceipt(item);
    if (!key) fail("会话证据不完整。");
    if (seen.has(key)) {
      if (seen.get(key) !== answer) fail("同一会话的原文不一致，请核对后再导入。");
      duplicates++;
      continue;
    }
    seen.set(key, answer);
    items.push(item);
  }
  return { items, duplicates };
}

// Independent sessions are counted per surface. Do not pool app, API and web samples.
export function consumerCoverage(brandId: string, prompts: MonitorPrompt[], probes: ProbeResult[], goal: number) {
  const bank = enabledQuestions(prompts.filter(q => q.brandId === brandId));
  const observed = new Map<string, number>();
  for (const p of liveAnswers(probes, brandId).filter(consumerEntry)) {
    const group = JSON.stringify([consumerEntry(p), p.observationChannel, p.promptText.trim()]);
    observed.set(group, (observed.get(group) ?? 0) + 1);
  }
  return consumerPlatforms.map(platform => {
    const questions = bank.map(q => {
      const count = (channel: string) => observed.get(JSON.stringify([platform.id, channel, q.text.trim()])) ?? 0;
      return { text: q.text.trim(), web: count("official_web"), app: count("official_app") };
    });
    return { ...platform, questions, web: questions.filter(q => q.web >= goal).length, app: questions.filter(q => q.app >= goal).length };
  });
}

export function consumerTasks(rows: ReturnType<typeof consumerCoverage>, goal: number, channel: "web" | "app") {
  const tasks = rows.flatMap(r => r.questions.filter(q => q[channel] < goal).map(q =>
    [r.name, channel === "web" ? "官网" : "应用", q.text, q[channel], goal, goal - q[channel], r.id, r.home]));
  return "\uFEFF" + [["平台","入口","原题","已有独立会话","目标份数","仍缺份数","平台 ID","官方网址"], ...tasks]
    .map(row => row.map(csvCell).join(",")).join("\r\n");
}
