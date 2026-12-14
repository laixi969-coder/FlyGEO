import { viewToken } from "@/lib/business/workspaceView";
import { productAccess } from "@/lib/business/access";
import { digest } from "@/lib/business/database";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { lock } from "proper-lockfile";
import { classifyReferral } from "@/lib/geo/referrals";
import { workspaceGet } from "@/lib/server/workspaceRoute";
import { BodyTooLarge, readBodyBytes } from "@/lib/server/boundedBody";
import path from "node:path";
import { NextResponse } from "next/server";
import type { AiReferralEvent } from "@/types/geo";

const STORE_FILE = process.env.FLYGEO_REFERRAL_FILE || path.join(process.cwd(), ".flygeo-referrals.json");
const MAX_EVENTS = 5000;

const validBrand = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,180}$/.test(id);

async function readEvents(): Promise<AiReferralEvent[]> {
  try {
    const events = JSON.parse(await readFile(STORE_FILE, "utf8"));
    if (!Array.isArray(events)) throw new Error("引流数据格式无效");
    return events;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function recordEvent(event: AiReferralEvent) {
  const release = await lock(STORE_FILE, { realpath: false, retries: { retries: 5, minTimeout: 15, randomize: true } });
  const temp = STORE_FILE + "." + randomUUID() + ".tmp";
  try {
    const events = await readEvents();
    await writeFile(temp, JSON.stringify([event, ...events.slice(0, MAX_EVENTS - 1)]), { flag: "wx", mode: 0o600 });
    await rename(temp, STORE_FILE);
  } finally {
    try { await unlink(temp).catch(() => undefined); } finally { await release(); }
  }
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
  const trackingId = customerId ? digest(JSON.stringify([customerId, brandId])) : brandId;
  const filtered = (await readEvents()).filter(event => event.brandId === trackingId).map(e=>({...e,brandId}));

  const byEngineMap = new Map<string, number>();
  const byLandingMap = new Map<string, number>();
  for (const ev of filtered) {
    byEngineMap.set(ev.sourceEngine, (byEngineMap.get(ev.sourceEngine) || 0) + 1);
    byLandingMap.set(ev.landingPath, (byLandingMap.get(ev.landingPath) || 0) + 1);
  }

  return NextResponse.json(
    {
      ok: true,
      trackingId, total: filtered.length,
      events: filtered.slice(0, 120),
      byEngine: [...byEngineMap.entries()]
        .map(([engine, count]) => ({ engine, count }))
        .sort((a, b) => b.count - a.count),
      byLanding: [...byLandingMap.entries()]
        .map(([path, count]) => ({ path, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export const GET = workspaceGet(getStats);

export async function POST(req: Request) {
  if (viewToken(req) || req.headers.has("x-flygeo-expected-customer")) {
    const session = productAccess(req);
    if (session instanceof Response) return session;
  }
  try {
    const raw = (await readBodyBytes(req, 16 * 1024)).toString("utf8");
    const body = (raw ? JSON.parse(raw) : {}) as {
      brandId?: string;
      referrer?: string;
      source?: string;
      landingPath?: string;
      url?: string;
      visitorHash?: string;
    };

    const brandId = body?.brandId;
    if (!validBrand(brandId) || [body.referrer, body.source, body.landingPath, body.url, body.visitorHash]
        .some(value => value != null && typeof value !== "string")) {
      return NextResponse.json({ ok: false, error: "上报字段或品牌编号无效" }, { status: 400, headers: CORS_HEADERS });
    }
    let landingPath = (body.landingPath || "").trim();
    if (!landingPath && body.url) {
      try {
        landingPath = new URL(body.url).pathname || "/";
      } catch {
        landingPath = "/";
      }
    }
    landingPath = (landingPath.split(/[?#]/, 1)[0] || "/").slice(0, 200);

    const { sourceEngine, referrerDomain } = classifyReferral(
      body.referrer || "",
      body.source
    );

    const event: AiReferralEvent = {
      id: "ref-" + randomUUID(),
      brandId,
      sourceEngine,
      referrerDomain,
      landingPath,
      visitorHash: body.visitorHash?.slice(0, 48),
      createdAt: new Date().toISOString(),
    };

    try { await recordEvent(event); }
    catch { return NextResponse.json({ ok: false, error: "引流记录未保存，请稍后重试" }, { status: 503, headers: CORS_HEADERS }); }

    return NextResponse.json({ ok: true, event }, { headers: CORS_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof BodyTooLarge ? err.message : "无效的上报请求" },
      { status: err instanceof BodyTooLarge ? 413 : 400, headers: CORS_HEADERS }
    );
  }
}
