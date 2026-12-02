import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { managedId, publicData, readEdition, RevisionConflict, saveEdition } from "@/lib/geo/clientReportStore";

export const dynamic = "force-dynamic";
const cookie = "flygeo-report-owner";
const brandOk = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,180}$/.test(v);
const ownerOf = (req: NextRequest) => {
  const value = req.cookies.get(cookie)?.value;
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
};
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
function handle(id: string, last: { revision: number; date: string }) {
  const base = process.env.FLYGEO_REPORT_PUBLIC_ORIGIN;
  const url = base ? new URL("/client-report/" + id, base) : null;
  return { id, revision: last.revision, date: last.date, ...(url && /^https?:$/.test(url.protocol) ? { url: url.href } : {}) };
}

export async function GET(req: NextRequest) {
  const brand = req.nextUrl.searchParams.get("brand");
  if (!brandOk(brand)) return json({ error: "缺少品牌编号" }, 400);
  const owner = ownerOf(req);
  if (!owner) return json({ report: null });
  const id = managedId(owner, brand);
  const edition = await readEdition(id);
  const last = edition?.history.at(-1);
  return json({ report: last ? handle(id, last) : null });
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (origin && ![req.nextUrl.origin, "https://" + req.headers.get("host"), "http://" + req.headers.get("host")].includes(origin)) return json({ error: "请从 FlyGEO 工作台更新" }, 403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "需要 JSON" }, 415);
  const limit = 32 * 1024 * 1024;
  if (Number(req.headers.get("content-length") || 0) > limit) return json({ error: "本次报表超过 32 MB" }, 413);
  let brand: string, expected: number, data: ReturnType<typeof publicData>;
  try {
    const text = await req.text();
    if (Buffer.byteLength(text) > limit) return json({ error: "本次报表超过 32 MB" }, 413);
    const body = JSON.parse(text);
    if (!brandOk(body.brand) || !Number.isSafeInteger(body.revision) || body.revision < 0) throw new Error("品牌或版本号无效");
    brand = body.brand; expected = body.revision; data = publicData(body.data);
  } catch (e) { return json({ error: e instanceof Error ? e.message : "报表格式无效" }, 400); }
  const priorOwner = ownerOf(req);
  if (!priorOwner && expected) return json({ error: "当前浏览器缺少此链接的管理权限" }, 403);
  const owner = priorOwner || randomBytes(32).toString("hex");
  const id = managedId(owner, brand);
  try {
    const last = await saveEdition(id, expected, data);
    const response = json({ report: handle(id, last) });
    response.cookies.set(cookie, owner, { httpOnly: true, sameSite: "strict", secure: origin ? origin.startsWith("https://") : req.nextUrl.protocol === "https:", path: "/api/client-reports/manage", maxAge: 365 * 86400 });
    return response;
  } catch (e) {
    return e instanceof RevisionConflict ? json({ error: "其他页面已更新报表，请刷新工作台后再同步" }, 409)
      : json({ error: "报表未写入，请检查服务端的持久化目录" }, 503);
  }
}
