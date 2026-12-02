import { extractUrlsFromText } from "@/lib/geo/sourceLinks";
export { extractUrlsFromText } from "@/lib/geo/sourceLinks";
import type { TextEngineConfig } from "@/types/geo";
import { hasModelId, usesPerplexityAgent, usesProviderOrigin } from "@/data/engines";
export { analyzeProbeAnswer } from "@/lib/geo/analyzeAnswer";

const BLOCKED_HOSTS = new Set([
  "169.254.169.254",
  "100.100.100.200",
  "metadata.google.internal",
  "metadata.goog",
  "0.0.0.0",
]);

export function assertSafeLlmUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`无效的模型端点 URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`不支持的协议: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    BLOCKED_HOSTS.has(host) ||
    host.startsWith("169.254.") ||
    host.startsWith("fe80:") ||
    host.startsWith("fd00:ec2:")
  ) {
    throw new Error("禁止访问云元数据地址");
  }
  return parsed;
}

export function llmBasePath(url: URL): string {
  return url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|messages|responses|models(?:\/user)?)$/, "");
}

const ENV_KEY_MAP: Record<string, string> = {
  deepseek: "DEEPSEEK_API_KEY",
  doubao: "DOUBAO_ARK_API_KEY",
  "doubao-web": "DOUBAO_ARK_API_KEY",
  qwen: "QWEN_DASHSCOPE_API_KEY",
  kimi: "KIMI_MOONSHOT_API_KEY",
  hunyuan: "HUNYUAN_TOKENHUB_API_KEY",
  glm: "GLM_ZHIPU_API_KEY",
  ernie: "ERNIE_QIANFAN_API_KEY",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
  claude: "CLAUDE_API_KEY",
  perplexity: "PERPLEXITY_API_KEY",
  grok: "GROK_XAI_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

export function getEnvConfiguredEngineIds(): string[] {
  return Object.entries(ENV_KEY_MAP)
    .filter(([, envName]) => Boolean(process.env[envName]?.trim()))
    .map(([id]) => id);
}

export function resolveEngineApiKey(engine: TextEngineConfig): string {
  if (engine.apiKey?.trim()) return engine.apiKey.trim();
  const envName = ENV_KEY_MAP[engine.id];
  if (envName && usesProviderOrigin(engine) && process.env[envName]?.trim()) {
    return process.env[envName]!.trim();
  }
  if (engine.id === "ollama") return "ollama-local";
  return "";
}

export function isEngineLive(engine: TextEngineConfig): boolean {
  if (!hasModelId(engine) || !engine.baseUrl?.trim()) return false;
  if (engine.id === "ollama") {
    return Boolean(engine.enabledForProbe && engine.baseUrl?.trim());
  }
  return Boolean(resolveEngineApiKey(engine));
}

export interface LlmCallResult {
  text: string;
  citations: string[];
  model: string;
  latencyMs: number;
  searchEvidence?: "confirmed" | "not_observed" | "unverified";
  providerCitations?: string[];
}

/**
 * Unified text LLM caller supporting:
 * 1) OpenAI-compatible (/chat/completions): DeepSeek, Doubao, Qwen, Kimi, Hunyuan, GLM, Ernie, OpenAI, Gemini, Grok, OpenRouter, Ollama
 * 2) Native Anthropic (/v1/messages): Claude 4.6
 * 3) Perplexity (/chat/completions): returns live `citations[]`
 */
export async function callTextEngine(params: {
  engine: TextEngineConfig;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  probeSearch?: boolean;
}): Promise<LlmCallResult> {
  const { engine, systemPrompt, userPrompt, temperature = 0.5, maxTokens = 1600, timeoutMs = 45000 } = params;
  const apiKey = resolveEngineApiKey(engine);
  if (!apiKey) {
    throw new Error(`${engine.name} 未配置 API Key`);
  }

  if (!hasModelId(engine)) throw new Error("尚未匹配到文字模型，请检查服务商权限并重新同步。");
  const model = engine.model.trim();
  const address = assertSafeLlmUrl(engine.baseUrl.trim());
  const basePath = llmBasePath(address);
  const start = Date.now();

  if (engine.protocol === "anthropic") {
    address.pathname = (basePath.endsWith("/v1") ? basePath : basePath + "/v1") + "/messages";
    const res = await fetch(address, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        ...(/^claude-(?:sonnet|opus|haiku)-(?:4-[789]|[5-9])/.test(model) ? {} : { temperature }),
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages: [{ role: "user", content: userPrompt }],
      }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`${engine.name} 请求失败 (${res.status}): ${errText.slice(0, 220)}`);
    }

    const data = await res.json();
    const text: string = (data?.content || [])
      .filter((c: { type: string; text?: string }) => c.type === "text")
      .map((c: { text?: string }) => c.text || "")
      .join("\n");

    return {
      text,
      citations: extractUrlsFromText(text),
      model,
      latencyMs: Date.now() - start,
    };
  }

  // OpenAI-compatible & Perplexity
  const messages: Array<{ role: string; content: string }> = [];
  if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
  messages.push({ role: "user", content: userPrompt });

  const perplexity = usesPerplexityAgent(engine);
  const agent = perplexity && !/^sonar(?:-|$)/.test(model);
  let payload: Record<string, unknown>;
  if (agent) {
    address.pathname = "/v1/agent";
    payload = { model, input: messages.map((message) => ({ type: "message", ...message })), max_output_tokens: maxTokens };
    if (engine.retrievalMode === "web") payload.tools = [{ type: "web_search" }];
  } else {
    let chatBase = basePath;
    if (engine.id === "ollama" && (!basePath || basePath.endsWith("/api"))) {
      chatBase = basePath.replace(/\/api$/, "") + "/v1";
    }
    address.pathname = perplexity ? "/v1/sonar" : chatBase + "/chat/completions";
    const modelLower = model.toLowerCase();
    const modernOpenAI = engine.id === "openai" && /^(?:gpt-(?:[5-9]|\d{2,})|o\d)/.test(modelLower);
    payload = { model, messages, [modernOpenAI ? "max_completion_tokens" : "max_tokens"]: maxTokens };
    if (params.probeSearch && engine.id === "qwen" && usesProviderOrigin(engine)
      && /^(?:(?:zhipu\/)?glm-5\.3(?:-|$)|kimi-k3(?:\.1-pro)?$)/.test(modelLower)) {
      payload.reasoning_effort = "low";
      payload.max_tokens = Math.max(maxTokens, 6000);
    }
    if (engine.id === "deepseek" && usesProviderOrigin(engine) && /^deepseek-(?:v4-)?flash$/.test(modelLower)) {
      payload.thinking = { type: "disabled" };
      if (params.probeSearch && engine.retrievalMode === "web" && modelLower === "deepseek-flash") {
        payload.tools = [{ type: "deepseek_web_search" }];
      }
    }
    if (engine.id === "qwen" && usesProviderOrigin(engine) && /^(?:qwen3\.8-flash|deepseek-v4-flash)(?:-|$)/.test(modelLower)) {
      payload.enable_thinking = false;
      if (params.probeSearch && engine.retrievalMode === "web") {
        payload.enable_search = true;
        payload.include_tool_usage = true;
        payload.search_options = { enable_source: true, enable_citation: true, citation_format: "[ref_<number>]" };
      }
    }
    if (!modernOpenAI && !/deepseek-reasoner|^o[134]|^kimi-k3/.test(modelLower)) {
      payload.temperature = modelLower.includes("kimi-k2.5") ? 1 : temperature;
    }
  }

  const res = await fetch(address, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error(`${engine.name} 鉴权失败（HTTP ${res.status}）。请核对密钥所属服务商及模型权限。`);
    }
    const errText = await res.text();
    throw new Error(`${engine.name} 请求失败 (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  if (agent) {
    type Output = { type: string; content?: { type: string; text?: string }[]; results?: { id?: number | string; url?: string }[] };
    const output: Output[] = Array.isArray(data.output) ? data.output : [];
    const text: string = data.output_text || output.filter((item) => item.type === "message")
      .flatMap((item) => item.content || []).filter((part) => part.type === "output_text").map((part) => part.text).join("\n");
    const cited = new Set(Array.from(text.matchAll(/\[(\d+)\]/g), (match) => match[1]));
    const urls = output.filter((item) => item.type === "search_results").flatMap((item) => item.results || [])
      .filter((hit) => cited.has(String(hit.id))).map((hit) => hit.url).filter((url): url is string => typeof url === "string");
    return { text, model: data.model || model, citations: [...new Set([...urls, ...extractUrlsFromText(text)])], latencyMs: Date.now() - start };
  }
  const msg = data?.choices?.[0]?.message;
  const text: string = typeof msg?.content === "string" ? msg.content.trim() : "";
  if (!text) throw new Error(`${engine.name} 未返回可见的最终回答，请重试。`);
  if (params.probeSearch && data.choices[0].finish_reason === "length") {
    throw new Error(`${engine.name} 回答超出长度限制，本条未计入统计。`);
  }
  const apiCitations: string[] = Array.isArray(data?.citations)
    ? data.citations.filter((x: unknown): x is string => typeof x === "string")
    : [];
  type Annotation = { type?: string; url_citation?: { url?: string }; url?: string };
  const annotations: Annotation[] = Array.isArray(msg?.annotations) ? msg.annotations : [];
  const citedIndices = new Set(Array.from(text.matchAll(/\[ref_(\d+)\]/g), (match) => match[1]));
  type SearchHit = { index?: number | string; url?: string };
  const hits = data?.search_info?.search_results ?? msg?.search_info?.search_results;
  const citedHits = Array.isArray(hits) ? (hits as SearchHit[]).filter((hit) => citedIndices.has(String(hit.index)))
    .map((hit) => hit.url).filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url)) : [];
  const providerCitations = [...new Set([...apiCitations, ...citedHits, ...annotations.filter((a) => a.type === "url_citation")
    .map((a) => a.url_citation?.url || a.url).filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url))])];
  type SearchStep = { calls?: { type?: string; status?: string }[] };
  const steps: SearchStep[] = Array.isArray(msg?.server_tool_calls) ? msg.server_tool_calls : [];
  const searched = steps.some((step) => step.calls?.some((call) => call.type === "deepseek_web_search" && call.status === "completed"))
    || Number(data?.usage?.x_tools?.search?.count) > 0 || Boolean(Array.isArray(hits) && hits.length);
  const nativeSearch = Boolean(payload.enable_search || payload.tools || perplexity);
  const searchEvidence = !params.probeSearch ? undefined : searched || (nativeSearch && providerCitations.length > 0)
    ? "confirmed" : engine.retrievalMode !== "web" || nativeSearch || engine.id === "deepseek" ? "not_observed" : "unverified";
  const mergedCitations = [...new Set([...providerCitations, ...extractUrlsFromText(text)])];

  return {
    text,
    citations: mergedCitations,
    providerCitations,
    searchEvidence,
    model: data?.model || model,
    latencyMs: Date.now() - start,
  };
}
