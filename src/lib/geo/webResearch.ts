import { ownKeysOnly } from "@/lib/server/usageReceipt";
import { recordServiceUsage } from "@/lib/server/usageReceipt";
import { safeLink } from "./sourceLinks";
import { outboundFetch, publicUrl } from "@/lib/server/outbound";
import type { BrandSourceEvidence, ExternalIntegrationsConfig } from "@/types/geo";

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}

function safeDomain(url: string): string {
  return safeLink(url)?.hostname.replace(/^www\./, "") || "";
}

async function searchWithDeepSeek(query: string, apiKey: string, count = 5): Promise<SearchHit[]> {
  const res = await outboundFetch("https://api.deepseek.com/v1/tools/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ query, count, need_content: false }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as Record<string, unknown>;
  recordServiceUsage("DeepSeek", "网页搜索");
  const rawList = Array.isArray(data.results)
    ? data.results
    : Array.isArray(data.data)
      ? data.data
      : Array.isArray((data.data as Record<string, unknown> | undefined)?.results)
        ? ((data.data as Record<string, unknown>).results as unknown[])
        : [];
  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => {
      const url = String(item.url || item.link || "").trim();
      return {
        title: String(item.title || item.name || url).trim(),
        url,
        snippet: String(item.snippet || item.summary || item.content || "").slice(0, 320).trim(),
        domain: safeDomain(url),
      };
    })
    .filter((h) => Boolean(h.domain));
}

async function fetchWithDeepSeek(url: string, apiKey: string): Promise<string> {
  publicUrl(url);
  const res = await outboundFetch("https://api.deepseek.com/v1/tools/fetch", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ url }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return "";
  const data = (await res.json()) as Record<string, unknown>;
  recordServiceUsage("DeepSeek", "网页读取");
  const text = String(
    data.content ||
      data.markdown ||
      (data.data as Record<string, unknown> | undefined)?.content ||
      ""
  );
  return text.slice(0, 3000).trim();
}

async function searchWithBocha(query: string, apiKey: string, count = 5): Promise<SearchHit[]> {
  const res = await outboundFetch("https://api.bochaai.com/v1/web-search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ query, summary: true, count }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    data?: { webPages?: { value?: Array<{ name?: string; url?: string; snippet?: string; summary?: string }> } };
  };
  recordServiceUsage("博查", "网页搜索");
  const list = data?.data?.webPages?.value || [];
  return list
    .map((item) => {
      const url = String(item.url || "").trim();
      return {
        title: String(item.name || url).trim(),
        url,
        snippet: String(item.summary || item.snippet || "").slice(0, 320).trim(),
        domain: safeDomain(url),
      };
    })
    .filter((h) => Boolean(h.domain));
}

async function searchWithTavily(query: string, apiKey: string, count = 5): Promise<SearchHit[]> {
  const res = await outboundFetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, query, max_results: count, search_depth: "basic" }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  recordServiceUsage("Tavily", "网页搜索");
  return (data.results || [])
    .map((item) => {
      const url = String(item.url || "").trim();
      return {
        title: String(item.title || url).trim(),
        url,
        snippet: String(item.content || "").slice(0, 320).trim(),
        domain: safeDomain(url),
      };
    })
    .filter((h) => Boolean(h.domain));
}

async function searchWithSerper(query: string, apiKey: string, count = 5): Promise<SearchHit[]> {
  const res = await outboundFetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": apiKey,
    },
    body: JSON.stringify({ q: query, num: count }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    organic?: Array<{ title?: string; link?: string; snippet?: string }>;
  };
  recordServiceUsage("Serper", "网页搜索");
  return (data.organic || [])
    .map((item) => {
      const url = String(item.link || "").trim();
      return {
        title: String(item.title || url).trim(),
        url,
        snippet: String(item.snippet || "").slice(0, 320).trim(),
        domain: safeDomain(url),
      };
    })
    .filter((h) => Boolean(h.domain));
}

export interface BrandWebResearchResult {
  providerUsed: "deepseek" | "bocha" | "tavily" | "serper" | "none";
  toolSteps: BrandSourceEvidence[];
  groundedContext: string;
}

/**
 * Executes real web research for Brand Onboarding:
 * 1) Enterprise registry public lookup (qcc/tianyancha/company registration snippets)
 * 2) Public encyclopedia & media reports search
 * 3) Official website / top authoritative page fetch (via DeepSeek /v1/tools/fetch)
 */
export async function runBrandWebResearch(params: {
  brandHint: string;
  websiteUrl?: string;
  deepseekApiKey?: string;
  integrations?: Partial<ExternalIntegrationsConfig>;
}): Promise<BrandWebResearchResult> {
  const dsKey = (params.deepseekApiKey || (!ownKeysOnly.getStore()&&process.env.DEEPSEEK_API_KEY) || "").trim();
  const bochaKey = (params.integrations?.bochaApiKey || (!ownKeysOnly.getStore()&&process.env.BOCHA_API_KEY) || "").trim();
  const tavilyKey = (params.integrations?.tavilyApiKey || (!ownKeysOnly.getStore()&&process.env.TAVILY_API_KEY) || "").trim();
  const serperKey = (params.integrations?.serperApiKey || (!ownKeysOnly.getStore()&&process.env.SERPER_API_KEY) || "").trim();
  const pref = params.integrations?.searchProvider || "auto";

  const pickProvider = (): "deepseek" | "bocha" | "tavily" | "serper" | "none" => {
    if (pref === "bocha" && bochaKey) return "bocha";
    if (pref === "tavily" && tavilyKey) return "tavily";
    if (pref === "serper" && serperKey) return "serper";
    if (pref === "deepseek" && dsKey) return "deepseek";
    if (dsKey) return "deepseek";
    if (bochaKey) return "bocha";
    if (tavilyKey) return "tavily";
    if (serperKey) return "serper";
    return "none";
  };

  const provider = pickProvider();
  if (provider === "none") {
    return { providerUsed: "none", toolSteps: [], groundedContext: "" };
  }

  const runSearch = async (query: string): Promise<SearchHit[]> => {
    try {
      if (provider === "deepseek") return await searchWithDeepSeek(query, dsKey, 5);
      if (provider === "bocha") return await searchWithBocha(query, bochaKey, 5);
      if (provider === "tavily") return await searchWithTavily(query, tavilyKey, 5);
      if (provider === "serper") return await searchWithSerper(query, serperKey, 5);
    } catch {
      return [];
    }
    return [];
  };

  const hint = params.brandHint.trim().slice(0, 40);
  const [registryHits, mediaHits] = await Promise.all([
    runSearch(`"${hint}" 工商 注册 经营范围 企查查 OR 天眼查`),
    runSearch(`"${hint}" 品牌 简介 主营业务 评测`),
  ]);

  const toolSteps: BrandSourceEvidence[] = [];
  const contextParts: string[] = [];

  if (registryHits.length > 0) {
    const top = registryHits[0];
    toolSteps.push({
      id: `reg-${Date.now()}`,
      type: "工商查询",
      label: `「${hint}」· ${registryHits.length} 条公开登记与企业信息`,
      domain: top.domain,
      url: top.url,
      verified: false,
      summary: registryHits.map((h) => `[${h.domain}] ${h.title}: ${h.snippet}`).join(" | ").slice(0, 400),
    });
    contextParts.push(
      `【工商与主体公开检索结果 (${provider})】\n` +
        registryHits.map((h, i) => `${i + 1}. ${h.title} (${h.url})\n${h.snippet}`).join("\n")
    );
  }

  for (const hit of mediaHits.slice(0, 3)) {
    toolSteps.push({
      id: `web-${Date.now()}-${toolSteps.length}`,
      type: "联网搜索",
      label: hit.domain ? `${hit.domain} · ${hit.title.slice(0, 26)}` : hit.title.slice(0, 36),
      domain: hit.domain,
      url: hit.url,
      verified: false,
      summary: hit.snippet || hit.title,
    });
  }

  if (mediaHits.length > 0) {
    contextParts.push(
      `【公开报道与百科检索结果 (${provider})】\n` +
        mediaHits.map((h, i) => `${i + 1}. ${h.title} (${h.url})\n${h.snippet}`).join("\n")
    );
  }

  // Optional webpage content fetch via DeepSeek /v1/tools/fetch when key is present
  const targetFetchUrl = params.websiteUrl?.trim() || mediaHits[0]?.url || "";
  if (targetFetchUrl && dsKey) {
    try {
      const normalized = /^https?:\/\//i.test(targetFetchUrl)
        ? targetFetchUrl
        : `https://${targetFetchUrl}`;
      const pageContent = await fetchWithDeepSeek(normalized, dsKey);
      if (pageContent.length > 60) {
        const dom = safeDomain(normalized);
        toolSteps.push({
          id: `fetch-${Date.now()}`,
          type: "读取网页",
          label: dom || normalized,
          domain: dom,
          url: normalized,
          verified: false,
          summary: pageContent.slice(0, 220),
        });
        contextParts.push(`【网页正文抓取 (${normalized})】\n${pageContent.slice(0, 1800)}`);
      }
    } catch {
      // Ignore fetch failure gracefully
    }
  }

  return {
    providerUsed: provider,
    toolSteps,
    groundedContext: contextParts.join("\n\n").slice(0, 5000),
  };
}
