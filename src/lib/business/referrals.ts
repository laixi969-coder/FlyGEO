import { db, digest, BusinessError } from "./database";

const DAY = 86_400_000;
export const referralDay = (at: number) => new Date(at + 8 * 3600_000).toISOString().slice(0, 10);

export function referralStats(brand: string, customer?: string, month?: string, now = Date.now()) {
  if (month && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new BusinessError("引流统计月份无效。");
  const trackingId = customer ? digest(JSON.stringify([customer, brand])) : brand;
  const first = month ? month + "-01" : "0000-01-01";
  const last = month ? month + "-31" : referralDay(now);
  const sql = db();
  const rows = sql
    .prepare(
      `SELECT engine, SUM(count) AS count,
      SUM(CASE WHEN day >= ? THEN count ELSE 0 END) AS recent
    FROM referral_totals WHERE brand_id=? AND day BETWEEN ? AND ?
    GROUP BY engine ORDER BY count DESC, engine`,
    )
    .all(referralDay(now - 6 * DAY), trackingId, first, last);
  const byLanding = sql
    .prepare(
      `SELECT path, SUM(count) AS count
    FROM referral_totals WHERE brand_id=? AND day BETWEEN ? AND ?
    GROUP BY path ORDER BY count DESC, path LIMIT 15`,
    )
    .all(trackingId, first, last)
    .map((r) => ({ path: String(r.path), count: Number(r.count) }));
  const legacy = sql
    .prepare(
      `SELECT COUNT(*) AS count FROM referral_events WHERE brand_id=? AND verified_source=0
    AND date(at/1000,'unixepoch','+8 hours') BETWEEN ? AND ?`,
    )
    .get(trackingId, first, last);
  return {
    trackingId,
    month: month || "",
    legacy: Number(legacy?.count || 0),
    total: rows.reduce((n, r) => n + Number(r.count), 0),
    last7d: rows.reduce((n, r) => n + Number(r.recent), 0),
    byEngine: rows.map((r) => ({ engine: String(r.engine), count: Number(r.count) })),
    byLanding,
    first,
    last,
  };
}
