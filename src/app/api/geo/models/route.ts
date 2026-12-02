import { workspacePost } from "@/lib/server/workspaceRoute";
import { DestinationError } from "@/lib/server/outbound";
import { NextResponse } from "next/server";
import { listEngineModels, ModelCatalogError } from "@/lib/llm/modelCatalog";

async function handlePost(request: Request) {
  const body = await request.json().catch(() => null);
  const engine = body?.engine;
  if (typeof engine?.id !== "string" || typeof engine.baseUrl !== "string" || (engine.apiKey != null && typeof engine.apiKey !== "string")) {
    return NextResponse.json({ error: "缺少有效的服务商或 Base URL。" }, { status: 400 });
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20000)]);
  try {
    const models = await listEngineModels({ id: engine.id, baseUrl: engine.baseUrl, apiKey: engine.apiKey ?? "" }, signal);
    return NextResponse.json({ models }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DestinationError) return NextResponse.json({ error: error.message }, { status: 400 });
    const known = error instanceof ModelCatalogError;
    const message = known ? error.message : signal.aborted ? "读取模型目录超时或已取消，请重试。" : "无法连接模型服务，请核对 Base URL 和网络。";
    return NextResponse.json({ error: message }, { status: known ? error.status : signal.aborted ? 504 : 502 });
  }
}

export const POST = workspacePost(handlePost);
