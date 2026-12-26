import type { TextEngineConfig } from "@/types/geo";
import { sameHttpOrigin } from "@/lib/geo/sourceLinks";
export { sameHttpOrigin as sameEngineOrigin };

type EngineAddress = Pick<TextEngineConfig, "id" | "baseUrl">;
export const defaultOllamaUrl = "http://127.0.0.1:11434/v1";

export function usesArkBotId(engine: EngineAddress) {
  if (engine.id !== "doubao-web") return false;
  try {
    const url = new URL(engine.baseUrl);
    return /^ark\.[\w-]+\.volces\.com$/.test(url.hostname) && /\/bots(?:\/chat\/completions)?\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export function usesProviderOrigin(engine: EngineAddress) {
  const preset = engine.id === "doubao-web" ? LEGACY_ARK_BOT : DEFAULT_TEXT_ENGINES.find((entry) => entry.id === engine.id);
  return Boolean(preset && sameHttpOrigin(engine.baseUrl, preset.baseUrl));
}

export function nativeSearchPreset(engine: TextEngineConfig) {
  if (!["openai", "gemini", "claude", "grok"].includes(engine.id)) return false;
  const preset = DEFAULT_TEXT_ENGINES.find(e => e.id === engine.id);
  return preset?.protocol === engine.protocol && preset.baseUrl === engine.baseUrl?.trim().replace(/\/+$/, "");
}

export function requestsProbeSearch(engine: TextEngineConfig) {
  if (nativeSearchPreset(engine)) return engine.probeWebSearch === true && engine.retrievalMode === "web" && !!engine.apiKey?.trim();
  return (engine.retrievalMode ?? (engine.supportsCitations ? "web" : "none")) === "web";
}

export function hasModelId(engine: Pick<TextEngineConfig, "model">) {
  return Boolean(engine.model?.trim()) && engine.model.trim() !== "bot-请填入火山应用ID";
}

export function usesPerplexityAgent(engine: EngineAddress) {
  if (engine.id !== "perplexity" || !usesProviderOrigin(engine)) return false;
  return /^\/(?:v1\/?|(?:v1\/)?(?:chat\/completions|agent|sonar|models)\/?)?$/.test(new URL(engine.baseUrl).pathname);
}

export function isEngineConfigured(engine: TextEngineConfig, envConfiguredIds: string[]) {
  if (!hasModelId(engine) || !engine.baseUrl.trim()) return false;
  if (engine.id === "ollama") return Boolean(engine.enabledForProbe && engine.baseUrl.trim());
  return Boolean(engine.apiKey.trim()) || (envConfiguredIds.includes(engine.id) && usesProviderOrigin(engine));
}

export type ProbeTarget = TextEngineConfig & { probeId?: string };

export function additionalProbeTarget(connection: TextEngineConfig, model: string): ProbeTarget {
  return { ...connection, model, name: `${connection.shortName} · ${model}`, shortName: model,
    probeId: `${connection.id}/${model}`, enabledForProbe: true };
}

export function selectedProbeTargets(engines: TextEngineConfig[]): ProbeTarget[] {
  const additional = engines.flatMap((connection) =>
    (connection.additionalProbeModels || []).filter((model) => model !== connection.model)
      .map((model) => additionalProbeTarget(connection, model))
  );
  return [...engines.filter((engine) => engine.enabledForProbe), ...additional];
}

// Retain an existing, working application when opening an older workspace.
export const LEGACY_ARK_BOT: TextEngineConfig = {
  id: "doubao-web", name: "豆包（已有应用）", shortName: "豆包联网", market: "domestic",
  protocol: "openai-compat", retrievalMode: "web", baseUrl: "https://ark.cn-beijing.volces.com/api/v3/bots",
  model: "", availableModels: [], apiKey: "", enabledForProbe: false, supportsCitations: true,
  note: "沿用此工作区已保存的应用配置。",
};

export const DEFAULT_TEXT_ENGINES: TextEngineConfig[] = [
  // 国内主流 AI 引擎
  {
    id: "deepseek",
    name: "DeepSeek",
    shortName: "DeepSeek",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "web",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-flash",
    availableModels: ["deepseek-flash", "deepseek-v4-pro"],
    apiKey: "",
    enabledForProbe: true,
    supportsCitations: true,
    note: "支持 V4 Flash 与原生 /v1/tools/search 联网搜索及 /v1/tools/fetch 网页读取，填入 Key 自动解锁建档真联网",
  },
  {
    id: "doubao",
    name: "豆包（火山方舟）",
    shortName: "豆包",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "none",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "doubao-seed-2-1-pro-260915",
    availableModels: ["doubao-seed-2-1-pro-260915", "doubao-seed-2-1-lite-260915", "doubao-seed-2-1-turbo-260628"],
    apiKey: "",
    enabledForProbe: true,
    note: "使用火山方舟 API Key 获取当前账户的文字模型。",
  },
  {
    id: "qwen",
    name: "通义千问（阿里云百炼）",
    shortName: "通义千问",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "none",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen3.7-plus",
    availableModels: ["qwen3.7-plus", "qwen3.8-flash", "qwen4-max"],
    apiKey: "",
    enabledForProbe: true,
    note: "阿里生态与电商问询高权重中文大模型",
  },
  {
    id: "kimi",
    name: "Kimi（Moonshot）",
    shortName: "Kimi",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "web",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "kimi-k3.1-pro",
    availableModels: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed", "kimi-k2.5"],
    apiKey: "",
    enabledForProbe: true,
    note: "长文本检索与深度对比评测常用 AI 助手",
  },
  {
    id: "hunyuan",
    name: "腾讯元宝 / 混元",
    shortName: "腾讯元宝",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "web",
    baseUrl: "https://tokenhub.tencentmaas.com/v1",
    model: "hy4-flash",
    availableModels: ["hy4-flash", "hy4", "hy3"],
    apiKey: "",
    enabledForProbe: true,
    note: "微信生态与公众号信源权重极高的 AI 引擎",
  },
  {
    id: "glm",
    name: "智谱清言（GLM）",
    shortName: "智谱 GLM",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "none",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-5.3-flash",
    availableModels: ["glm-5.3-flash", "glm-5.4", "glm-5.3"],
    apiKey: "",
    enabledForProbe: false,
    note: "政企与行业知识库常用国产模型",
  },
  {
    id: "ernie",
    name: "文心一言（千帆）",
    shortName: "文心一言",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "web",
    baseUrl: "https://qianfan.baidubce.com/v2",
    model: "ernie-5.1",
    availableModels: ["ernie-5.1", "ernie-light-dt-1.0"],
    apiKey: "",
    enabledForProbe: false,
    note: "深度绑定百度百科、百家号与百度搜索信源",
  },

  // 海外主流 AI 引擎 / AI 搜索
  {
    id: "openai",
    name: "ChatGPT（OpenAI）",
    shortName: "ChatGPT",
    market: "global",
    protocol: "openai-compat",
    retrievalMode: "none",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-5.4-mini",
    availableModels: ["gpt-5.4-mini", "gpt-6.2-sol", "gpt-6.2-astra"],
    apiKey: "",
    enabledForProbe: true,
    note: "普通调用使用 Chat Completions，开启联网探测后使用 Responses 网页搜索",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    shortName: "Gemini",
    market: "global",
    protocol: "openai-compat",
    retrievalMode: "none",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-3.8-flash",
    availableModels: ["gemini-3.8-flash", "gemini-2.5-flash"],
    apiKey: "",
    enabledForProbe: true,
    note: "联网探测使用 Gemini API 的 Google 搜索，不能代表搜索结果页或应用实测",
  },
  {
    id: "claude",
    name: "Anthropic Claude",
    shortName: "Claude",
    market: "global",
    protocol: "anthropic",
    retrievalMode: "none",
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-5-5",
    availableModels: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
    apiKey: "",
    enabledForProbe: false,
    note: "使用 Anthropic Messages，联网探测需模型及组织支持网页搜索",
  },
  {
    id: "perplexity",
    name: "Perplexity AI Search",
    shortName: "Perplexity",
    market: "global",
    protocol: "perplexity",
    retrievalMode: "web",
    baseUrl: "https://api.perplexity.ai/v1",
    model: "perplexity/sonar",
    availableModels: ["perplexity/sonar", "perplexity/glm-5.3-flash", "google/gemini-3.8-flash"],
    apiKey: "",
    enabledForProbe: true,
    supportsCitations: true,
    note: "使用 Perplexity Agent API 搜索并返回来源，支持已有 Sonar 模型 ID",
  },
  {
    id: "grok",
    name: "xAI Grok",
    shortName: "Grok",
    market: "global",
    protocol: "openai-compat",
    retrievalMode: "web",
    baseUrl: "https://api.x.ai/v1",
    model: "grok-4.7",
    availableModels: ["grok-4.7", "grok-4.20"],
    apiKey: "",
    enabledForProbe: false,
    note: "联网探测使用 Responses 网页搜索，不启用 X 搜索",
  },
  {
    id: "openrouter",
    name: "OpenRouter 聚合路由",
    shortName: "OpenRouter",
    market: "global",
    protocol: "openai-compat",
    retrievalMode: "none",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "google/gemini-3.8-flash",
    availableModels: [
      "google/gemini-3.8-flash",
      "anthropic/claude-sonnet-5.5",
      "openai/gpt-5.4-mini",
      "perplexity/sonar-pro",
    ],
    apiKey: "",
    enabledForProbe: false,
    note: "一个 Key 调用全球多款模型，适合统一管理海外探测",
  },
  {
    id: "ollama",
    name: "Ollama 本地模型",
    shortName: "Ollama 本地",
    market: "domestic",
    protocol: "openai-compat",
    retrievalMode: "none",
    baseUrl: defaultOllamaUrl,
    model: "qwen3:14b",
    availableModels: ["qwen3:14b", "deepseek-r1:14b", "llama3.3"],
    apiKey: "ollama-local",
    enabledForProbe: false,
    note: "完全离线零 API 成本，适合本地隐私品牌顾问与草稿撰写",
  },
];
