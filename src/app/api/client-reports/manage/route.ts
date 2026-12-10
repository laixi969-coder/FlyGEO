import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { managedId, publicData, readEdition, RevisionConflict, saveEdition } from "@/lib/geo/clientReportStore";
import { productAccess, recheckSession } from "@/lib/business/access";
import { BodyTooLarge, readBodyBytes } from "@/lib/server/boundedBody";

export const dynamic = "force-dynamic";
const cookie = "flygeo-report-owner";
const brandOk = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,180}$/.test(v);
const ownerOf = (req: NextRequest) => {
  const value = req.cookies.get(cookie)?.value;
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
};
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
function reportId(owner: string, brand: string, customerId?: string) {
  return managedId(owner, customerId ? customerId + "/" + brand : brand);
}
function handle(id: string, last: { revision: number; date: string }) {
  const base = process.env.FLYGEO_REPORT_PUBLIC_ORIGIN;
  const url = base ? new URL("/client-report/" + id, base) : null;
  return { id, revision: last.revision, date: last.date, ...(url && /^https?:$/.test(url.protocol) ? { url: url.href } : {}) };
}

export async function GET(req: NextRequest) {
  const session = productAccess(req);
  if (session instanceof Response) return session;
  const brand = req.nextUrl.searchParams.get("brand");
  if (!brandOk(brand)) return json({ error: "缺少品牌编号" }, 400);
  const owner = ownerOf(req);
  if (!owner) return json({ report: null });
  const id = reportId(owner, brand, session.customerId);
  const edition = await readEdition(id);
  const last = edition?.history.at(-1);
  return json({ report: last ? handle(id, last) : null });
}

export async function POST(req: NextRequest) {
  const session = productAccess(req);
  if (session instanceof Response) return session;
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return json({ error: "需要 JSON" }, 415);
  const limit = 32 * 1024 * 1024;
  let brand: string, expected: number, data: ReturnType<typeof publicData>;
  try {
    const body = JSON.parse((await readBodyBytes(req, limit)).toString("utf8"));
    if (!brandOk(body.brand) || !Number.isSafeInteger(body.revision) || body.revision < 0) throw new Error("品牌或版本号无效");
    brand = body.brand; expected = body.revision; data = publicData(body.data);
  } catch (e) {
    if (e instanceof BodyTooLarge) return json({ error: "本次报表超过 32 MB" }, 413);
    return json({ error: e instanceof SyntaxError ? "报表 JSON 格式无效" : e instanceof Error ? e.message : "报表格式无效" }, 400);
  }
  const expired = recheckSession(req, session);
  if (expired) return expired;
  const priorOwner = ownerOf(req);
  if (!priorOwner && expected) return json({ error: "当前浏览器缺少此链接的管理权限" }, 403);
  const owner = priorOwner || randomBytes(32).toString("hex");
  const id = reportId(owner, brand, session.customerId);
  try {
    const last = await saveEdition(id, expected, data);
    const response = json({ report: handle(id, last) });
    const secure = req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:";
    response.cookies.set(cookie, owner, { httpOnly: true, sameSite: "strict", secure, path: "/api/client-reports/manage", maxAge: 365 * 86400 });
    return response;
  } catch (e) {
    return e instanceof RevisionConflict ? json({ error: "其他页面已更新报表，请刷新工作台后再同步" }, 409)
      : json({ error: "报表未写入，请检查服务端的持久化目录" }, 503);
  }
}
