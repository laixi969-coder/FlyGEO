import { rm } from "node:fs/promises";
import path from "node:path";
import { db } from "./database";

export const validReportId = (id: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{48})$/.test(id);
export const reportDirectory = () =>
  process.env.FLYGEO_REPORT_DIR || path.join(process.cwd(), ".flygeo-client-reports");

/**
 * Removes report directories whose links have been expired or revoked for longer than retentionDays.
 */
export async function pruneExpiredReports(retentionDays = 30, now = Date.now()) {
  const cutoff = now - retentionDays * 86_400_000;
  const expired = db()
    .prepare("SELECT id FROM report_links WHERE (revoked=1 AND created<?) OR expires<?")
    .all(cutoff, cutoff) as Array<{ id: string }>;
  let removed = 0;
  for (const row of expired) {
    if (!validReportId(row.id)) continue;
    try {
      await rm(path.join(reportDirectory(), row.id), { recursive: true, force: true });
      removed++;
    } catch {
      /* Ignore individual directory errors */
    }
  }
  return removed;
}
