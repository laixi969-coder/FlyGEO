import { db } from "@/lib/business/database";
import { migrationStatus } from "@/lib/business/schemaMigrations";
import { logEvent } from "@/lib/server/logger";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    const sql = db();
    sql.prepare("SELECT 1 AS ok").get();
    const { applied } = migrationStatus(sql);
    return Response.json(
      {
        ok: true,
        status: "healthy",
        schemaVersion: applied.at(-1)?.version ?? 0,
        timestamp: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    logEvent("error", "health.check_failed", { error: err });
    return Response.json(
      { ok: false, status: "unhealthy", timestamp: new Date().toISOString() },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
