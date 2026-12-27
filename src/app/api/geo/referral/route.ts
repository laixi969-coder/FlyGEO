import { viewToken } from "@/lib/business/workspaceView";
import { productAccess } from "@/lib/business/access";
import { businessSummary, outcomeStats, referralDay, referralStats, validReferralBrand as validBrand, validVisitId, visitEventId } from "@/lib/business/referrals";
import { atomic, db } from "@/lib/business/database";
import { randomUUID } from "node:crypto";
import { classifyReferral } from "@/lib/geo/referrals";
import { workspaceGet } from "@/lib/server/workspaceRoute";
import { BodyTooLarge, readBodyBytes } from "@/lib/server/boundedBody";
import { enforceRateLimit, rateLimitByIp } from "@/lib/server/rateLimit";
import { logEvent } from "@/lib/server/logger";
import { BusinessError } from "@/lib/business/database";
import { NextResponse } from "next/server";
import type { AiReferralEvent } from "@/types/geo";

const MAX_EVENTS_PER_BRAND = 2000;

function readBrandEvents(brandId: string, first: string, last: string): AiReferralEvent[] {
  return db()
    .prepare(
      `SELECT id, brand_id AS brandId, source_engine AS sourceEngine, referrer_domain AS referrerDomain,
        landing_path AS landingPath, visitor_hash AS visitorHash, created_at AS createdAt
      FROM referral_events WHERE brand_id=? AND verified_source=1
      AND date(at/1000,'unixepoch','+8 hours') BETWEEN ? AND ? ORDER BY at DESC LIMIT 120`,
    )
    .all(brandId, first, last)
    .map((r) => ({
      id: String(r.id),
      brandId: String(r.brandId),
      sourceEngine: String(r.sourceEngine),
      referrerDomain: String(r.referrerDomain),
      landingPath: String(r.landingPath),
      ...(r.visitorHash ? { visitorHash: String(r.visitorHash) } : {}),
      createdAt: String(r.createdAt),
    }));
}

function recordEvent(event: AiReferralEvent, at: number, keyed: boolean) {
  return atomic(() => {
    const sql = db();
    // A retry must remain idempotent even after its detailed visit has been pruned.
    if (keyed && !sql.prepare("INSERT OR IGNORE INTO referral_visit_keys(id) VALUES(?)").run(event.id).changes) return false;
    sql
      .prepare(
        `INSERT INTO referral_events(id, brand_id, source_engine, referrer_domain, landing_path, visitor_hash, created_at, at, verified_source)
        VALUES(?,?,?,?,?,?,?,?,1)`,
      )
      .run(
        event.id,
        event.brandId,
        event.sourceEngine,
        event.referrerDomain,
        event.landingPath,
        event.visitorHash ?? null,
        event.createdAt,
        at,
      );
    sql.prepare(`INSERT INTO referral_totals(brand_id, day, engine, path, count) VALUES(?,?,?,?,1)
      ON CONFLICT(brand_id, day, engine, path) DO UPDATE SET count=count+1`)
      .run(event.brandId, referralDay(at), event.sourceEngine, event.landingPath);
    // Prune ONLY this brand's oldest rows so one tenant/attacker can never evict another tenant's events.
    sql
      .prepare(
        `DELETE FROM referral_events WHERE brand_id=? AND id NOT IN (
          SELECT id FROM referral_events WHERE brand_id=? ORDER BY at DESC LIMIT ?
        )`,
      )
      .run(event.brandId, event.brandId, MAX_EVENTS_PER_BRAND);
    return true;
  });
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

async function getStats(req: Request, customerId?: string) {
  const { searchParams } = new URL(req.url);
  const brandId = (searchParams.get("brandId") || "").trim();
  if (!validBrand(brandId)) return NextResponse.json({ error: "请提供有效的品牌编号" }, { status: 400 });
  const month = searchParams.get("month") || "";
  try {
    const period = searchParams.get("summaryDays");
    if (period !== null) {
      if (month || !/^(0|7|30|90)$/.test(period)) throw new BusinessError("统计周期无效。");
      return NextResponse.json(businessSummary(brandId,customerId,Number(period)), {headers:{"Cache-Control":"private, no-store"}});
    }
    const stats = referralStats(brandId, customerId, month);
    const events = readBrandEvents(stats.trackingId, stats.first, stats.last).map(e => ({ ...e, brandId }));
    return NextResponse.json({ ok: true, ...stats, events, outcomes: outcomeStats(stats.trackingId, stats.first, stats.last) });
  } catch (error) {
    if (error instanceof BusinessError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export const GET = workspaceGet(getStats);

export async function POST(req: Request) {
  if (viewToken(req) || req.headers.has("x-flygeo-expected-customer")) {
    const session = productAccess(req);
    if (session instanceof Response) return session;
  }
  try {
    rateLimitByIp(req, "referral-post-ip", 60, 60_000, "上报请求过于频繁，请稍后再试");
    const raw = (await readBodyBytes(req, 16 * 1024)).toString("utf8");
    const body = (raw ? JSON.parse(raw) : {}) as {
      brandId?: string;
      referrer?: string;
      source?: string;
      landingPath?: string;
      url?: string;
      visitorHash?: string;
      test?: boolean;
      visitId?: string;
    };

    const brandId = body?.brandId;
    if (
      !validBrand(brandId) || (body.visitId !== undefined && !validVisitId(body.visitId)) || (body.test !== undefined && typeof body.test !== "boolean") ||
      [body.referrer, body.source, body.landingPath, body.url, body.visitorHash].some(
        (value) => value != null && typeof value !== "string",
      )
    ) {
      return NextResponse.json({ ok: false, error: "上报字段或品牌编号无效" }, { status: 400, headers: CORS_HEADERS });
    }
    enforceRateLimit({
      scope: "referral-post-brand",
      key: brandId,
      limit: 300,
      windowMs: 60_000,
      message: "该品牌上报频率超限",
    });

    let landingPath = (body.landingPath || "").trim();
    if (!landingPath && body.url) {
      try {
        landingPath = new URL(body.url).pathname || "/";
      } catch {
        landingPath = "/";
      }
    }
    landingPath = (landingPath.split(/[?#]/, 1)[0] || "/").slice(0, 200);

    const { sourceEngine, referrerDomain } = classifyReferral(body.referrer || "", body.source);
    if (sourceEngine === "其他 AI") return NextResponse.json({ ok: false, error: "未识别到 AI 来源，未计入统计。" }, {status: 400, headers: CORS_HEADERS});
    if (body.test) return NextResponse.json({ ok: true, test: true, sourceEngine, landingPath }, { headers: CORS_HEADERS });
    const now = Date.now();
    const event: AiReferralEvent = {
      id: body.visitId ? visitEventId(brandId, body.visitId) : "ref-" + randomUUID(),
      brandId,
      sourceEngine,
      referrerDomain,
      landingPath,
      visitorHash: body.visitorHash?.slice(0, 48),
      createdAt: new Date(now).toISOString(),
    };

    try {
      if (!recordEvent(event, now, Boolean(body.visitId)))
        return NextResponse.json({ ok: true, duplicate: true }, { headers: CORS_HEADERS });
    } catch (err) {
      logEvent("error", "referral.persist_failed", { error: err });
      return NextResponse.json({ ok: false, error: "引流记录未保存，请稍后重试" }, { status: 503, headers: CORS_HEADERS });
    }

    return NextResponse.json({ ok: true, event }, { headers: CORS_HEADERS });
  } catch (err) {
    if (err instanceof BusinessError && err.status === 429) {
      return NextResponse.json(
        { ok: false, error: err.message },
        {
          status: 429,
          headers: {
            ...CORS_HEADERS,
            ...(typeof err.extra?.retryAfter === "number" ? { "Retry-After": String(err.extra.retryAfter) } : {}),
          },
        },
      );
    }
    return NextResponse.json(
      { ok: false, error: err instanceof BodyTooLarge ? err.message : "无效的上报请求" },
      { status: err instanceof BodyTooLarge ? 413 : 400, headers: CORS_HEADERS },
    );
  }
}
