import { DEFAULT_TEXT_ENGINES, LEGACY_ARK_BOT, usesArkBotId, usesPerplexityAgent, usesProviderOrigin } from "@/data/engines";
import { modelBaseUrl, outboundFetch } from "@/lib/server/outbound";
import { llmBasePath, resolveEngineApiKey } from "@/lib/llm/adapter";
import type { TextEngineConfig } from "@/types/geo";

type Connection = Pick<TextEngineConfig, "id" | "baseUrl" | "apiKey">;
type ModelRow = {
  id?: string;
  name?: string;
  model?: string;
  architecture?: { output_modalities?: string[] };
  modalities?: { output?: string[] };
  supportedGenerationMethods?: string[];
};

export class ModelCatalogError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function modelId(row: ModelRow | string, google: boolean) {
  if (typeof row === "string") row = { id: row };
  if (!row || typeof row !== "object") return "";
  const outputs = row.architecture?.output_modalities ?? row.modalities?.output;
  if (Array.isArray(outputs) && !outputs.some((value) => String(value).toLowerCase() === "text")) return "";
  if (google && Array.isArray(row.supportedGenerationMethods) && !row.supportedGenerationMethods.includes("generateContent")) return "";
  const id = row.id ?? row.name ?? row.model;
  if (typeof id !== "string") return "";
  const value = google ? id.trim().replace(/^models\//, "") : id.trim();
  // Some compatible catalogs expose every API family without capability metadata.
  if (!Array.isArray(outputs) && /(?:^|[/:._-])(?:embeddings?|reranker?|rerank|whisper|tts|transcribe|moderation|gpt-image|dall-e|sora|veo|seedream|seedance|realtime)(?:$|[/:._-])/i.test(value)) return "";
  return value;
}

export async function listEngineModels(connection: Connection, signal: AbortSignal): Promise<string[]> {
  const preset = connection.id === LEGACY_ARK_BOT.id ? LEGACY_ARK_BOT : DEFAULT_TEXT_ENGINES.find((e) => e.id === connection.id);
  if (!preset) throw new ModelCatalogError("请选择已支持的模型服务商。", 400);

  let url: URL;
  try {
    url = modelBaseUrl(connection);
  } catch {
    throw new ModelCatalogError("请填写有效的模型服务 Base URL。", 400);
  }
  if (url.username || url.password) throw new ModelCatalogError("请将密钥填写在 API Key 栏。", 400);
  if (usesArkBotId(connection)) throw new ModelCatalogError("已有应用沿用保存的配置。新接入请选择豆包（火山方舟）。", 422);
  const official = usesProviderOrigin(connection);
  const google = preset.id === "gemini" && official;
  const anthropic = preset.protocol === "anthropic";
  const openRouter = preset.id === "openrouter" && official;
  const ollama = preset.id === "ollama";
  const suppliedKey = connection.apiKey.trim();
  // A server-side key belongs to the provider configured in the environment.
  const key = suppliedKey || (official && !ollama ? resolveEngineApiKey(preset) : "");
  if (!key && official && !ollama && !openRouter) {
    throw new ModelCatalogError("请先填写此服务商的 API Key，再同步模型。", 400);
  }

  const headers = new Headers({ Accept: "application/json" });
  const basePath = llmBasePath(url);
  if (google) {
    url.pathname = (basePath.replace(/\/openai$/, "") || "/v1beta") + "/models";
    url.searchParams.set("pageSize", "1000");
    headers.set("x-goog-api-key", key);
  } else if (anthropic) {
    url.pathname = (basePath.endsWith("/v1") ? basePath : basePath + "/v1") + "/models";
    url.searchParams.set("limit", "100");
    headers.set("anthropic-version", "2023-06-01");
    if (key) headers.set("x-api-key", key);
  } else {
    // Ollama exposes the native catalog at /api/tags and the compatible one at /v1/models.
    if (usesPerplexityAgent(connection)) {
      url.pathname = "/v1/models";
    } else if (ollama && (!basePath || basePath.endsWith("/api"))) {
      url.pathname = (basePath || "/api") + "/tags";
    } else {
      url.pathname = basePath + (openRouter && key ? "/models/user" : "/models");
    }
    if (key && !(ollama && key === "ollama-local")) headers.set("Authorization", `Bearer ${key}`);
  }

  const ids = new Set<string>();
  const cursors = new Set<string>();
  for (;;) {
    const response = await outboundFetch(url, { headers, ollama, signal });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new ModelCatalogError("服务商拒绝读取模型目录，请核对 API Key、服务地址和账户权限。", response.status);
      if ([404, 405, 501].includes(response.status)) throw new ModelCatalogError("服务商未开放模型目录，可用当前预设模型测试连通。", 422);
      if (response.status === 429) throw new ModelCatalogError("服务商限制了请求频率，请稍后重试。", 429);
      throw new ModelCatalogError(`服务商未能返回模型目录（HTTP ${response.status}），请稍后重试。`, 502);
    }
    const data = await response.json().catch(() => null);
    const rows = data?.data ?? data?.models;
    if (!Array.isArray(rows)) throw new ModelCatalogError("服务商未返回模型目录，请重新同步或测试当前预设模型。", 502);
    for (const row of rows) {
      const id = modelId(row, google);
      if (id) ids.add(id);
      if (id.length > 1024 || ids.size > 20_000) throw new ModelCatalogError("服务商模型目录超过大小限制。", 502);
    }
    const cursor = google ? data.nextPageToken : data.has_more ? data.last_id : undefined;
    if (!cursor && !data.has_more) break;
    if (typeof cursor !== "string" || !cursor || cursors.has(cursor) || cursors.size >= 100) {
      throw new ModelCatalogError("服务商返回的分页信息异常，本次目录未保存。", 502);
    }
    cursors.add(cursor);
    url.searchParams.set(google ? "pageToken" : anthropic ? "after_id" : "after", cursor);
  }
  return [...ids];
}
