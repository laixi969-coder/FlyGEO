import { NextResponse } from "next/server";
import { callTextEngine, resolveEngineApiKey } from "@/lib/llm/adapter";
import type { TextEngineConfig } from "@/types/geo";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { engine: TextEngineConfig };
    const engine = body.engine;
    if (!engine) {
      return NextResponse.json({ ok: false, message: "缺少模型引擎配置" }, { status: 400 });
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
      { status: 502 }
    );
  }
}
