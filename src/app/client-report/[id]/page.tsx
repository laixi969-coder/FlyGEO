import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { readEdition } from "@/lib/geo/clientReportStore";
import { reportIndex } from "@/lib/geo/clientReport";
import { ClientDashboard } from "@/components/client-report/ClientDashboard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "品牌 GEO 监测报表 · FlyGEO", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function ClientReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ version?: string | string[] }> }) {
  const { id } = await params;
  const { version } = await searchParams;
  if (version !== undefined && (typeof version !== "string" || !/^[1-9]\d{0,9}$/.test(version))) notFound();
  const edition = await readEdition(id, version ? Number(version) : undefined);
  if (!edition) notFound();
  return <ClientDashboard id={id} data={reportIndex(edition.data)} history={edition.history} pinned={Boolean(version)} />;
}
