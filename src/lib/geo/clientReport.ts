import { DOMESTIC_PLATFORMS, platformOfAnswer } from "./domesticCoverage";
import { latestModelBatches } from "./measurements";
import type { BrandProfile, DomesticPlatformId, HumanVerdict, MonitorPrompt, ProbeResult } from "@/types/geo";

export const reportPlatforms = DOMESTIC_PLATFORMS.map(({ id, webName, name }) => ({ id, name: webName || name }));
export const verdictLabels: Record<HumanVerdict, string> = {
  correct_recommend: "推荐信息准确", mentioned_not_recommended: "提及但未推荐", incorrect_info: "回答信息有误",
  not_recommended: "明确不推荐", absent: "未提及母品牌",
};
export interface PublicSample {
  platform: DomesticPlatformId;
  model: string;
  channel: "api" | "official_web";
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
export interface PublicQuestion {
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
  options?: DeliveryOptions;
  id: string;
  revision: number;
  date: string;
  url?: string;
}

export function makeClientReport(brand: Pick<BrandProfile, "id" | "name">, prompts: MonitorPrompt[], probes: ProbeResult[]): ClientReportData {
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
      intent: p.intent || "", enabled: p.enabled, samples: [] });
  }
  const counted = new Set<string>();
  const measured = probes.filter(p => {
    if (p.brandId !== brand.id || p.providerMode !== "live" || !p.answerText?.trim() || !questions.has(p.promptText.trim()) || counted.has(p.id)) return false;
    counted.add(p.id);
    return true;
  });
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
    q.samples.push({ platform, model: p.model, channel: p.observationChannel === "official_web" ? "official_web" : "api",
      date: p.createdAt, mentioned: p.mentioned, rank: p.rank ?? null, answer: p.answerText,
      conversation: p.observationUrl || "", links: p.citations || [], providerLinks: p.providerCitations || [],
      ...(p.observationChannel === "official_web" && p.observationDevice ? { device: p.observationDevice } : {}),
      ...(p.humanReview ? { review: { verdict: p.humanReview.verdict, note: p.humanReview.note || "" } } : {}) });
  }
  return { brand: brand.name, questions: [...questions.values()], activity: [...daily.values()].sort((a,b) => a.day.localeCompare(b.day) || a.platform.localeCompare(b.platform)) };
}

// Apply the same allow-list to preview, initial publication and each live update.
export function forDelivery(data:ClientReportData,options:DeliveryOptions):ClientReportData{
  return {...data,questions:data.questions.map(q=>({...q,samples:q.samples.map(s=>({
    ...s,answer:options.originals?s.answer:"",
    links:options.originals?s.links:[],providerLinks:options.originals?s.providerLinks:[],
    conversation:options.originals&&options.conversations?s.conversation:"",
    review:s.review&&{verdict:s.review.verdict,note:options.notes?s.review.note:""}
  }))}))};
}

export function coverageTotals(questions: PublicQuestion[]) {
  const enabled = questions.filter(q => q.enabled);
  const answered = enabled.reduce((n, q) => n + new Set(q.samples.map(s => s.platform)).size, 0);
  return { answered, target: enabled.length * reportPlatforms.length };
}

export function reportIndex(data: ClientReportData) {
  return {
    ...(data.delivery ? { delivery: data.delivery } : {}),
    brand: data.brand,
    activity: data.activity || [],
    questions: data.questions.map(({ samples, ...q }, index) => ({
      ...q,
      index,
      observations: samples.map((s, position) => ({
        position,
        platform: s.platform,
        channel: s.channel,
        device: s.device,
        date: s.date,
        mentioned: s.mentioned,
        model: s.model,
        conversation: s.conversation,
        sources: s.links.length,
        citations: s.providerLinks.length,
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
