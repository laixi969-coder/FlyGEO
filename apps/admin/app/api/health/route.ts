export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { ok: true, status: "healthy", service: "flygeo-admin", timestamp: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
