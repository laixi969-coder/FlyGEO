import type { Metadata } from "next";
import { GeoShell } from "@/components/shell/GeoShell";
import { LlmHubModal } from "@/components/modals/LlmHubModal";

export const metadata: Metadata = { title: "模型 API 设置 · FlyGEO" };

export default async function ApiSettingsPage({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const { provider } = await searchParams;
  return (
    <GeoShell>
      <LlmHubModal key={provider} asPage initialProvider={provider} />
    </GeoShell>
  );
}
