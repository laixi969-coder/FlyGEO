import { atomic, db, digest, BusinessError } from "./database";

const DAY = 86_400_000;
export const referralDay = (at: number) => new Date(at + 8 * 3600_000).toISOString().slice(0, 10);

export const referralTrackingId = (brand: string, customer?: string) => customer ? digest(JSON.stringify([customer, brand])) : brand;
export const validReferralBrand = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,180}$/.test(id);
export const validVisitId = (id: unknown): id is string => typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export const visitEventId = (trackingId: string, visit: string) =>
  "ref-" + digest(JSON.stringify([trackingId, visit.toLowerCase()]));

export function referralStats(brand: string, customer?: string, month?: string, now = Date.now()) {
  if (month && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new BusinessError("引流统计月份无效。");
  const trackingId = referralTrackingId(brand, customer);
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

function reference(value: unknown) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_-]{2,47}$/i.test(value.trim()) || /\d{11}/.test(value))
    throw new BusinessError("请输入脱敏业务编号，字母开头，3–48 位，仅含字母、数字、短横线或下划线，请勿填写联系电话。");
  return value.trim().toUpperCase();
}

/** An operator may confirm a visit by its receipt or by a previously linked consultation, never by proximity. */
export function registerOutcome(input: unknown, customer?: string, now = Date.now()) {
  if (!input || typeof input !== "object") throw new BusinessError("请提供登记信息。");
  const { brandId, kind, authorized, test, visitId, leadRef, occurredAt, paidFen, reference: raw } = input as Record<string, unknown>;
  if (!validReferralBrand(brandId) || (kind !== "lead" && kind !== "order"))
    throw new BusinessError("品牌或登记类型无效。");
  if (authorized !== true) throw new BusinessError("请先取得授权并核实业务记录。", 403);
  if (test === true) return { result: "test", linked: false };
  if (test !== undefined && test !== false) throw new BusinessError("测试标记无效。");
  if (paidFen !== undefined && (kind !== "order" || typeof paidFen !== "number" ||
      !Number.isSafeInteger(paidFen) || paidFen < 1 || paidFen > 99999999999))
    throw new BusinessError("实付金额仅适用于订单，请按人民币分登记正整数。");
  const tracking = referralTrackingId(brandId, customer);
  const ref = reference(raw);
  const lead = leadRef == null || leadRef === "" ? null : reference(leadRef);
  if (lead && (kind !== "order" || visitId)) throw new BusinessError("订单只能选择一个依据，访问编号或已登记的咨询编号。");
  const visit = visitId ?? "";
  if (typeof visit !== "string" || (visit && !validVisitId(visit) && !/^ref-(?:[a-f0-9]{64}|[a-f0-9-]{36})$/i.test(visit)))
    throw new BusinessError("请填写访问编号，缺少依据时留空。");
  const eventId = validVisitId(visit) ? visitEventId(tracking, visit) : visit;
  const at = occurredAt === undefined ? now : occurredAt;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0 || at > now)
    throw new BusinessError("请核对实际发生时间，不可登记未来事件。");
  return atomic(() => {
    const sql = db();
    const existing = sql.prepare("SELECT event_id, at, paid_fen FROM referral_outcomes WHERE brand_id=? AND kind=? AND reference=?")
      .get(tracking, kind, ref);
    const time = Number(existing?.at ?? at);
    const source = lead ? sql.prepare(`SELECT event_id, engine, path FROM referral_outcomes
      WHERE brand_id=? AND kind='lead' AND reference=? AND at<=? AND event_id IS NOT NULL`).get(tracking, lead, time)
      : eventId ? sql.prepare(`SELECT id AS event_id, source_engine AS engine, landing_path AS path FROM referral_events
        WHERE brand_id=? AND id=? AND verified_source=1 AND at<=?`).get(tracking, eventId, time) : undefined;
    if (existing?.event_id && (eventId || lead) && existing.event_id !== (source?.event_id ?? eventId))
      throw new BusinessError("该编号已关联其他访问，不可覆盖原始依据。", 409);
    if (existing && paidFen !== undefined && existing.paid_fen != null && existing.paid_fen !== paidFen)
      throw new BusinessError("该订单已登记其他实付金额，请核对原始凭据。", 409);
    const addAmount = existing && paidFen !== undefined && existing.paid_fen == null;
    if (existing && (existing.event_id || !source) && !addAmount)
      return { result: "duplicate", linked: Boolean(existing.event_id) };
    sql.prepare(`INSERT INTO referral_outcomes(brand_id,kind,reference,at,authorized_at,event_id,engine,path,lead_ref,paid_fen)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(brand_id,kind,reference) DO UPDATE SET
      authorized_at=excluded.authorized_at, paid_fen=COALESCE(referral_outcomes.paid_fen,excluded.paid_fen),
      event_id=COALESCE(referral_outcomes.event_id,excluded.event_id),engine=COALESCE(referral_outcomes.engine,excluded.engine),
      path=COALESCE(referral_outcomes.path,excluded.path),lead_ref=CASE WHEN referral_outcomes.event_id IS NULL
        THEN excluded.lead_ref ELSE referral_outcomes.lead_ref END`)
      .run(tracking, kind, ref, time, now, source?.event_id ?? null, source?.engine ?? null, source?.path ?? null, source ? lead : null, paidFen ?? null);
    return { result: addAmount ? "priced" : existing ? "linked" : "recorded", linked: Boolean(existing?.event_id || source) };
  });
}

const outcomeRange = "FROM referral_outcomes WHERE brand_id=? AND date(at/1000,'unixepoch','+8 hours') BETWEEN ? AND ?";
export function outcomeCounts(tracking: string, first: string, last: string) {
  const counts = db().prepare(`SELECT
    COUNT(*) FILTER (WHERE kind='lead') AS leads, COUNT(*) FILTER (WHERE kind='order') AS orders,
    COUNT(*) FILTER (WHERE kind='lead' AND event_id IS NOT NULL) AS linked_leads,
    COUNT(*) FILTER (WHERE kind='order' AND event_id IS NOT NULL) AS linked_orders,
    COUNT(*) FILTER (WHERE event_id IS NULL) AS unmatched ${outcomeRange}`).get(tracking, first, last)!;
  return {
    leads: Number(counts.leads), orders: Number(counts.orders), linkedLeads: Number(counts.linked_leads),
    linkedOrders: Number(counts.linked_orders), unmatched: Number(counts.unmatched),
  };
}

function revenue(tracking: string, first: string, last: string) {
  const sum = db().prepare(`SELECT COUNT(paid_fen) AS priced, SUM(paid_fen) AS paid ${outcomeRange}
    AND kind='order' AND event_id IS NOT NULL`).get(tracking, first, last)!;
  return { pricedOrders: Number(sum.priced), paidFen: sum.paid === null ? null : Number(sum.paid) };
}

// The executive view never needs event IDs, paths, customer references or individual amounts.
export function businessSummary(brandId: string, customer: string | undefined, days: number, now = Date.now()) {
  if (![0,7,30,90].includes(days)) throw new BusinessError("请选择有效的统计周期。");
  const tracking = referralTrackingId(brandId,customer);
  function period(first:string,last:string) {
    const visits = db().prepare("SELECT SUM(count) AS total FROM referral_totals WHERE brand_id=? AND day BETWEEN ? AND ?")
      .get(tracking, first,last);
    return {first,last,visits:Number(visits?.total ?? 0), ...outcomeCounts(tracking,first,last), ...revenue(tracking,first,last)};
  }
  return { current:period(days ? referralDay(now-(days-1)*DAY) : "0000-01-01",referralDay(now)),
    previous: days ? period(referralDay(now-(days*2-1)*DAY),referralDay(now-days*DAY)) : null };
}

export function outcomeStats(tracking: string, first: string, last: string) {
  const records = db().prepare(`SELECT kind,reference,at,event_id,engine,path,lead_ref,paid_fen ${outcomeRange}
    ORDER BY at DESC, reference, kind LIMIT 50`).all(tracking, first, last);
  return {
    ...outcomeCounts(tracking, first, last), ...revenue(tracking,first,last),
    recent: records.map(r => ({
      paidFen: r.paid_fen == null ? null : Number(r.paid_fen), kind: String(r.kind), reference: String(r.reference), at: Number(r.at),
      eventId: String(r.event_id ?? ""), engine: String(r.engine ?? ""), path: String(r.path ?? ""), lead: String(r.lead_ref ?? ""),
    })),
  };
}
