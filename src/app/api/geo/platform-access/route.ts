import { workspaceGet } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import { DOMESTIC_PLATFORMS } from "@/lib/geo/domesticCoverage";

async function handleGet(request: Request) {
  const id = new URL(request.url).searchParams.get("platform");
  const platform = DOMESTIC_PLATFORMS.find((item) => item.id === id);
  if (!platform) return NextResponse.json({ error: "未知平台" }, { status: 400 });

  const timestamp = new Date().toISOString();
  try {
    const response = await fetch(platform.home, {
      method: "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    return NextResponse.json({ timestamp, status: response.status, reached: true });
  } catch (error) {
    const timedOut = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
    return NextResponse.json({ timestamp, reached: false, error: timedOut ? "官网连接超时" : "连接官网失败" });
  }
}

export const GET = workspaceGet(handleGet);
