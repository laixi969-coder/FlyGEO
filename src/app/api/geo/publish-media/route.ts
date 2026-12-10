import { configuredGateways } from "@/lib/business/gateways";
import { subject } from "@/lib/business/database";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import { dispatchToGateway } from "@/lib/geo/gatewayDispatcher";
import type { DistributionGateway } from "@/types/geo";

interface PublishMediaRequest {
  // New multi-gateway format
  gateway?: DistributionGateway;
  testOnly?: boolean;

  // Legacy single-gateway fallback format
  webhookUrl?: string;
  token?: string;
  providerName?: string;

  // Media payload
  brandName?: string;
  channelId?: string;
  channelName?: string;
  platform?: string;
  priceYuan?: number;
  title?: string;
  content?: string;
  targetPrompt?: string;
}

/**
 * Dispatches a media placement order (or gateway connectivity test) to any configured
 * DistributionGateway (CN PR API / Global PR API / WordPress / Ghost / Feishu / WeCom / DingTalk / Custom).
 */
async function handlePost(req: Request) {
  try {
    const body = (await req.json()) as PublishMediaRequest;

    if (subject(req,"customer") && body.gateway?.serverManaged) {
      const managed=configuredGateways().find(g=>g.id===body.gateway?.id && g.enabled && g.scope!=="creator");
      if (!managed || body.testOnly) return NextResponse.json({error:"渠道不可用"},{status:403});
      body.gateway=managed;
    }

    const gateway: DistributionGateway | null = body.gateway
      ? body.gateway
      : body.webhookUrl?.trim()
        ? {
            id: "legacy-webhook",
            name: body.providerName?.trim() || "外部发稿接口",
            preset: "custom_webhook",
            scope: "media",
            enabled: true,
            endpointUrl: body.webhookUrl.trim(),
            authMode: body.token?.trim() ? "bearer" : "none",
            apiKey: body.token?.trim() || "",
            createdAt: new Date().toISOString(),
          }
        : null;

    if (!gateway || !gateway.endpointUrl?.trim()) {
      return NextResponse.json(
        { ok: false, message: "未配置外部发稿 API / Webhook 地址，已仅在本地创建发稿跟踪单" },
        { status: 400 }
      );
    }

    const result = await dispatchToGateway({
      gateway,
      kind: body.testOnly ? "test" : "media",
      mediaPayload: body.testOnly
        ? undefined
        : {
            brandName: body.brandName || "",
            channelId: body.channelId || "",
            channelName: body.channelName || "",
            platform: body.platform || "",
            priceYuan: body.priceYuan,
            title: body.title || "",
            content: body.content || "",
            targetPrompt: body.targetPrompt || "",
          },
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "发稿接口调用失败" },
      { status: 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
