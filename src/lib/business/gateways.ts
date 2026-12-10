import type { DistributionGateway } from "@/types/geo";
import { settings } from "./database";

export function configuredGateways(): DistributionGateway[] {
  return settings().distributionGateways || [];
}
export function publicGateways() {
  return configuredGateways()
    .filter((g) => g.enabled && g.endpointUrl?.trim())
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
