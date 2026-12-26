import { configuredGateways, configuredMediaChannels, customerGatewayResult } from "@/lib/business/gateways";
import { readSetting } from "@/lib/business/database";
import { findCachedDelivery, recordDelivery } from "@/lib/business/deliveries";
import { MASKED_SECRET } from "@/lib/business/secrets";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { requestError } from "@/lib/server/workspaceAccess";
import { logEvent } from "@/lib/server/logger";
import { NextResponse } from "next/server";
import { dispatchToGateway } from "@/lib/geo/gatewayDispatcher";
import { signedOff } from "@/lib/geo/publication";
import { publicationEvidenceIssue, publicTextIssue } from "@/lib/geo/articleEvidence";
import type { ArticleClaimEvidence, DistributionGateway, EditorialCheck } from "@/types/geo";

interface PublishMediaRequest {
  // New multi-gateway format
  gateway?: DistributionGateway;
  testOnly?: boolean;
  idempotencyKey?: string;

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
  articleId?: string;
  articleRevision?: number;
  editorialChecks?: EditorialCheck[];
  claimEvidence?: ArticleClaimEvidence[];
}

function hydrateMaskedGateway(gw: DistributionGateway): DistributionGateway {
  const hasMasked =
    gw.apiKey === MASKED_SECRET ||
    gw.apiSecret === MASKED_SECRET ||
    gw.extraHeadersJson === MASKED_SECRET;
  if (!hasMasked) return gw;
  const saved = (readSetting<DistributionGateway[]>("distributionGateways") ?? []).find((g) => g.id === gw.id);
  if (!saved) return gw;
  return {
    ...gw,
    apiKey: gw.apiKey === MASKED_SECRET ? saved.apiKey : gw.apiKey,
    apiSecret: gw.apiSecret === MASKED_SECRET ? saved.apiSecret : gw.apiSecret,
    extraHeadersJson: gw.extraHeadersJson === MASKED_SECRET ? saved.extraHeadersJson : gw.extraHeadersJson,
  };
}

/**
 * Dispatches a media placement order (or gateway connectivity test) to any configured
 * DistributionGateway (CN PR API / Global PR API / WordPress / Ghost / Feishu / WeCom / DingTalk / Custom).
 */
async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as PublishMediaRequest;
    const owner = customerId ? `customer:${customerId}` : "workspace";
    const rawKey = (req.headers.get("idempotency-key") || body.idempotencyKey || "").trim();
    const idempotencyKey = !body.testOnly && rawKey && /^[\w.:-]{6,128}$/.test(rawKey) ? `${owner}:media:${rawKey}` : undefined;

    if (idempotencyKey) {
      const cached = findCachedDelivery(owner, idempotencyKey);
      if (cached) {
        return NextResponse.json(cached.body, {
          status: cached.status,
          headers: { "X-Idempotent-Replay": "1" },
        });
      }
    }

    const serverManaged = customerId && body.gateway?.serverManaged;
    if (serverManaged) {
      const managed = configuredGateways("media").find((g) => g.id === body.gateway?.id);
      if (!managed || body.testOnly) return requestError("发稿网关不可用", 403);
      const channel = configuredMediaChannels().find((ch) => ch.id === body.channelId);
      if (
        !channel ||
        !Number.isFinite(channel.priceYuan) ||
        channel.priceYuan < 0 ||
        (body.priceYuan !== undefined && body.priceYuan !== channel.priceYuan)
      ) {
        return requestError("渠道或报价已变更，请重新确认发稿单", 409);
      }
      body.gateway = managed;
      body.channelName = channel.name;
      body.platform = channel.platform;
      body.priceYuan = channel.priceYuan;
    }

    const rawGateway: DistributionGateway | null = body.gateway
      ? (!customerId ? hydrateMaskedGateway(body.gateway) : body.gateway)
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

    if (!rawGateway || !rawGateway.endpointUrl?.trim()) {
      return NextResponse.json(
        { ok: false, message: "未配置外部发稿 API / Webhook 地址，已仅在本地创建发稿跟踪单" },
        { status: 400 },
      );
    }

    if (body.testOnly !== true && (
      typeof body.articleId !== "string" || !body.articleId.trim() ||
      typeof body.title !== "string" || !body.title.trim() ||
      typeof body.content !== "string" || !body.content.trim() ||
      !signedOff(body.articleRevision, body.editorialChecks)
    )) return requestError("发稿前需选择稿件并完成当前版本的五项审校", 422);

    if (body.testOnly !== true) {
      const issue = publicTextIssue(body.title + "\n" + body.content) || publicationEvidenceIssue({
        title: body.title!, content: body.content!, revision: body.articleRevision, claimEvidence: body.claimEvidence,
      });
      if (issue) return requestError(issue, 422);
    }

    const result = await dispatchToGateway({
      gateway: rawGateway,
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
          },
    });

    const responsePayload = serverManaged ? customerGatewayResult(result) : result;
    if (!body.testOnly) {
      recordDelivery({
        idempotencyKey,
        owner,
        kind: "media",
        gatewayId: rawGateway.id,
        gatewayName: rawGateway.name,
        status: result.ok ? "delivered" : "dead_letter",
        attempts: result.attempts ?? 1,
        httpStatus: result.httpStatus,
        externalOrderId: result.externalOrderId,
        publishedUrl: result.publishedUrl,
        message: result.message,
        responseJson: JSON.stringify(responsePayload),
      });
      if (!result.ok) {
        logEvent("warn", "gateway.media_dead_letter", {
          owner,
          gatewayId: rawGateway.id,
          httpStatus: result.httpStatus,
          attempts: result.attempts,
        });
      }
    }

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (err) {
    logEvent("error", "gateway.publish_media_error", { error: err });
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "发稿接口调用失败" },
      { status: 500 },
    );
  }
}

export const POST = workspacePost(handlePost);
