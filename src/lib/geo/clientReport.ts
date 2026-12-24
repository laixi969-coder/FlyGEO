import { DOMESTIC_PLATFORMS, platformOfAnswer } from "./domesticCoverage";
import { latestModelBatches, liveAnswers } from "./measurements";
import { decisionFor } from "./userQuestions";
import { answerSources, comparisonIssue, confirmedCitation, pageKey } from "./verification";
import type { ActionItem, GeoArticle, RecommendationVerdict, BrandProfile, DomesticPlatformId, HumanVerdict, MonitorPrompt, ProbeResult } from "@/types/geo";

export const reportPlatforms = DOMESTIC_PLATFORMS.map(({ id, webName, name }) => ({ id, name: webName || name }));
export const verdictLabels: Record<HumanVerdict, string> = {
  correct_recommend: "推荐信息准确", mentioned_not_recommended: "提及但未推荐", incorrect_info: "回答信息有误",
  not_recommended: "明确不推荐", absent: "未提及母品牌",
};
export interface PublicSample {
  platform: DomesticPlatformId;
  model: string;
  channel: "api" | "official_web" | "unknown";
  recommendation?: RecommendationVerdict;
  date: string;
  mentioned: boolean;
  rank: number | null;
  answer: string;
  conversation: string;
  links: string[];
  providerLinks: string[];
  review?: { verdict: HumanVerdict; note: string };
  device?: "desktop" | "mobile";
}
export interface PublicRetest {
  page: string;
  title: string;
  linked: boolean;
  date: string;
  citation: "同页引用" | "仅正文链接" | "同域线索" | "未命中" | "待核";
  reason: string;
  before: PublicSample[];
  after: PublicSample[];
}
export interface PublicQuestion {
  retests?: PublicRetest[];
  kind?: "自然发现" | "品牌点名" | "产品归属";
  origin?: MonitorPrompt["origin"];
  originalCount?: number;
  seedCount?: number;
  text: string;
  core: string;
  longTail: string;
  intent: string;
  enabled: boolean;
  samples: PublicSample[];
}
export interface DailyCount { day: string; platform: DomesticPlatformId; total: number; hits: number }
export interface DeliveryOptions {
  retests?: boolean;
  issuer: string;
  originals: boolean;
  notes: boolean;
  conversations: boolean;
}
export interface ClientReportData {
  delivery?: DeliveryOptions & { mode: "fixed" | "live"; expires: number };
  brand: string;
  questions: PublicQuestion[];
  activity?: DailyCount[];
}
export function beijingDay(date: string | number) {
  return new Date(new Date(date).getTime() + 8 * 3600000).toISOString().slice(0, 10);
}
export interface ReportUpdate { revision: number; date: string; answered: number; target: number }
export interface ReportHandle {
  mode?: "fixed" | "live";
  expires?: number;
  opens?: number;
  evidence?: number;
  receipt?: { delivered: number; accepted: number | null; reference: string | null };
  options?: DeliveryOptions;
  id: string;
  revision: number;
  date: string;
  url?: string;
}

function publicSample(p: ProbeResult, platform: DomesticPlatformId): PublicSample {
  return {platform, model:p.model, channel:p.observationChannel ?? "unknown", date:p.createdAt,
    mentioned:p.mentioned, rank:p.rank ?? null, recommendation:p.recommendation, answer:p.answerText,
    conversation:p.observationUrl || "", ...answerSources(p),
    ...(p.observationChannel === "official_web" && p.observationDevice ? { device: p.observationDevice } : {}),
    ...(p.humanReview ? { review: { verdict: p.humanReview.verdict, note: p.humanReview.note || "" } } : {})};
}

export function makeClientReport(brand: Pick<BrandProfile, "id" | "name"> & Partial<BrandProfile>, prompts: MonitorPrompt[], probes: ProbeResult[],
  articles:GeoArticle[] = [], actions:ActionItem[] = []): ClientReportData {
  const questions = new Map<string, PublicQuestion>();
  for (const p of prompts.filter((p) => p.brandId === brand.id)) {
    const text = p.text.trim();
    if (!text) continue;
    const existing = questions.get(text);
    if (existing) { existing.enabled ||= p.enabled; continue; }
    questions.set(text, { text, origin: p.origin,
      ...(p.originalSources?.length ? {originalCount:new Set(p.originalSources).size} : {}),
      ...(p.expansionSources?.length ? {seedCount:new Set(p.expansionSources).size} : {}),
      core: p.coreKeyword || "", longTail: p.longTailKeyword || "",
      intent: decisionFor(text)?.label ?? p.intent ?? "", enabled: p.enabled, samples: [] });
  }
  const measured = liveAnswers(probes, brand.id, brand).filter(p => questions.has(p.promptText.trim()));
  const daily = new Map<string, DailyCount>();
  for (const p of measured) {
    const platform = platformOfAnswer(p);
    if (!platform || !Number.isFinite(Date.parse(p.createdAt))) continue;
    const day = beijingDay(p.createdAt), key = day + "/" + platform;
    const row = daily.get(key) || { day, platform, total: 0, hits: 0 };
    row.total++; row.hits += Number(p.mentioned); daily.set(key, row);
  }
  const latest = latestModelBatches(measured);
  for (const p of latest) {
    const q = questions.get(p.promptText.trim());
    const platform = platformOfAnswer(p);
    if (!platform || !q) continue;
    q.kind = p.brandedPrompt ? "品牌点名" : p.productPrompt ? "产品归属" : "自然发现";
    q.samples.push(publicSample(p,platform));
  }
  const byRound = new Map<string, ProbeResult[]>();
  for (const p of measured) if (p.roundId && p.observationChannel==="api") {
    if (!byRound.has(p.roundId)) byRound.set(p.roundId,[]);
    byRound.get(p.roundId)!.push(p);
  }
  for (const a of articles) {
    if (a.brandId!==brand.id || !a.publishedUrl || !a.linkRecordedAt) continue;
    const q = questions.get(a.targetPrompt.trim());
    if (!q) continue;
    const v = a.verification, e = v?.evidence;
    if (!v || !e || e.targetUrl !== a.publishedUrl || (e.recordedAt && e.recordedAt !== a.linkRecordedAt) ||
      (e.revision !== undefined && e.revision !== (a.revision ?? 1)) ||
      !(Date.parse(v.verifiedAt) >= Date.parse(a.linkRecordedAt))) continue;
    const rows = (id?:string)=>(byRound.get(id || "")??[]).filter(p=>p.promptText===a.targetPrompt);
    const before = rows(e.beforeRound), after = rows(e.afterRound);
    const shown = (items:ProbeResult[])=>items.flatMap(p=>{
      const platform = platformOfAnswer(p);
      return platform ? [publicSample(p,platform)] : [];
    });
    const prior = shown(before), current = shown(after);
    if (!current.length) continue;
    const matched = new Map(after.map(p => [p.id, p]));
    const complete = e.samples.length === after.length && new Set(e.samples.map(s => s.probeId)).size === after.length &&
      e.samples.every(s => matched.get(s.probeId)?.model === s.model);
    const reason = e.reason || (e.failed || !complete ? "本轮样本未齐" :
      prior.length!==before.length || current.length!==after.length ? "报告仅含国内平台，原轮次展示不全" :
      !e.beforeRound || e.beforeRound===e.afterRound || before.some(p=>Date.parse(p.createdAt)>=Date.parse(a.linkRecordedAt!)) ||
        after.some(p=>Date.parse(p.createdAt)<Date.parse(a.linkRecordedAt!)) ? "缺少发布前后独立轮次" :
      comparisonIssue(before,after,true));
    const cited = confirmedCitation(a) && e.samples.some(s => {
      const row = matched.get(s.probeId);
      return row && platformOfAnswer(row) && s.kind === "provider" && s.url &&
        pageKey(s.url) === pageKey(a.publishedUrl!) && answerSources(row).providerLinks.includes(s.url);
    });
    (q.retests ??= []).push({page:a.publishedUrl,title:a.title,
      linked:actions.some(t=>t.brandId===brand.id && (t.id===a.actionId || (!a.actionId && t.articleId===a.id)) && t.promptText===a.targetPrompt),
      date:v.verifiedAt, reason, citation:cited ? "同页引用" :
        !complete || e.kind === "provider" ? "待核" :
        e.kind==="link" ? "仅正文链接" : e.kind==="domain" ? "同域线索" : "未命中",
      before:prior,after:current});
  }
  return { brand: brand.name, questions: [...questions.values()], activity: [...daily.values()].sort((a,b) => a.day.localeCompare(b.day) || a.platform.localeCompare(b.platform)) };
}

// Apply the same allow-list to preview, initial publication and each live update.
export function forDelivery(data:ClientReportData,options:DeliveryOptions):ClientReportData{
  const redact = (s:PublicSample):PublicSample=>({
    ...s,answer:options.originals?s.answer:"",
    links:options.originals?s.links:[],providerLinks:options.originals?s.providerLinks:[],
    conversation:options.originals&&options.conversations?s.conversation:"",
    review:s.review&&{verdict:s.review.verdict,note:options.notes?s.review.note:""}
  });
  return {...data,questions:data.questions.map(({retests,...q})=>({...q,samples:q.samples.map(redact),
    ...(options.retests && retests?.length ? {retests:retests.map(r=>({...r,
      page:options.originals?r.page:"",before:r.before.map(redact),after:r.after.map(redact)}))} : {})
  }))};
}

export function coverageTotals(questions: PublicQuestion[]) {
  const enabled = questions.filter(q => q.enabled);
  const answered = enabled.reduce((n, q) => n + new Set(q.samples.map(s => s.platform)).size, 0);
  return { answered, target: enabled.length * reportPlatforms.length };
}

export function sourceStatus(s: PublicSample) {
  if (!s.answer.trim()) return "此版未附原文与来源";
  if (s.review?.verdict === "incorrect_info") return "人工标错，须核对原始资料";
  if (s.providerLinks.length) return "有平台引用，需核对适用条件";
  if (s.links.length) return "有回答内网址，内容待核";
  return "未附来源";
}

export function reportIndex(data: ClientReportData) {
  return {
    ...(data.delivery ? { delivery: data.delivery } : {}),
    brand: data.brand,
    activity: data.activity || [],
    questions: data.questions.map(({ samples, retests, ...q }, index) => ({
      retestCount: retests?.length ?? 0,
      ...q,
      index,
      observations: samples.map((s, position) => ({
        position,
        platform: s.platform,
        channel: s.channel,
        device: s.device,
        date: s.date,
        mentioned: s.mentioned,
        recommendation: s.recommendation,
        model: s.model,
        conversation: s.conversation,
        sources: s.links.length,
        citations: s.providerLinks.length,
        sourceStatus: sourceStatus(s),
        verdict: s.review?.verdict,
      })),
      platforms: reportPlatforms.map(({ id }) => {
        const rows = samples.filter((s) => s.platform === id);
        return {
          id,
          samples: rows.length,
          mentions: rows.filter((s) => s.mentioned).length,
          last: rows.reduce((at, s) => (s.date > at ? s.date : at), ""),
        };
      }),
    })),
  };
}
export type ClientReportIndex = ReturnType<typeof reportIndex>;
