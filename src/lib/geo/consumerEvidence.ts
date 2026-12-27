import type { ConsumerPlatformId, DomesticPlatformId, ProbeResult } from "@/types/geo";
import { safeLink } from "./sourceLinks";

type Platform = { id: DomesticPlatformId; name: string; webName?: string; home: string; hosts: string[]; model: RegExp };

export const DOMESTIC_PLATFORMS: Platform[] = [
  { id: "doubao", name: "豆包", home: "https://www.doubao.com/chat/", hosts: ["www.doubao.com", "doubao.com"], model: /^(?:doubao(?:-|$)|seed[-.]?\d)/i },
  { id: "glm", name: "智谱 GLM", home: "https://chatglm.cn/", hosts: ["chatglm.cn", "www.chatglm.cn"], model: /^(?:chat)?glm[-.\d]/i },
  { id: "hunyuan", name: "腾讯元宝 / 混元", webName: "腾讯元宝", home: "https://yuanbao.tencent.com/", hosts: ["yuanbao.tencent.com"], model: /^(?:hunyuan(?:[-.\d]|$)|hy[-.]?\d)/i },
  { id: "qwen", name: "千问", home: "https://www.qianwen.com/", hosts: ["www.qianwen.com", "qianwen.com", "tongyi.aliyun.com"], model: /^(?:qwen(?:[-.\d]|$)|qwq[-\d])/i },
  { id: "ernie", name: "百度文心", home: "https://wenxin.baidu.com/", hosts: ["wenxin.baidu.com", "yiyan.baidu.com"], model: /^ernie[-.\d]/i },
  { id: "kimi", name: "Kimi", home: "https://www.kimi.com/", hosts: ["www.kimi.com", "kimi.com", "kimi.moonshot.cn"], model: /^(?:kimi|moonshot)[-.\d]/i },
  { id: "deepseek", name: "DeepSeek", home: "https://chat.deepseek.com/", hosts: ["chat.deepseek.com"], model: /^deepseek[-.\d]/i },
];

export const consumerPlatforms: { id: ConsumerPlatformId; name: string; home: string; hosts: string[] }[] = [
  ...DOMESTIC_PLATFORMS.map(p => ({ ...p, name: p.webName || p.name })),
  { id: "openai", name: "ChatGPT", home: "https://chatgpt.com/", hosts: ["chatgpt.com", "chat.openai.com"] },
  { id: "gemini", name: "Gemini", home: "https://gemini.google.com/app", hosts: ["gemini.google.com"] },
  { id: "claude", name: "Claude", home: "https://claude.ai/", hosts: ["claude.ai"] },
  { id: "perplexity", name: "Perplexity", home: "https://www.perplexity.ai/", hosts: ["perplexity.ai", "www.perplexity.ai"] },
  { id: "grok", name: "Grok", home: "https://grok.com/", hosts: ["grok.com", "www.grok.com"] },
];

// Some sites prefix a speed selector with the family name. This is not a model version.
export function modeOnly(value?: string) {
  return /^(?:自动|默认|auto|default|Qwen-(?:快速|自动|默认|深度思考|深度研究|极速))$/i.test(value?.trim() || "");
}

export function consumerEntry(row: ProbeResult) {
  if (row.observationChannel === "official_app" || row.observationChannel === "official_web")
    return row.consumerPlatform ?? row.domesticPlatform;
}

// Some providers display a completed turn for a login wall. It contains no model answer.
export function unavailableReply(text: string) {
  const body = text.replace(/[\u200b-\u200f\ufeff]/g, "").trim().replace(/[。！.!…\s]+$/, "").replace(/\s+/g, " ");
  if (!body || /^(?:微信扫码登录|微信登录|手机号码?登录|验证码登录|请使用微信扫描二维码登录|请完成(?:安全|人机)?验证|请登录后继续(?:使用)?|需要登录后才能继续(?:使用)?|正在(?:生成|思考|检索)中?|已达到使用上限[，, ]*请稍后再试|网络错误[，, ]*请重试)$/i.test(body)) return true;
  if (/^(?:当前服务访问频繁[，,。 ]*请稍后重试|请求异常[，,。 ]*请重试|网络不给力[，,。 ]*请稍后重试(?: 返回首页 问题反馈)?)$/.test(body)) return true;
  if (/^(?:消息发送失败[。！.!，, ]*)?网络异常[，, ]*请检查网络设置(?:[。！.!，, ]*重试)?$/.test(body)) return true;
  return /^(?:请|請)?(?:注册并重复您的请求|註冊並重複您的請求|先?登[录錄入](?:后|後)?(?:重试|重試|再试|再試|以继续|以繼續)?|消息发送失败|服务繁忙[，,]?请稍后重试|正在执行安全验证|正在執行安全驗證|(?:please )?(?:register and repeat your request|sign (?:up|in) to continue|log in to continue|something went wrong|try again later))$/i.test(body);
}

// Normalize display-only spacing for comparison. Preserve the original text for review.
export function validConsumerAnswer(question: string, answer: string) {
  const visible = (s: string) => s.replace(/[\u200b-\u200f\ufeff]/g, "").replace(/\s+/g, " ").trim();
  return typeof question === "string" && typeof answer === "string" && !!visible(question) &&
    answer.length <= 100000 && !unavailableReply(answer) && visible(question) !== visible(answer);
}

export function validObservationTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const date = /^(\d{4}-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.exec(value);
  if (!date || !Number.isFinite(Date.parse(value)) || Date.parse(value) > Date.now() + 60000) return false;
  // Date.parse normalizes impossible calendar dates, e.g. February 31.
  return new Date(date[1]).toISOString().slice(0, 10) === date[1];
}

const identifiers = ["conversation", "conversation_id", "conversationId", "chatId", "chat_id", "session_id", "sessionId", "id"];
const authRoute = /^(?:login|log[-_]?out|sign[-_]?(?:in|up|out)|auth|oauth2?|register|captcha|verify|challenge)$/i;
const placeholder = /^(?:null|undefined|\[object Object\]|\{(?:id|chatId|sessionId)\}|:(?:id|chatId|sessionId))$/i;

// A login redirect or draft on a conversation route can still carry a private identifier.
export function isConversationPath(pathname: string) {
  const first = pathname.split("/").find(Boolean);
  if (!first) return false;
  let route: string;
  try { route = decodeURIComponent(first); } catch { return false; }
  return /^(?:a|c|uc|chat|chats|app|share|s|search|session|thread|conversation|main|assistant|g|u|ai|talk|t|project|app-share|q)$/i.test(route);
}

// Keep only recognized conversation routes and IDs. Login parameters and referral tags are private.
export function officialConversation(platform: ConsumerPlatformId, value: unknown) {
  const site = consumerPlatforms.find(p => p.id === platform);
  const url = safeLink(value);
  if (!site || !url || url.protocol !== "https:" || url.port || !site.hosts.includes(url.hostname)) return "";
  const parts = url.pathname.split("/").filter(Boolean);
  if (!isConversationPath(url.pathname)) return "";
  let segments: string[];
  try { segments = parts.map(part=>decodeURIComponent(part)); } catch { return ""; }
  if (segments.some(s=>!s || /[\p{C}\s\\/%?#]/u.test(s) || authRoute.test(s) || placeholder.test(s))) return "";
  // Doubao can allocate a local draft and redirect after logout without ever creating a conversation.
  if (platform==="doubao" && (url.searchParams.has("from_logout") || segments.some(s=>/^local_/i.test(s)))) return "";
  const keys = identifiers.filter(k => url.searchParams.has(k));
  const generic = /^(?:new|home|start|share|chat|search|alltoolsdetail|session|app|s)$/i.test(segments.at(-1) || "") ||
    (platform==="glm" && segments.join("/").toLowerCase()==="chat/general");
  const needsQuery = parts.length < 2 || generic;
  const key = needsQuery ? keys[0] : undefined;
  if (needsQuery && (!key || keys.length !== 1 || url.searchParams.getAll(key).length !== 1 ||
      !/^[\w-]{4,160}$/.test(url.searchParams.get(key) || ""))) return "";
  const id = key ? url.searchParams.get(key) : null;
  if (id && (placeholder.test(id) || authRoute.test(id) || (platform==="doubao" && /^local_/i.test(id)))) return "";
  url.search = ""; url.hash = "";
  if (key && id) url.searchParams.set(key, id);
  url.pathname = "/" + segments.map(encodeURIComponent).join("/");
  return url.href;
}

export function conversationId(href: string) {
  const url = new URL(href);
  return url.search ? [...url.searchParams.values()][0] : url.pathname.split("/").at(-1)!;
}

export function consumerSession(p: ProbeResult) {
  const platform = consumerEntry(p);
  if (!platform || !consumerPlatforms.some(site => site.id === platform) ||
      (p.domesticPlatform && p.domesticPlatform !== platform) ||
      !validConsumerAnswer(p.promptText, p.answerText) || !validObservationTime(p.createdAt)) return "";
  const href = officialConversation(platform, p.observationUrl);
  const proof = p.observationContext?.proof;
  let ref = "";
  if (href) {
    // Equivalent host names and navigation parameters must never inflate sample counts.
    ref = conversationId(href);
  } else if (!p.observationUrl && p.observationChannel === "official_app" && proof && /^sha256:[0-9a-f]{64}$/.test(proof)) {
    ref = proof;
  }
  return ref;
}

export function consumerReceipt(p: ProbeResult) {
  const ref = consumerSession(p);
  return ref ? JSON.stringify([consumerEntry(p), p.promptText.trim(), ref]) : "";
}
