import { ownKeysOnly,recordModelUsage } from "@/lib/server/usageReceipt";
import { modelBaseUrl, outboundFetch } from "@/lib/server/outbound";
import { extractUrlsFromText, safeLink } from "@/lib/geo/sourceLinks";
export { extractUrlsFromText } from "@/lib/geo/sourceLinks";
import type { TextEngineConfig } from "@/types/geo";
import { hasModelId, nativeSearchPreset, usesPerplexityAgent, usesProviderOrigin } from "@/data/engines";
import { nativeProbeResult } from "./nativeProbe";
export { analyzeProbeAnswer } from "@/lib/geo/analyzeAnswer";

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
  grok: "GROK_XAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

function envKey(id: string): string {
  if (ownKeysOnly.getStore() || !Object.hasOwn(ENV_KEY_MAP, id)) return "";
  return process.env[ENV_KEY_MAP[id]]?.trim() || (id === "grok" ? process.env.GROK_XAI_KEY?.trim() : "") || "";
}

export function getEnvConfiguredEngineIds(): string[] {
  return Object.keys(ENV_KEY_MAP).filter(id => Boolean(envKey(id)));
}

export function resolveEngineApiKey(engine: TextEngineConfig): string {
  if (engine.apiKey?.trim()) return engine.apiKey.trim();
  if (engine.id === "ollama") return "ollama-local";
  return usesProviderOrigin(engine) ? envKey(engine.id) : "";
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
  signal?: AbortSignal;
  probeSearch?: boolean;
}): Promise<LlmCallResult> {
  const { engine, systemPrompt, userPrompt, temperature = 0.5, maxTokens = 1600, timeoutMs = 45000 } = params;
  const apiKey = resolveEngineApiKey(engine);
  if (!apiKey) {
    throw new Error(`${engine.name} 未配置 API Key`);
  }

  if (!hasModelId(engine)) throw new Error("尚未匹配到文字模型，请检查服务商权限并重新同步。");
  const model = engine.model.trim();
  const address = modelBaseUrl(engine);
  const basePath = llmBasePath(address);
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = params.signal ? AbortSignal.any([params.signal, timeout]) : timeout;
  const start = Date.now();
  const native = params.probeSearch === true && engine.retrievalMode === "web" && engine.probeWebSearch === true;
  if (native && (!nativeSearchPreset(engine) || !engine.apiKey?.trim())) {
    throw Error("原生联网探测需要使用预设直连地址和自有密钥。");
  }

  if (engine.protocol === "anthropic") {
    address.pathname = (basePath.endsWith("/v1") ? basePath : basePath + "/v1") + "/messages";
    const res = await outboundFetch(address, {
      ollama: engine.id === "ollama",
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
        ...(native && { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 1 }] }),
        messages: [{ role: "user", content: userPrompt }],
      }),
      redirect: "error",
      signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`${engine.name} 请求失败 (${res.status}): ${errText.slice(0, 220)}`);
    }

    const data = await res.json();
    const actualModel = (typeof data?.model === "string" && data.model.trim()) || model;
    recordModelUsage(engine.id, actualModel, data?.usage, true);
    if (native) return { ...nativeProbeResult(engine.id, data), model: actualModel, latencyMs: Date.now() - start };
    if (params.probeSearch && data?.stop_reason && !["end_turn", "stop_sequence"].includes(data.stop_reason)) {
      throw new Error(`${engine.name} 未返回完整回答（${data.stop_reason}），本条未计入统计。`);
    }
    const text: string = (data?.content || [])
      .filter((c: { type: string; text?: string }) => c.type === "text")
      .map((c: { text?: string }) => c.text || "")
      .join("\n");

    return {
      text,
      citations: extractUrlsFromText(text),
      model: actualModel,
      latencyMs: Date.now() - start,
    };
  }

  // OpenAI-compatible & Perplexity
  const messages: Array<{ role: string; content: string }> = [];
  if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
  messages.push({ role: "user", content: userPrompt });

  const perplexity = usesPerplexityAgent(engine);
  const agent = perplexity && !/^sonar(?:-|$)/.test(model);
  const googleSearch = native && engine.id === "gemini";
  let payload: Record<string, unknown>;
  if (googleSearch) {
    const name = model.replace(/^models\//, "");
    if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(name)) throw Error("请使用 Gemini 服务商目录中的文字模型。");
    address.pathname = "/v1beta/models/" + name + ":generateContent";
    payload = {
      ...(systemPrompt && { systemInstruction: { parts: [{ text: systemPrompt }] } }),
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: maxTokens },
    };
  } else if (native) {
    address.pathname = "/v1/responses";
    payload = { model, input: messages, tools: [{ type: "web_search" }], store: false, max_output_tokens: maxTokens };
  } else if (agent) {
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

  const res = await outboundFetch(address, {
    ollama: engine.id === "ollama",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(googleSearch ? { "x-goog-api-key": apiKey } : { Authorization: `Bearer ${apiKey}` }),
    },
    body: JSON.stringify(payload),
    redirect: "error",
    signal,
  });

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error(`${engine.name} 鉴权失败（HTTP ${res.status}）。请核对密钥所属服务商及模型权限。`);
    }
    const errText = await res.text();
    throw new Error(`${engine.name} 请求失败 (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const reported = googleSearch ? data?.modelVersion : data?.model;
  const actualModel = (typeof reported === "string" && reported.trim()) || model;
  const meta = data?.usageMetadata;
  recordModelUsage(engine.id, actualModel, googleSearch ? {
    input_tokens: meta?.promptTokenCount, output_tokens: typeof meta?.candidatesTokenCount === "number"
      ? meta.candidatesTokenCount + (Number(meta.thoughtsTokenCount) || 0) : undefined,
  } : data?.usage, false);
  if (native) return { ...nativeProbeResult(engine.id, data), model: actualModel, latencyMs: Date.now() - start };
  if (agent) {
    if (params.probeSearch && data.status && data.status !== "completed") {
      throw new Error(`${engine.name} 未返回完整回答（${data.status}），本条未计入统计。`);
    }
    type Output = { type: string; content?: { type: string; text?: string }[]; results?: { id?: number | string; url?: string }[] };
    const output: Output[] = Array.isArray(data.output) ? data.output : [];
    const text: string = (typeof data.output_text === "string" && data.output_text) ||
      output.filter(item => item?.type === "message" && Array.isArray(item.content))
        .flatMap(item => item.content ?? []).filter(part => part?.type === "output_text" && typeof part.text === "string")
        .map(part => part.text).join("\n");
    const searches = output.filter(item => item?.type === "search_results" && Array.isArray(item.results));
    const searched = searches.length > 0 || Number(data.usage?.tool_calls_details?.search_web?.invocation) > 0;
    // All Agent searches share one citation ID space. A conflicting ID cannot identify a page.
    const byId = new Map<string, string | null>();
    for (const item of searches) for (const hit of item.results ?? []) {
      if (!hit?.url || !safeLink(hit.url) || hit.id == null) continue;
      const id = String(hit.id);
      byId.set(id, byId.has(id) && byId.get(id) !== hit.url ? null : hit.url);
    }
    const cited = new Set<string>();
    for (const match of text.matchAll(/\[(?:web:)?(\d+)\](?!\()/g)) {
      const url = byId.get(match[1]);
      if (url) cited.add(url);
    }
    return {
      text, model: actualModel, latencyMs: Date.now() - start,
      providerCitations: [...cited],
      citations: [...new Set([...cited, ...extractUrlsFromText(text)])],
      searchEvidence: params.probeSearch ? (searched ? "confirmed" : "not_observed") : undefined,
    };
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
    model: actualModel,
    latencyMs: Date.now() - start,
  };
}
