import { scriptSafeJson } from "./exportText";

const sources: Record<string, string> = {
  "deepseek.com": "DeepSeek", "doubao.com": "豆包", "volcengine.com": "豆包",
  "kimi.com": "Kimi", "kimi.moonshot.cn": "Kimi", "kimi.ai": "Kimi", "yuanbao.tencent.com": "腾讯元宝",
  "hunyuan.tencent.com": "腾讯元宝", "tongyi.aliyun.com": "通义千问", "qianwen.com": "通义千问",
  "wenxin.baidu.com": "文心一言", "yiyan.baidu.com": "文心一言", "chat.baidu.com": "文心一言", "chatglm.cn": "智谱清言",
  "zhipuai.cn": "智谱清言", "metaso.cn": "秘塔 AI", "chatgpt.com": "ChatGPT",
  "chat.openai.com": "ChatGPT", "perplexity.ai": "Perplexity", "gemini.google.com": "Gemini",
  "claude.ai": "Claude", "grok.com": "Grok", "x.ai": "Grok",
};

function hostname(raw: string) {
  try {
    const url = new URL(raw.includes("://") ? raw : "https://" + raw);
    return /^https?:$/.test(url.protocol) ? url.hostname.toLowerCase().replace(/^www\.|\.$/g, "") : "";
  } catch { return ""; }
}

function engineFor(domain: string) {
  return Object.entries(sources).find(([host]) => domain === host || domain.endsWith("." + host))?.[1];
}

export function classifyReferral(referrer: string, source?: string) {
  const referrerDomain = hostname(referrer) || "direct";
  const observed = engineFor(referrerDomain);
  const label = source?.trim();
  const declared = label ? Object.values(sources).find(name => name.toLowerCase() === label.toLowerCase())
    || engineFor(hostname(label)) : undefined;
  // Legacy integrations may send only a label. A supplied referrer must agree with it.
  const sourceEngine = (referrer.trim() ? (!label || declared === observed ? observed : undefined) : declared) || "其他 AI";
  return { referrerDomain: referrerDomain.slice(0, 253), sourceEngine };
}

export function referralSnippet(brandId: string, origin: string) {
  const literal = (value: unknown) => scriptSafeJson(JSON.stringify(value));
  const target = new URL("/api/geo/referral", origin).href;
  return `<script>(function() {
    if (!document.referrer) return;
    const host = new URL(document.referrer).hostname.toLowerCase();
    const sources = ${literal(Object.keys(sources))};
    if (!sources.some(domain => host === domain || host.endsWith("." + domain))) return;
    const visitId = window.flygeoVisitId || window.crypto?.randomUUID?.();
    if (visitId) window.flygeoVisitId = visitId;
    const payload = JSON.stringify({ visitId, brandId: ${literal(brandId)}, referrer: host, landingPath: location.pathname });
    const target = ${literal(target)};
    if (navigator.sendBeacon && navigator.sendBeacon(target, new Blob([payload], { type: "text/plain" }))) return;
    fetch(target, { method: "POST", body: payload, credentials: "omit", keepalive: true }).catch(() => {});
  })();</script>`.split("\n").map(line => line.trim()).join(" ");
}
