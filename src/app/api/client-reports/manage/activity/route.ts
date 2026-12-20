import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db, digest } from "@/lib/business/database";
import { originCheck, payload, failure } from "@/lib/business/http";
import { validReportId } from "@/lib/geo/clientReportStore";

export async function POST(req: NextRequest) {
  try {
    originCheck(req);
    const { id, event } = await payload(req, 256);
    if (typeof id !== "string" || !validReportId(id) || !["open", "evidence"].includes(event))
      return new Response(null, { status: 400 });
    const link = db()
      .prepare("SELECT ownerHash FROM report_links WHERE id=? AND expires>? AND revoked=0")
      .get(id, Date.now());
    const owner = req.cookies.get("flygeo-report-owner")?.value;
    if (!link || (owner && digest(owner) === link.ownerHash)) return new Response(null, { status: 204 });
    const old = req.cookies.get("flygeo-report-reader")?.value;
    const validOld = old && /^[0-9a-f]{48}$/.test(old) ? old : null;
    const reader = validOld ?? randomBytes(24).toString("hex");
    db()
      .prepare("INSERT OR IGNORE INTO report_views VALUES(?,?,?)")
      .run(id, digest(id + reader), event);
    const res = new NextResponse(null, { status: 204 });
    if (!validOld)
      res.cookies.set("flygeo-report-reader", reader, {
        path: "/api/client-reports/manage/activity",
        sameSite: "strict",
        httpOnly: true,
        secure: req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
        maxAge: 90 * 86400,
      });
    return res;
  } catch (e) {
    return failure(e);
  }
}
