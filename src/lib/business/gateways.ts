import { CURATED_MEDIA_CHANNELS } from "@/data/mediaChannels";
import type { GatewayDispatchResult } from "@/lib/geo/gatewayDispatcher";
import type { DistributionGateway, MediaChannel } from "@/types/geo";
import { readSetting } from "./database";

export function configuredMediaChannels(): MediaChannel[] {
  return readSetting<MediaChannel[]>("mediaChannels") ?? CURATED_MEDIA_CHANNELS;
}

export function configuredGateways(scope?: "media" | "creator") {
  const gateways = readSetting<DistributionGateway[]>("distributionGateways") ?? [];
  return gateways.filter(g => g.enabled && g.endpointUrl?.trim() && (!scope || g.scope === scope || g.scope === "both"));
}

export function customerGatewayResult(result: GatewayDispatchResult) {
  if (result.ok) return result;
  const status = result.httpStatus ? `（HTTP ${result.httpStatus}）` : "";
  return { ok: false, gatewayId: result.gatewayId, gatewayName: result.gatewayName, httpStatus: result.httpStatus,
    message: `托管网关「${result.gatewayName}」推送失败${status}，请联系运营人员核查。` };
}

export function publicGateways() {
  return configuredGateways()
    .map((g) => ({
      id: g.id,
      name: g.name,
      scope: g.scope,
      preset: g.preset,
      isDefault: g.isDefault,
      enabled: true,
      serverManaged: true,
      defaultChannelTypes: g.defaultChannelTypes,
      referenceUnitPrice: g.referenceUnitPrice,
      endpointUrl: "",
      authMode: "none" as const,
      createdAt: g.createdAt,
    }));
}
