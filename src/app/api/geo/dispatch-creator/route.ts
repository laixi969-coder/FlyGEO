import { configuredGateways, customerGatewayResult } from "@/lib/business/gateways";
import { findCachedDelivery, recordDelivery } from "@/lib/business/deliveries";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { logEvent } from "@/lib/server/logger";
import { NextResponse } from "next/server";
import { dispatchToGateway, type GatewayDispatchResult } from "@/lib/geo/gatewayDispatcher";
import type { DistributionGateway } from "@/types/geo";

interface DispatchCreatorRequest {
  gateways: DistributionGateway[];
  brandName: string;
  creatorName: string;
  platform: string;
  budgetYuan: number;
  brief: string;
  isCustomScout?: boolean;
  idempotencyKey?: string;
}

/**
 * Dispatches a creator collaboration / custom scouting inquiry to one or multiple
 * configured creator fulfillment gateways (Feishu / WeCom / DingTalk / Custom Webhook).
 */
async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as DispatchCreatorRequest;
    const owner = customerId ? `customer:${customerId}` : "workspace";
    const rawKey = (req.headers.get("idempotency-key") || body.idempotencyKey || "").trim();
    const idempotencyKey = rawKey && /^[\w.:-]{6,128}$/.test(rawKey) ? `${owner}:creator:${rawKey}` : undefined;

    if (idempotencyKey) {
      const cached = findCachedDelivery(owner, idempotencyKey);
      if (cached) {
        return NextResponse.json(cached.body, {
          status: cached.status,
          headers: { "X-Idempotent-Replay": "1" },
        });
      }
    }

    const managed = new Map(
      (customerId ? configuredGateways("creator") : []).map((g) => [g.id, { ...g, serverManaged: true }]),
    );
    const validGateways = (body.gateways || []).flatMap((g) => {
      if (!g.serverManaged) return g.enabled && g.endpointUrl?.trim() ? [g] : [];
      const saved = managed.get(g.id);
      managed.delete(g.id); // Submit once when the same managed gateway is selected twice.
      return saved ? [saved] : [];
    });

    if (validGateways.length > 16) {
      return NextResponse.json(
        { ok: false, results: [], message: "每次最多提交到 16 个网关，请分批派单。" },
        { status: 413 },
      );
    }
    if (validGateways.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          results: [],
          message: "未配置已启用的达人履约 Webhook / API 网关，已仅在本地建立建联记录",
        },
        { status: 200 },
      );
    }

    const results: GatewayDispatchResult[] = await Promise.all(
      validGateways.map(async (gateway) => {
        const result = await dispatchToGateway({
          gateway,
          kind: "creator",
          creatorPayload: {
            brandName: body.brandName || "",
            creatorName: body.creatorName || "定制达人寻访需求",
            platform: body.platform || "抖音 / 小红书",
            budgetYuan: Number(body.budgetYuan) || 0,
            brief: body.brief || "",
            isCustomScout: body.isCustomScout,
          },
        });
        return gateway.serverManaged ? customerGatewayResult(result) : result;
      }),
    );

    const succeeded = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    const firstOrderId = succeeded.find((r) => r.externalOrderId)?.externalOrderId || "";

    let message = "";
    if (succeeded.length === results.length) {
      message = `已成功推送至 ${succeeded.map((r) => r.gatewayName).join("、")}`;
    } else if (succeeded.length > 0) {
      message = `部分推送成功（成功：${succeeded.map((r) => r.gatewayName).join("、")}；失败：${failed.map((r) => `${r.gatewayName} - ${r.message}`).join("；")}）`;
    } else {
      message = failed.map((r) => r.message).join("；");
    }

    const payload = {
      ok: succeeded.length > 0,
      results,
      externalOrderId: firstOrderId || undefined,
      gatewayName: succeeded.map((r) => r.gatewayName).join(" / ") || validGateways[0].name,
      message,
    };

    recordDelivery({
      idempotencyKey,
      owner,
      kind: "creator",
      gatewayId: validGateways.map((g) => g.id).join(",").slice(0, 120),
      gatewayName: payload.gatewayName.slice(0, 120),
      status: payload.ok ? "delivered" : "dead_letter",
      attempts: Math.max(...results.map((r) => r.attempts ?? 1)),
      httpStatus: results.find((r) => r.httpStatus)?.httpStatus,
      externalOrderId: firstOrderId || undefined,
      message,
      responseJson: JSON.stringify(payload),
    });
    if (!payload.ok) {
      logEvent("warn", "gateway.creator_dead_letter", { owner, gateways: validGateways.length });
    }

    return NextResponse.json(payload);
  } catch (err) {
    logEvent("error", "gateway.dispatch_creator_error", { error: err });
    return NextResponse.json(
      { ok: false, results: [], message: err instanceof Error ? err.message : "达人派单接口调用失败" },
      { status: 500 },
    );
  }
}

export const POST = workspacePost(handlePost);
