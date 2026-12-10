import { configuredGateways, customerGatewayResult } from "@/lib/business/gateways";
import { workspacePost } from "@/lib/server/workspaceRoute";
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
}

/**
 * Dispatches a creator collaboration / custom scouting inquiry to one or multiple
 * configured creator fulfillment gateways (Feishu / WeCom / DingTalk / Custom Webhook).
 */
async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as DispatchCreatorRequest;
    const managed = new Map((customerId ? configuredGateways("creator") : []).map(g => [g.id, { ...g, serverManaged: true }]));
    const validGateways = (body.gateways || []).flatMap(g => {
      if (!g.serverManaged) return g.enabled && g.endpointUrl?.trim() ? [g] : [];
      const saved = managed.get(g.id);
      managed.delete(g.id); // Submit once when the same managed gateway is selected twice.
      return saved ? [saved] : [];
    });

    if (validGateways.length > 16) {
      return NextResponse.json({ ok: false, results: [], message: "每次最多提交到 16 个网关，请分批派单。" }, { status: 413 });
    }
    if (validGateways.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          results: [],
          message: "未配置已启用的达人履约 Webhook / API 网关，已仅在本地建立建联记录",
        },
        { status: 200 }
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
      })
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

    return NextResponse.json({
      ok: succeeded.length > 0,
      results,
      externalOrderId: firstOrderId || undefined,
      gatewayName: succeeded.map((r) => r.gatewayName).join(" / ") || validGateways[0].name,
      message,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, results: [], message: err instanceof Error ? err.message : "达人派单接口调用失败" },
      { status: 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
