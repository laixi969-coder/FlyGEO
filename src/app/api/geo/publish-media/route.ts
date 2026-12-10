import { configuredGateways, configuredMediaChannels, customerGatewayResult } from "@/lib/business/gateways";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { requestError } from "@/lib/server/workspaceAccess";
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
async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as PublishMediaRequest;

    const serverManaged = customerId && body.gateway?.serverManaged;
    if (serverManaged) {
      const managed = configuredGateways("media").find(g => g.id === body.gateway?.id);
      if (!managed || body.testOnly) return requestError("发稿网关不可用", 403);
      const channel = configuredMediaChannels().find(ch => ch.id === body.channelId);
      if (!channel || !Number.isFinite(channel.priceYuan) || channel.priceYuan < 0 ||
          (body.priceYuan !== undefined && body.priceYuan !== channel.priceYuan)) {
        return requestError("渠道或报价已变更，请重新确认发稿单", 409);
      }
      body.gateway = managed;
      body.channelName = channel.name;
      body.platform = channel.platform;
      body.priceYuan = channel.priceYuan;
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

    return NextResponse.json(serverManaged ? customerGatewayResult(result) : result, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "发稿接口调用失败" },
      { status: 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
