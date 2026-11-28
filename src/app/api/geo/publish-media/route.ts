import { NextResponse } from "next/server";
import { assertSafeLlmUrl } from "@/lib/llm/adapter";

interface PublishMediaRequest {
  webhookUrl: string;
  token?: string;
  providerName?: string;
  brandName: string;
  channelId: string;
  channelName: string;
  platform: string;
  title: string;
  content: string;
  targetPrompt?: string;
}

/**
 * Dispatches a media placement order to a configured third-party PR / media distribution API
 * or self-hosted publishing gateway (WordPress / Ghost / WeChat Draft API).
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as PublishMediaRequest;
    const rawUrl = (body.webhookUrl || "").trim();
    if (!rawUrl) {
      return NextResponse.json(
        { ok: false, message: "未配置外部发稿 API / Webhook 地址，已仅在本地创建发稿跟踪单" },
        { status: 400 }
      );
    }

    const parsed = assertSafeLlmUrl(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return NextResponse.json({ ok: false, message: "发稿接口仅支持 HTTP/HTTPS 协议" }, { status: 400 });
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (body.token?.trim()) {
      headers.Authorization = `Bearer ${body.token.trim()}`;
    }

    const res = await fetch(parsed.toString(), {
      method: "POST",
      headers,
      redirect: "error",
      body: JSON.stringify({
        source: "FlyGEO",
        brandName: body.brandName,
        channelId: body.channelId,
        channelName: body.channelName,
        platform: body.platform,
        title: body.title,
        content: body.content,
        targetPrompt: body.targetPrompt || "",
        submittedAt: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(15000),
    });

    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          message: `外部发稿接口返回异常 (${res.status}): ${text.slice(0, 160)}`,
        },
        { status: 200 }
      );
    }

    let publishedUrl = "";
    let externalOrderId = "";
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      publishedUrl = String(json.publishedUrl || json.url || json.articleUrl || "").trim();
      externalOrderId = String(json.orderId || json.id || json.taskId || "").trim();
    } catch {
      // Plain text 200 acknowledgement
    }

    return NextResponse.json({
      ok: true,
      publishedUrl,
      externalOrderId,
      message: publishedUrl
        ? `已推送至 ${body.providerName || "外部发稿接口"} 并自动回填出稿链接`
        : `已成功提交发稿单至 ${body.providerName || "外部发稿接口"}，等待平台出稿回调`,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "发稿接口调用失败" },
      { status: 500 }
    );
  }
}
