import { workspacePost } from "@/lib/server/workspaceRoute";
import { DestinationError } from "@/lib/server/outbound";
import { NextResponse } from "next/server";
import { hasModelId } from "@/data/engines";
import { callTextEngine, resolveEngineApiKey } from "@/lib/llm/adapter";
import type { TextEngineConfig } from "@/types/geo";

async function handlePost(req: Request) {
  try {
    const body = (await req.json()) as { engine: TextEngineConfig };
    const engine = body.engine;
    if (!engine) {
      return NextResponse.json({ ok: false, message: "缺少模型引擎配置" }, { status: 400 });
    }
    if (!hasModelId(engine)) {
      return NextResponse.json({ ok: false, message: "尚未匹配到文字模型，请检查服务商权限并重新同步。" }, { status: 400 });
    }
    const resolvedKey = resolveEngineApiKey(engine);
    if (!resolvedKey) {
      return NextResponse.json(
        { ok: false, message: `请先填入 ${engine.name} 的 API Key（或在 .env.local 中配置）` },
        { status: 400 }
      );
    }
    if (!engine.baseUrl?.trim()) {
      return NextResponse.json(
        { ok: false, message: `请填写 ${engine.name} 的 Base URL` },
        { status: 400 }
      );
    }

    const res = await callTextEngine({
      engine,
      userPrompt: "Reply OK",
      maxTokens: 16,
      temperature: 0,
      timeoutMs: 15000,
    });

    return NextResponse.json({
      ok: true,
      message: `${engine.name} 连通正常（${res.model} · ${res.latencyMs}ms）`,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "连接失败" },
      { status: err instanceof DestinationError ? 400 : 502 }
    );
  }
}

export const POST = workspacePost(handlePost);
