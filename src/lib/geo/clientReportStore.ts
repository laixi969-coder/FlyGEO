import "server-only";
import { extraKinds } from "./keywordDirectory";
import { reviewedVerdicts } from "./analyzeAnswer";
import { db } from "@/lib/business/database";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { officialConversation, validObservationTime } from "./consumerEvidence";
import { safeLink } from "./sourceLinks";
import { authorizedReport, coverageTotals, domesticReportIds, reportPlatforms, type ClientReportData, type PublicSample, type PublicRetest, type ReportUpdate } from "./clientReport";

const directory = () => process.env.FLYGEO_REPORT_DIR || path.join(process.cwd(), ".flygeo-client-reports");
export const validReportId = (id: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{48})$/.test(id);
export function managedId(owner: string, brandId: string) {
  return createHmac("sha256", owner).update(brandId).digest("hex").slice(0, 40);
}

function string(v: unknown, max: number, required = false): string {
  if (typeof v !== "string" || v.length > max || (required && !v.trim())) throw new Error("报表字段为空或超过长度限制");
  return v;
}
function linkUrl(value: unknown) {
  return safeLink(string(value, 8000))?.href || "";
}
function links(v: unknown) {
  if (!Array.isArray(v) || v.length > 1000) throw new Error("来源列表无效");
  return [...new Set(v.map(linkUrl).filter(Boolean))];
}
function sample(raw: Partial<PublicSample>): PublicSample {
  const platform = reportPlatforms.find(p => p.id === raw?.platform);
  if (!platform || !["api", "official_web", "official_app", "unknown"].includes(raw.channel || "") ||
      typeof raw.mentioned !== "boolean" || (raw.rank !== null && !(typeof raw.rank === "number" && Number.isInteger(raw.rank) && raw.rank > 0))) throw new Error("实测记录无效");
  const isConsumer = raw.channel === "official_web" || raw.channel === "official_app";
  if (platform.id === "openrouter" && raw.channel !== "api") throw Error("聚合入口仅支持 API 样本");
  if (!domesticReportIds.includes(platform.id) && raw.channel === "unknown") throw Error("取样渠道无效");
  const conversation = isConsumer && platform.id !== "openrouter" ? officialConversation(platform.id, raw.conversation) : "";
  if (raw.conversation && !conversation) throw Error("会话链接与采样平台不符");
  if (!validObservationTime(raw.date)) throw Error("实测时间无效");
  const date = new Date(raw.date).toISOString();
  if (raw.review && (!Object.hasOwn(reviewedVerdicts, raw.review.verdict) ||
      raw.mentioned !== (raw.review.verdict !== "absent") ||
      (raw.recommendation !== undefined && raw.recommendation !== reviewedVerdicts[raw.review.verdict])))
    throw new Error("核验状态与推荐判定不符");
  if (raw.recommendation === "明确推荐" && !raw.mentioned) throw Error("未提及品牌的回答不可计为明确推荐");
  if (raw.device !== undefined && (!isConsumer || !["desktop", "mobile"].includes(raw.device))) throw new Error("取样设备无效");
  if (raw.recommendation!==undefined && !["未提及","提及","明确推荐","明确不推荐","待判断","信息有误"].includes(raw.recommendation)) throw Error("推荐判定无效");
  const gap = raw.gap === "rival" || (raw.gap === "official" && raw.channel === "api" && raw.providerLinks?.length) ? raw.gap : undefined;
  return { gap, recommendation:raw.review ? reviewedVerdicts[raw.review.verdict] : raw.recommendation, platform: platform.id, model: string(raw.model, 240, true), channel: raw.channel!, date,
    mentioned: raw.mentioned, rank: raw.rank, answer: string(raw.answer, 1000000),
    conversation, links: links(raw.links), providerLinks: raw.channel === "api" ? links(raw.providerLinks) : [],
    ...(raw.device ? { device: raw.device } : {}),
    ...(raw.review ? { review: { verdict: raw.review.verdict, note: string(raw.review.note, 50000) } } : {}) };
}
function retest(r:PublicRetest):PublicRetest {
  if (!r || !["同页引用","仅正文链接","同域线索","未命中","待核"].includes(r.citation) ||
    ![r.before,r.after].every(list=>Array.isArray(list) && list.length<=2000) ||
    typeof r.linked!=="boolean" || !r.after.length) throw Error("复测记录无效");
  const before=r.before.map(sample), after=r.after.map(sample);
  const reason=string(r.reason,2000);
  const models = (samples: PublicSample[]) => JSON.stringify(samples.map(s => [s.platform, s.model]).sort());
  if (!reason.trim() && (models(before) !== models(after) || [...before,...after].some(s=>s.channel!=="api")))
    throw Error("前后样本不完整，须说明不可比原因");
  return {title:string(r.title,2000), page:linkUrl(r.page),linked:r.linked,date:new Date(string(r.date,64,true)).toISOString(),
    citation:r.citation,reason,before,after};
}
export function publicData(raw: ClientReportData): ClientReportData {
  if (!raw || !Array.isArray(raw.questions) || raw.questions.length > 15000) throw new Error("题库格式或大小无效");
  if (raw.activity !== undefined && (!Array.isArray(raw.activity) || raw.activity.length > 100000)) throw new Error("日期统计无效");
  const activity = raw.activity?.map(r => {
    if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(r.day) || !validObservationTime(r.day + "T00:00:00+08:00") ||
        !reportPlatforms.some(p => p.id === r.platform) ||
        !Number.isSafeInteger(r.total) || !Number.isSafeInteger(r.hits) || r.hits < 0 || r.total < r.hits) throw new Error("每日实测统计无效");
    if (r.channel && !["api","official_web","official_app"].includes(r.channel)) throw Error("趋势渠道无效");
    if (r.platform === "openrouter" && r.channel && r.channel !== "api") throw Error("聚合入口仅支持 API 样本");
    return { channel: r.channel, day: r.day, platform: r.platform, total: r.total, hits: r.hits };
  });
  if(raw.inventory!==undefined && (!Array.isArray(raw.inventory) || raw.inventory.length>50000)) throw Error("附加词表格式或大小无效");
  const inventory=raw.inventory?.map(r=>{
    if(!r || !extraKinds.includes(r.source) || !Number.isSafeInteger(r.originalCount) || r.originalCount<0 ||
      (r.source==="用户原话" ? !r.originalCount : r.originalCount!==0)) throw Error("附加词条来源无效");
    return {source:r.source,scene:r.scene===undefined?undefined:string(r.scene,500),raw:string(r.raw,2000),core:string(r.core,500),longTail:string(r.longTail,2000),
      text:string(r.text,8000,r.source==="用户原话"),originalCount:r.originalCount};
  });
  const texts = new Set<string>();
  return { ...(inventory ? {inventory} : {}),brand: string(raw.brand, 300, true), questions: raw.questions.map(q => {
    if (!q || !Array.isArray(q.samples) || q.samples.length > 2000 || typeof q.enabled !== "boolean") throw new Error("问题数据无效");
    const text = string(q.text, 8000, true).trim();
    if (texts.has(text)) throw new Error("存在重复的场景问法");
    texts.add(text);
    if (q.origin !== undefined && !["ai","manual","import","template","voice","quick-check"].includes(q.origin)) throw new Error("问法来源无效");
    for (const value of [q.originalCount,q.seedCount]) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new Error("问法依据数量无效");
    }
    if (q.retests!==undefined && (!Array.isArray(q.retests) || q.retests.length>2000)) throw Error("复测列表无效");
    if (q.kind!==undefined && !["自然发现","品牌点名","产品归属","需上文"].includes(q.kind)) throw Error("题型无效");
    if(q.derived!==undefined && !["核心词","长尾词","核心词、长尾词"].includes(q.derived))throw Error("提取字段无效");
    return { scene:q.scene===undefined?undefined:string(q.scene,500),derived:q.derived,kind:q.kind, retests:q.retests?.map(retest), text, core: string(q.core, 500), longTail: string(q.longTail, 2000), intent: string(q.intent, 256), origin:q.origin,
      originalCount:q.originalCount, seedCount:q.seedCount, enabled: q.enabled, samples: q.samples.map(sample) };
  }), ...(activity ? { activity } : {}) };
}
interface Edition { data: ClientReportData; hash: string; history: ReportUpdate[] }
export async function readEdition(id: string, revision?: number): Promise<Edition | null> {
  if (!validReportId(id)) return null;
  // Old editions had 40-character names and predate the link registry.
  const link = db().prepare("SELECT expires, revoked FROM report_links WHERE id=?").get(id);
  if (link ? link.revoked || Number(link.expires) <= Date.now() : id.length !== 40) return null;
  const folder = path.join(directory(), id);
  try {
    const file =
      revision === undefined
        ? (await readdir(folder))
            .filter((x) => /^\d{10}\.json$/.test(x))
            .sort()
            .at(-1)
        : Number.isSafeInteger(revision) && revision > 0
          ? fileName(revision)
          : undefined;
    if (!file) return null;
    const edition: Edition = JSON.parse(await readFile(path.join(folder, file), "utf8"));
    edition.data = authorizedReport(edition.data);
    return edition;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
const fileName = (revision: number) => String(revision).padStart(10, "0") + ".json";
const MAX_REVISIONS_KEPT = 20;
export class RevisionConflict extends Error {}
export async function saveEdition(id: string, expected: number, data: ClientReportData) {
  const old = await readEdition(id);
  const last = old?.history.at(-1);
  const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  if (last && old?.hash === hash) return last;
  if (expected !== (last?.revision || 0)) throw new RevisionConflict();
  const update = { revision: expected + 1, date: new Date().toISOString(), ...coverageTotals(data.questions, data.platformIds) };
  const folder = path.join(directory(), id);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const temp = path.join(folder, "." + randomUUID());
  try {
    await writeFile(temp, JSON.stringify({ data, hash, history: [...(old?.history || []), update] }), { flag: "wx", mode: 0o600 });
    // An existing revision cannot be overwritten, even by another running server.
    await link(temp, path.join(folder, fileName(update.revision)));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new RevisionConflict();
    throw e;
  } finally { await unlink(temp).catch(() => undefined); }
  // Bound disk usage per report by pruning revisions beyond MAX_REVISIONS_KEPT.
  try {
    const files = (await readdir(folder)).filter((x) => /^\d{10}\.json$/.test(x)).sort();
    if (files.length > MAX_REVISIONS_KEPT) {
      for (const stale of files.slice(0, files.length - MAX_REVISIONS_KEPT)) {
        await unlink(path.join(folder, stale)).catch(() => undefined);
      }
    }
  } catch { /* Best-effort cleanup */ }
  return update;
}
