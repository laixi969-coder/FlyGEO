import type { BrandProfile, SentimentType, TextEngineConfig } from "@/types/geo";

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

const ENV_KEY_MAP: Record<string, string> = {
  deepseek: "DEEPSEEK_API_KEY",
  doubao: "DOUBAO_ARK_API_KEY",
  qwen: "QWEN_DASHSCOPE_API_KEY",
  kimi: "KIMI_MOONSHOT_API_KEY",
  hunyuan: "HUNYUAN_API_KEY",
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
  if (envName && process.env[envName]?.trim()) {
    return process.env[envName]!.trim();
  }
  if (engine.id === "ollama") return "ollama-local";
  return "";
}

export function isEngineLive(engine: TextEngineConfig): boolean {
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
}): Promise<LlmCallResult> {
  const { engine, systemPrompt, userPrompt, temperature = 0.5, maxTokens = 1600, timeoutMs = 45000 } = params;
  const apiKey = resolveEngineApiKey(engine);
  if (!apiKey) {
    throw new Error(`${engine.name} 未配置 API Key`);
  }

  const base = engine.baseUrl.trim().replace(/\/+$/, "");
  assertSafeLlmUrl(base);
  const start = Date.now();

  if (engine.protocol === "anthropic") {
    const anthropicEndpoint = base.endsWith("/v1/messages")
      ? base
      : base.endsWith("/v1")
        ? `${base}/messages`
        : `${base}/v1/messages`;
    const res = await fetch(anthropicEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: engine.model,
        max_tokens: maxTokens,
        temperature,
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages: [{ role: "user", content: userPrompt }],
      }),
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
      model: engine.model,
      latencyMs: Date.now() - start,
    };
  }

  // OpenAI-compatible & Perplexity
  const messages: Array<{ role: string; content: string }> = [];
  if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
  messages.push({ role: "user", content: userPrompt });

  const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const modelLower = engine.model.toLowerCase();
  const omitTemp =
    modelLower.includes("deepseek-reasoner") ||
    modelLower.startsWith("o1") ||
    modelLower.startsWith("o3");
  const payload: Record<string, unknown> = {
    model: engine.model,
    max_tokens: maxTokens,
    messages,
  };
  if (!omitTemp) {
    payload.temperature = modelLower.includes("kimi-k2.5") ? 1 : temperature;
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`${engine.name} 请求失败 (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const msg = data?.choices?.[0]?.message;
  const text: string = msg?.content || msg?.reasoning_content || "";
  const apiCitations: string[] = Array.isArray(data?.citations)
    ? data.citations.filter((x: unknown): x is string => typeof x === "string")
    : [];
  const mergedCitations = [...new Set([...apiCitations, ...extractUrlsFromText(text)])];

  return {
    text,
    citations: mergedCitations,
    model: data?.model || engine.model,
    latencyMs: Date.now() - start,
  };
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)）\]>,"']+/g) || [];
  return [...new Set(matches.map((u) => u.replace(/[.,;。，；]+$/, "")))];
}

/**
 * Deterministic GEO answer analyzer:
 * Extracts brand mention, recommendation rank (1st/2nd/3rd...), competitor mentions,
 * sentiment polarity, and citation domains from any LLM answer.
 */
export function analyzeProbeAnswer(
  answerText: string,
  brand: BrandProfile,
  explicitCitations: string[] = []
): {
  mentioned: boolean;
  rank: number | null;
  sentiment: SentimentType;
  competitorsMentioned: string[];
  citations: string[];
} {
  const lower = answerText.toLowerCase();
  const brandTerms = [brand.name, ...(brand.aliases || [])]
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  let firstPos = -1;
  for (const term of brandTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx !== -1 && (firstPos === -1 || idx < firstPos)) {
      firstPos = idx;
    }
  }
  const mentioned = firstPos !== -1;

  // Detect competitors mentioned & their positions to infer recommendation rank
  const compPositions: Array<{ name: string; pos: number }> = [];
  for (const comp of brand.competitors || []) {
    const clean = comp.trim();
    if (!clean) continue;
    const idx = lower.indexOf(clean.toLowerCase());
    if (idx !== -1) {
      compPositions.push({ name: clean, pos: idx });
    }
  }

  let rank: number | null = null;
  if (mentioned) {
    // 1) Inspect the exact line (or immediately preceding heading line) where the brand appears
    //    to capture explicit list numbers like "2. **Brand**", "### 2、Brand", "2) Brand".
    const lineStart = answerText.lastIndexOf("\n", firstPos) + 1;
    const lineEndIdx = answerText.indexOf("\n", firstPos);
    const currentLine = answerText.slice(lineStart, lineEndIdx === -1 ? undefined : lineEndIdx);
    const directMatch = currentLine.match(/^\s*(?:#{1,4}\s*)?(?:\*\*)?(\d{1,2})\s*[\.\、\)\]]/);

    if (directMatch) {
      const parsed = Number(directMatch[1]);
      if (parsed >= 1 && parsed <= 20) rank = parsed;
    }

    if (rank === null) {
      // 2) Check nearest numbered heading/bullet above the brand within 240 chars
      const lookback = answerText.slice(Math.max(0, lineStart - 240), lineStart);
      const headingMatches = [...lookback.matchAll(/(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(\d{1,2})\s*[\.\、\)\]]/g)];
      if (headingMatches.length > 0) {
        const lastNum = Number(headingMatches[headingMatches.length - 1][1]);
        if (lastNum >= 1 && lastNum <= 20) rank = lastNum;
      }
    }

    if (rank === null) {
      // 3) Fallback to relative position ahead of mentioned competitors
      const ahead = compPositions.filter((c) => c.pos < firstPos).length;
      rank = ahead + 1;
    }
  }

  // Sentiment around brand mention
  let sentiment: SentimentType = "neutral";
  if (mentioned) {
    const windowText = answerText.slice(Math.max(0, firstPos - 80), firstPos + 180);
    const posWords = /推荐|首选|口碑好|性价比高|高品质|领先|值得|好评|扎实|出色|recommended|top choice|reliable|strong/gi;
    const negWords = /避坑|差评|投诉|争议|偏贵|翻车|不建议|谨慎|风险|scam|poor|overpriced|avoid/gi;
    const posScore = (windowText.match(posWords) || []).length;
    const negScore = (windowText.match(negWords) || []).length;
    if (posScore > negScore) sentiment = "positive";
    else if (negScore > posScore) sentiment = "negative";
  }

  const citations = [
    ...new Set([...explicitCitations, ...extractUrlsFromText(answerText)]),
  ];

  return {
    mentioned,
    rank,
    sentiment,
    competitorsMentioned: compPositions.map((c) => c.name),
    citations,
  };
}
