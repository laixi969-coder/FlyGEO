import type { BrandProfile, MonitorPrompt, ProbeResult } from "@/types/geo";
import { analyzeProbeAnswer } from "./analyzeAnswer";
import { conversationUrl, DOMESTIC_PLATFORMS } from "./domesticCoverage";
import { buildEntityMatcher } from "./diagnostics";

export interface WebObservation {
  platform: string;
  question: string;
  answer: string;
  sourceUrl: string;
  observedAt: string;
  citations?: string[];
  device?: "desktop" | "mobile";
}

function safeLink(value: unknown) {
  if (typeof value !== "string") return;
  try {
    const u = new URL(value);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password) return;
    return u;
  } catch { return; }
}

export function importWebObservations(input: unknown, brand: BrandProfile, prompts: MonitorPrompt[], existing: ProbeResult[]) {
  if (!Array.isArray(input) || !input.length) throw new Error("请填写要保存的官网回答。");
  const items: ProbeResult[] = [];
  const seen = new Set(existing.filter((p) => p.brandId === brand.id && p.observationChannel === "official_web")
    .map((p) => JSON.stringify([p.domesticPlatform, p.promptText.trim(), conversationUrl(p.observationUrl || "")])));
  const matcher = buildEntityMatcher([brand.name, ...(brand.aliases || [])]);
  let duplicates = 0;
  for (const [index, row] of input.entries()) {
    const fail = (reason: string): never => { throw new Error("第 " + (index + 1) + " 条：" + reason); };
    if (!row || typeof row !== "object") fail("格式无效。");
    const platform = DOMESTIC_PLATFORMS.find((p) => p.id === row.platform) ?? fail("平台不在国内七家名单。");
    const source = safeLink(row.sourceUrl) ?? fail("请提供官方会话的网址。");
    if (source.protocol !== "https:" || source.port || !platform.hosts.includes(source.hostname)) fail("会话网址与所选平台的官网不符。");
    const observedUrl = conversationUrl(source.href);
    const stableSource = new URL(observedUrl);
    const path = stableSource.pathname.replace(/\/$/, "");
    const homePath = new URL(platform.home).pathname.replace(/\/$/, "");
    if (!stableSource.search && (!path || path === homePath)) fail("请打开本次对话，复制带会话编号的网址。");
    const prompt = prompts.find((p) => p.brandId === brand.id && p.text.trim() === row.question?.trim()) ?? fail("请使用当前品牌题库中的原题。");
    const answer = typeof row.answer === "string" ? row.answer.trim() : "";
    if (!answer || answer === prompt.text.trim()) fail("缺少平台返回的正文。");
    const when = Date.parse(row.observedAt);
    if (!Number.isFinite(when) || when > Date.now() + 60000) fail("采样时间无效。");
    if (row.citations !== undefined && (!Array.isArray(row.citations) || row.citations.some((v: unknown) => !safeLink(v)))) fail("回答链接中包含无效网址。");
    if (row.device !== undefined && !["desktop", "mobile"].includes(row.device)) fail("取样设备应为 desktop 或 mobile。");
    const key = JSON.stringify([platform.id, prompt.text.trim(), observedUrl]);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    const brandedPrompt = Boolean(matcher?.test(prompt.text));
    const webName = platform.webName || platform.name;
    items.push({
      id: "web-" + crypto.randomUUID(), brandId: brand.id, promptId: prompt.id, promptText: prompt.text,
      domesticPlatform: platform.id, engineId: "web/" + platform.id, engineName: webName + "（官网）",
      model: webName + " · 官网对话", observationChannel: "official_web", observationUrl: observedUrl, observationDevice: row.device,
      providerMode: "live", searchEvidence: "unverified", brandedPrompt, productPrompt: prompt.tier === "品牌词" && !brandedPrompt,
      answerText: answer, ...analyzeProbeAnswer(answer, brand, row.citations || []),
      latencyMs: 0, createdAt: new Date(when).toISOString(),
    });
  }
  return { items, duplicates };
}
