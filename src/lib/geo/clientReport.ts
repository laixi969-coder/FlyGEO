import { DOMESTIC_PLATFORMS, apiPlatforms, consumerEntry, consumerPlatforms, platformOfAnswer } from "./domesticCoverage";
import { distinctSamples, entrySignature, hasSamplingChannel, latestModelBatches, liveCandidates } from "./measurements";
import { isConversationPath, officialConversation } from "./consumerEvidence";
import { rivalRecommendations } from "./analyzeAnswer";
import { safeLink } from "./sourceLinks";
import { questionForm } from "./questionForm";
import { promptTerms, type ExtraTerm } from "./keywordDirectory";
import { decisionFor } from "./userQuestions";
import { answerSources, comparisonIssue, confirmedCitation, pageKey } from "./verification";
import type { ActionItem, GeoArticle, RecommendationVerdict, BrandProfile, DomesticPlatformId, HumanVerdict, MonitorPrompt, ProbeResult } from "@/types/geo";

// Report scopes are an explicit allow-list. Pre-existing links remain domestic-only.
export type ReportPlatformId = DomesticPlatformId | (typeof apiPlatforms)[number]["id"];
export const domesticReportIds: ReportPlatformId[] = DOMESTIC_PLATFORMS.map(p => p.id);
export const reportPlatforms = [...DOMESTIC_PLATFORMS.map(({ id, name }) => ({ id, name })), ...apiPlatforms];

export function parseReportPlatforms(input: unknown): ReportPlatformId[] {
  if (input === undefined) return domesticReportIds;
  if (!Array.isArray(input) || !input.length || input.length > reportPlatforms.length) throw Error("请选择报表平台");
  const ids = reportPlatforms.map(p => p.id).filter(id => input.includes(id));
  if (ids.length !== input.length) throw Error("报表平台无效或重复");
  return ids;
}

function reportPlatform(row: ProbeResult): ReportPlatformId | undefined {
  // An aggregator is its own sampling entry, not the vendor's consumer website.
  if (row.apiOrigin === "custom") return;
  if (row.observationChannel === "official_web" || row.observationChannel === "official_app")
    return consumerPlatforms.find(p => p.id === consumerEntry(row))?.id;
  const connection = row.connectionId ?? row.engineId?.split("/")[0];
  const api = apiPlatforms.find(p => p.id === connection);
  if (api) return row.observationChannel === "api" ? api.id : undefined;
  return platformOfAnswer(row);
}

export const verdictLabels: Record<HumanVerdict, string> = {
  correct_recommend: "推荐信息准确", mentioned_not_recommended: "提及但未推荐", incorrect_info: "回答信息有误",
  not_recommended: "明确不推荐", absent: "未提及母品牌",
};
export interface PublicSample {
  gap?: "rival" | "official";
  platform: ReportPlatformId;
  model: string;
  channel: "api" | "official_web" | "official_app" | "unknown";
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
  kind?: "自然发现" | "品牌点名" | "产品归属" | "需上文";
  origin?: MonitorPrompt["origin"];
  originalCount?: number;
  seedCount?: number;
  text: string;
  scene?: string;
  derived?: string;
  core: string;
  longTail: string;
  intent: string;
  enabled: boolean;
  samples: PublicSample[];
}
export interface DailyCount { channel?: PublicSample["channel"]; day: string; platform: ReportPlatformId; total: number; hits: number }
export interface DeliveryOptions {
  inventory?: boolean;
  consumer?: boolean;
  platformIds?: ReportPlatformId[];
  retests?: boolean;
  issuer: string;
  originals: boolean;
  notes: boolean;
  conversations: boolean;
}
export interface ClientReportData {
  inventory?: ExtraTerm[];
  platformIds?: ReportPlatformId[];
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

function publicSample(p: ProbeResult, platform: ReportPlatformId): PublicSample {
  return {platform, model:p.model, channel:p.observationChannel ?? "unknown", date:p.createdAt,
    mentioned:p.mentioned, rank:p.rank ?? null, recommendation:p.recommendation, answer:p.answerText,
    conversation:consumerEntry(p) ? p.observationUrl || "" : "", ...answerSources(p),
    ...(consumerEntry(p) && p.observationDevice ? { device: p.observationDevice } : {}),
    ...(p.humanReview ? { review: { verdict: p.humanReview.verdict, note: p.humanReview.note || "" } } : {})};
}

export function makeClientReport(brand: Pick<BrandProfile, "id" | "name"> & Partial<BrandProfile>, prompts: MonitorPrompt[], probes: ProbeResult[],
  articles:GeoArticle[] = [], actions:ActionItem[] = [], platformIds = domesticReportIds): ClientReportData {
  function selectedPlatform(row: ProbeResult) {
    const id = reportPlatform(row);
    return id && platformIds.includes(id) ? id : undefined;
  }
  const questions = new Map<string, PublicQuestion>();
  const originals = new Map<string,Set<string>>();
  const seeds = new Map<string,Set<string>>();
  for (const p of prompts.filter((p) => p.brandId === brand.id)) {
    const text = p.text.trim();
    if (!text) continue;
    const q = questions.get(text) ?? { ...promptTerms(p,brand.categories), origin:p.origin,
      intent:decisionFor(text)?.label ?? p.intent ?? "",enabled:p.enabled,samples:[] } as PublicQuestion;
    q.enabled ||= p.enabled;
    for(const [ids,group,key] of [[p.originalSources,originals,"originalCount"],[p.expansionSources,seeds,"seedCount"]] as const) {
      if (!ids?.length) continue;
      const seen=group.get(text)??new Set<string>();
      ids.forEach(id=>seen.add(id));
      group.set(text,seen);
      q[key]=seen.size;
    }
    questions.set(text,q);
  }
  const candidates = liveCandidates(probes, brand.id, brand).filter(p => questions.has(p.promptText.trim()));
  const measured = distinctSamples(candidates);
  const daily = new Map<string, DailyCount>();
  for (const p of measured) {
    const platform = selectedPlatform(p);
    if (!platform || !hasSamplingChannel(p) || !Number.isFinite(Date.parse(p.createdAt))) continue;
    const day = beijingDay(p.createdAt), key = day + "/" + platform + "/" + p.observationChannel;
    const row = daily.get(key) || { day, platform, channel: p.observationChannel, total: 0, hits: 0 };
    row.total++; row.hits += Number(p.mentioned); daily.set(key, row);
  }
  // Select the latest round before resolving conflicting slots so an invalid new round cannot revive an old win.
  const latest = latestModelBatches(candidates);
  const official = safeLink(brand.website)?.hostname.replace(/^www\./, "");
  const mixedKinds = new Set<PublicQuestion>();
  for (const p of latest) {
    const q = questions.get(p.promptText.trim());
    const platform = selectedPlatform(p);
    if (!platform || !q) continue;
    const kind = questionForm(q.text,p.questionKind).followUp ? "需上文" : p.brandedPrompt ? "品牌点名" : p.productPrompt ? "产品归属" : "自然发现";
    if (q.kind && q.kind !== kind) mixedKinds.add(q);
    q.kind = mixedKinds.has(q) ? undefined : kind;
    const sample = publicSample(p,platform);
    if (p.recommendation !== "明确推荐" && hasSamplingChannel(p)) {
      if (brand.competitors?.length && rivalRecommendations(p, {
        name: brand.name, aliases: brand.aliases ?? [], competitors: brand.competitors,
      }).length) sample.gap = "rival";
      else if (official && sample.channel === "api" && sample.providerLinks.some(link => {
        const host = new URL(link).hostname;
        return host === official || host.endsWith("." + official);
      })) sample.gap = "official";
    }
    q.samples.push(sample);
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
      const platform = selectedPlatform(p);
      return platform ? [publicSample(p,platform)] : [];
    });
    const prior = shown(before), current = shown(after);
    // Never attribute a different platform's outcome to the visible subset.
    if (!current.length || prior.length !== before.length || current.length !== after.length) continue;
    const matched = new Map(after.map(p => [p.id, p]));
    const complete = e.samples.length === after.length && new Set(e.samples.map(s => s.probeId)).size === after.length &&
      e.samples.every(s => matched.get(s.probeId)?.model === s.model);
    const reason = e.reason || (e.failed || !complete ? "本轮样本未齐" :
      !e.beforeRound || e.beforeRound===e.afterRound || before.some(p=>Date.parse(p.createdAt)>=Date.parse(a.linkRecordedAt!)) ||
        after.some(p=>Date.parse(p.createdAt)<Date.parse(a.linkRecordedAt!) ||
          Date.parse(p.createdAt)>Date.parse(v.verifiedAt)) ? "缺少发布前后独立轮次" :
      comparisonIssue(before,after,true) || (entrySignature(before)!==entrySignature(after) ? "连接入口已变化" : ""));
    const cited = confirmedCitation(a) && e.samples.some(s => {
      const row = matched.get(s.probeId);
      return row && selectedPlatform(row) && s.kind === "provider" && s.url &&
        pageKey(s.url) === pageKey(a.publishedUrl!) && answerSources(row).providerLinks.includes(s.url);
    });
    (q.retests ??= []).push({page:a.publishedUrl,title:a.title,
      linked:actions.some(t=>t.brandId===brand.id && (t.id===a.actionId || (!a.actionId && t.articleId===a.id)) && t.promptText===a.targetPrompt),
      date:v.verifiedAt, reason, citation:cited ? "同页引用" :
        !complete || e.kind === "provider" ? "待核" :
        e.kind==="link" ? "仅正文链接" : e.kind==="domain" ? "同域线索" : "未命中",
      before:prior,after:current});
  }
  return { brand: brand.name, platformIds, questions: [...questions.values()], activity: [...daily.values()].sort((a,b) => a.day.localeCompare(b.day) || a.platform.localeCompare(b.platform)) };
}

const conversationHosts = new Map(consumerPlatforms.flatMap(p=>p.hosts.map(host=>[host,p.id] as const)));
const printedConversation = new RegExp(
  "(?<![a-z0-9_.-])(?:https?://)?(?:" + [...conversationHosts.keys()].join("|").replaceAll(".", "\\.") +
  ")[.]?(?::[0-9]+)?/[^\\s<>\"'\\[\\]()（）。，；！？、：]+", "gi"
);
// Apply the same allow-list to preview, initial publication and each live update.
export function forDelivery(data:ClientReportData,options:DeliveryOptions):ClientReportData{
  const platformIds = options.platformIds ?? domesticReportIds;
  const exposeConversation = options.originals && options.conversations;
  // Undefined leaves an ordinary reference intact. An empty string removes a private or unverified URL.
  function conversationLink(value: string) {
    const url = safeLink(/^https?:/i.test(value) ? value : "https://" + value);
    if (!url) return;
    const platform = conversationHosts.get(url.hostname.replace(/\.$/, ""));
    if (!platform || !isConversationPath(url.pathname)) return;
    if (!exposeConversation || !platformIds.includes(platform) ||
        (!options.consumer && !domesticReportIds.includes(platform))) return "";
    url.protocol = "https:";
    return officialConversation(platform, url.href);
  }
  // Copied model answers and notes sometimes repeat the same conversation URL as a source.
  const text = (value:string) => (value || "").replace(printedConversation, raw => {
    const printed = raw.replace(/[.,;:!?`*]+$/, "");
    const link = conversationLink(printed);
    return link === undefined ? raw : (link || "（会话链接已隐藏）") + raw.slice(printed.length);
  });
  const links = (values:string[]) => !options.originals ? [] : (values ?? []).flatMap(raw => {
    const link = conversationLink(raw);
    return link === undefined ? [raw] : link ? [link] : [];
  });
  // Existing live links covered domestic web and selected APIs only.
  const included = (s: Pick<PublicSample,"platform"> & Partial<Pick<PublicSample,"channel">>) =>
    platformIds.includes(s.platform) && (options.consumer ||
      (s.channel !== "official_app" && (s.channel !== "official_web" || domesticReportIds.includes(s.platform))));
  const redact = (s:PublicSample):PublicSample=>({
    ...s,model:text(s.model),gap:options.originals?s.gap:undefined,answer:options.originals?text(s.answer):"",
    links:links(s.links),providerLinks:links(s.providerLinks),
    conversation:exposeConversation && s.platform !== "openrouter" && (s.channel==="official_web" || s.channel==="official_app")
      ? officialConversation(s.platform,s.conversation) : "",
    review:s.review&&{verdict:s.review.verdict,note:options.notes?text(s.review.note):""}
  });
  return {
    brand: text(data.brand),
    ...(options.inventory && data.inventory ? {inventory:data.inventory.map(q=>({
      source:q.source,scene:q.scene===undefined?undefined:text(q.scene),raw:text(q.raw),core:text(q.core),longTail:text(q.longTail),text:text(q.text),originalCount:q.originalCount
    }))} : {}),
    platformIds,
    activity: data.activity?.filter(included),
    questions: data.questions.map(({retests, ...q}) => {
      const visible = options.retests ? retests?.filter(r => r.before.every(included) && r.after.every(included)) : [];
      return {
        ...q,
        text:text(q.text),core:text(q.core),longTail:text(q.longTail),intent:text(q.intent),
        scene:q.scene===undefined?undefined:text(q.scene),
        samples: q.samples.filter(included).map(redact),
        ...(visible?.length ? { retests: visible.map(r => ({
          ...r, title:text(r.title), reason:text(r.reason), page: links([r.page])[0] || "",
          before: r.before.map(redact), after: r.after.map(redact),
        })) } : {}),
      };
    }),
  };
}

/** Reapply the original grant on read, including editions saved before inline URL masking. */
export function authorizedReport(data: ClientReportData): ClientReportData {
  return data.delivery ? { ...forDelivery(data, data.delivery), delivery: data.delivery } : data;
}

function knownChannel(sample: PublicSample) {
  return sample.channel === "api" || sample.channel === "official_web" || sample.channel === "official_app";
}

export function coverageTotals(questions: PublicQuestion[], platformIds = domesticReportIds) {
  const enabled = questions.filter(q => q.enabled);
  const answered = enabled.reduce((n, q) => n + new Set(q.samples
    .filter(s => knownChannel(s) && platformIds.includes(s.platform)).map(s => s.platform)).size, 0);
  return { answered, target: enabled.length * platformIds.length };
}

export function sourceStatus(s: PublicSample) {
  if (!s.answer.trim()) return "此版未附原文与来源";
  if (s.review?.verdict === "incorrect_info") return "人工标错，须核对原始资料";
  if (s.providerLinks.length) return "有平台引用，需核对适用条件";
  if (s.links.length) return "有回答内网址，内容待核";
  return "未附来源";
}

// Rank only evidence visible in this edition. Never include review notes or the tracking list.
function priorityFinding(data: ClientReportData, ids: ReportPlatformId[]) {
  const order = ["error", "negative", "rival", "official"] as const;
  let best: { kind: typeof order[number]; question: number; position: number; date: string } | undefined;
  for (const [question, q] of data.questions.entries()) {
    if (!q.enabled) continue;
    for (const [position, s] of q.samples.entries()) {
      if (!knownChannel(s) || !ids.includes(s.platform)) continue;
      const kind = s.review?.verdict === "incorrect_info" ? "error" :
        s.recommendation === "明确不推荐" ? "negative" :
        s.answer && s.recommendation !== "明确推荐" ? s.gap : undefined;
      if (!kind || (best && (order.indexOf(kind) > order.indexOf(best.kind) ||
          (kind === best.kind && Date.parse(s.date) <= Date.parse(best.date))))) continue;
      best = { kind, question, position, date: s.date };
    }
  }
  if (!best) return;
  const s = data.questions[best.question].samples[best.position];
  const body = data.delivery?.originals === false ? "" : s.answer.trim();
  return { ...best, platform: s.platform, excerpt: body.slice(0, 150) + (body.length > 150 ? "…" : "") };
}

// Build a small receipt only from already authorized samples. Never send prompt IDs, links or notes here.
export function pairedRecommendation(record: PublicRetest) {
  const {before,after}=record;
  if (record.reason || !before.length || before.length!==after.length) return;
  const signature=(rows:PublicSample[])=>JSON.stringify(rows.map(r=>JSON.stringify([r.platform,r.model])).sort());
  if (signature(before)!==signature(after) || [...before,...after].some(r=>r.channel!=="api" || !r.recommendation ||
      r.recommendation==="待判断" || !Number.isFinite(Date.parse(r.date)))) return;
  if (!(Math.max(...before.map(s=>Date.parse(s.date))) < Math.min(...after.map(s=>Date.parse(s.date))) &&
    Math.max(...after.map(s=>Date.parse(s.date))) <= Date.parse(record.date))) return;
  const count=(rows:PublicSample[])=>rows.filter(s=>s.recommendation==="明确推荐").length;
  const previous=count(before), current=count(after);
  return {previous,current,total:after.length,delta:Math.round((current-previous)*1000/after.length)/10,date:record.date};
}

function latestReceipt(records?:PublicRetest[]) {
  if(!records?.length)return;
  const latest=records.reduce((a,b)=>Date.parse(a.date)>Date.parse(b.date)?a:b);
  if(records.filter(r=>Date.parse(r.date)===Date.parse(latest.date)).length!==1)return;
  return pairedRecommendation(latest);
}

export function reportIndex(report: ClientReportData) {
  const data = authorizedReport(report);
  const ids = data.delivery?.platformIds ?? data.platformIds ?? domesticReportIds;
  const active = data.questions.filter(q => q.enabled);
  const platforms = reportPlatforms.filter(p => ids.includes(p.id)).map(platform => {
    const all = active.flatMap(q => q.samples.filter(s => s.platform === platform.id && knownChannel(s)));
    const natural = active.filter(q => q.kind === "自然发现")
      .flatMap(q => q.samples.filter(s => s.platform === platform.id && knownChannel(s)));
    return {
      ...platform,
      ...(platform.id === "openai" && all.some(s => s.channel !== "api") && {
        name: all.some(s => s.channel === "api") ? "OpenAI / ChatGPT" : "ChatGPT",
      }),
      total: active.length,
      answered: active.filter(q => q.samples.some(s => s.platform === platform.id && knownChannel(s))).length,
      api: all.filter(s => s.channel === "api").length,
      web: all.filter(s => s.channel === "official_web").length,
      app: all.filter(s => s.channel === "official_app").length,
      entries: (["api","official_web","official_app"] as const).map(channel => {
        const observed = natural.filter(s => s.channel === channel);
        return { channel, total: observed.length, mentions: observed.filter(s => s.mentioned).length,
          recommendations: observed.filter(s => s.recommendation === "明确推荐").length };
      }),
      natural: natural.length,
      mentions: natural.filter(s => s.mentioned).length,
      recommended: natural.filter(s => s.recommendation === "明确推荐").length,
    };
  });
  return {
    platforms,
    coverage: coverageTotals(data.questions, ids),
    inventory:data.inventory,
    priority: priorityFinding(data, ids),
    ...(data.delivery ? { delivery: data.delivery } : {}),
    brand: data.brand,
    activity: data.activity || [],
    questions: data.questions.map(({ samples, retests, ...q }, index) => ({
      retestCount: retests?.length ?? 0,
      receipt: q.enabled && q.kind==="自然发现" && data.delivery?.retests ? latestReceipt(retests) : undefined,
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
      platforms: platforms.map(({ id }) => {
        const rows = samples.filter((s) => s.platform === id && knownChannel(s));
        return {
          id,
          samples: rows.length,
          mentions: rows.filter((s) => s.mentioned).length,
          last: rows.reduce((at, s) => (!at || Date.parse(s.date) > Date.parse(at) ? s.date : at), ""),
        };
      }),
    })),
  };
}
export type ClientReportIndex = ReturnType<typeof reportIndex>;
