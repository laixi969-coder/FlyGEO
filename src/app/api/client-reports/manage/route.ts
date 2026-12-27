import { atomic, db, digest } from "@/lib/business/database";
import { forDelivery, parseReportPlatforms, type DeliveryOptions, type ClientReportData } from "@/lib/geo/clientReport";
import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  managedId,
  publicData,
  readEdition,
  RevisionConflict,
  saveEdition,
} from "@/lib/geo/clientReportStore";
import { productAccess, recheckSession } from "@/lib/business/access";
import { BodyTooLarge, readBodyBytes } from "@/lib/server/boundedBody";

export const dynamic = "force-dynamic";
const cookie = "flygeo-report-owner";
const brandOk = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,180}$/.test(v);
const ownerOf = (req: NextRequest) => {
  const value = req.cookies.get(cookie)?.value;
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
};
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
function reportId(owner: string, brand: string, customerId?: string) {
  return managedId(owner, customerId ? customerId + "/" + brand : brand);
}
function handle(id: string, last: { revision: number; date: string }) {
  const base = process.env.FLYGEO_REPORT_PUBLIC_ORIGIN;
  const url = base ? new URL("/client-report/" + id, base) : null;
  return {
    id,
    revision: last.revision,
    date: last.date,
    ...(url && /^https?:$/.test(url.protocol) ? { url: url.href } : {}),
  };
}

type LinkRow = {
  id: string;
  manager: string;
  mode: "live" | "fixed";
  expires: number;
  options: string;
  revoked: number;
};
const getLink = (id: string) =>
  db().prepare("SELECT * FROM report_links WHERE id=?").get(id) as LinkRow | undefined;
const current = (manager: string) =>
  db()
    .prepare("SELECT * FROM report_links WHERE manager=? AND mode='live' AND revoked=0 AND expires>?")
    .get(manager, Date.now()) as LinkRow | undefined;
const hasLiveHistory = (manager: string) =>
  Boolean(db().prepare("SELECT 1 FROM report_links WHERE manager=? AND mode='live'").get(manager));
function describe(row: LinkRow, last: { revision: number; date: string }) {
  const counts = db()
    .prepare(
      "SELECT count(*) FILTER(WHERE event='open') opens,count(*) FILTER(WHERE event='evidence') evidence FROM report_views WHERE link=?",
    )
    .get(row.id);
  return {
    ...handle(row.id, last),
    mode: row.mode,
    expires: row.expires,
    options: JSON.parse(row.options),
    ...counts,
    receipt:
      row.mode === "fixed"
        ? db()
            .prepare("SELECT delivered, accepted, reference FROM report_receipts WHERE link=? AND revision=?")
            .get(row.id, last.revision)
        : undefined,
  };
}
async function legacy(manager: string) {
  if (getLink(manager)) return null;
  const edition = await readEdition(manager);
  return edition?.history.at(-1) || null;
}

export async function GET(req: NextRequest) {
  const session = productAccess(req);
  if (session instanceof Response) return session;
  const brand = req.nextUrl.searchParams.get("brand");
  if (!brandOk(brand)) return json({ error: "缺少品牌编号" }, 400);
  const owner = ownerOf(req);
  if (!owner) return json({ report: null, links: [] });
  const manager = reportId(owner, brand, session.customerId);
  const rows = db()
    .prepare("SELECT * FROM report_links WHERE manager=? AND revoked=0 AND expires>? ORDER BY created DESC")
    .all(manager, Date.now()) as LinkRow[];
  const links = [];
  for (const row of rows) {
    const last = (await readEdition(row.id))?.history.at(-1);
    if (last) links.push(describe(row, last));
  }
  const old = await legacy(manager);
  if (old) links.push({ ...handle(manager, old), mode: "live" as const });
  return json({ report: links.find((l) => l.mode === "live") || null, links });
}

export async function POST(req: NextRequest) {
  const session = productAccess(req);
  if (session instanceof Response) return session;
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return json({ error: "需要 JSON" }, 415);
  let brand: string,
    expected: number,
    data: ClientReportData | undefined,
    id: string | undefined,
    mode: "live" | "fixed" = "live",
    days = 30;
  let action: "sync" | "revoke" | "create" | "deliver" | "accept" = "sync";
  let reference = "";
  let options: DeliveryOptions = { issuer: "", originals: true, notes: true, conversations: true };
  try {
    const b = JSON.parse((await readBodyBytes(req, 32 * 1024 * 1024)).toString("utf8"));
    if (!brandOk(b?.brand)) throw Error("品牌编号无效");
    brand = b.brand;
    if (b.action !== undefined && !["sync", "revoke", "create", "deliver", "accept"].includes(b.action))
      throw Error("未知操作");
    action = b.action ?? "sync";
    expected = b.revision ?? 0;
    id = b.id;
    if (id !== undefined && typeof id !== "string") throw Error("链接编号无效");
    if (action === "create") {
      if (
        !["live", "fixed"].includes(b.mode) ||
        ![7, 30, 90].includes(b.days) ||
        expected !== 0 ||
        id !== undefined
      )
        throw Error("请确认版本类型与有效期");
      mode = b.mode;
      days = b.days;
      options = {
        platformIds: parseReportPlatforms(b.platformIds),
        consumer: b.consumer === true,
        issuer: typeof b.issuer === "string" ? b.issuer.trim().slice(0, 60) : "",
        originals: b.originals === true,
        notes: b.notes === true,
        retests: b.retests === true,
        ...(mode==="fixed" && b.inventory===true ? {inventory:true} : {}),
        conversations: b.originals === true && b.conversations === true,
      };
    }
    if (!Number.isSafeInteger(expected) || expected < 0) throw Error("版本号无效");
    if (action === "create" || action === "sync") data = publicData(b.data);
    if (action === "deliver" || action === "accept") {
      if (!id || !expected) throw Error("请选择固定版本");
      if (action === "accept") {
        reference = typeof b.reference === "string" ? b.reference.trim() : "";
        if (!/^[\p{L}\p{N}._/-]{1,64}$/u.test(reference)) throw Error("请填写验收凭据编号，限 64 字以内。");
      }
    }
  } catch (e) {
    if (e instanceof BodyTooLarge) return json({ error: "本次报表超过 32 MB" }, 413);
    return json(
      {
        error:
          e instanceof SyntaxError ? "报表 JSON 格式无效" : e instanceof Error ? e.message : "报表格式无效",
      },
      400,
    );
  }
  const expired = recheckSession(req, session);
  if (expired) return expired;
  const prior = ownerOf(req);
  if (!prior && (expected || action === "revoke"))
    return json({ error: "当前浏览器缺少此链接的管理权限" }, 403);
  const owner = prior || randomBytes(32).toString("hex"),
    manager = reportId(owner, brand, session.customerId);
  const ownerHash = digest(owner);
  let created = "";
  try {
    if (action === "revoke") {
      if (!id) return json({ error: "请选择要撤销的链接" }, 400);
      if (id === manager && (await legacy(manager))) {
        db()
          .prepare("INSERT OR IGNORE INTO report_links VALUES(?,?,?,'live',0,1,?,'{}')")
          .run(id, manager, ownerHash, Date.now());
      }
      if (getLink(id)?.manager !== manager) return json({ error: "无权管理此链接" }, 403);
      db().prepare("UPDATE report_links SET revoked=1 WHERE id=? AND manager=?").run(id, manager);
      return json({ ok: true });
    }
    if (id && (action === "deliver" || action === "accept")) {
      const link = getLink(id);
      if (link?.manager !== manager) return json({ error: "无权管理此链接" }, 403);
      if (link.mode !== "fixed" || (await readEdition(id))?.history.at(-1)?.revision !== expected)
        throw new RevisionConflict();
      const expiredSession = recheckSession(req, session);
      if (expiredSession) return expiredSession;
      return atomic(() => {
        const row = getLink(id);
        if (!row || row.revoked || row.expires <= Date.now()) throw new RevisionConflict();
        const sql = db();
        if (action === "deliver") {
          sql
            .prepare("INSERT OR IGNORE INTO report_receipts(link, revision, delivered) VALUES(?,?,?)")
            .run(id, expected, Date.now());
        } else {
          const receipt = sql
            .prepare("SELECT reference FROM report_receipts WHERE link=? AND revision=?")
            .get(id, expected);
          if (!receipt) return json({ error: "请先登记交付。" }, 409);
          if (receipt.reference && receipt.reference !== reference)
            return json({ error: "已有验收凭据，请刷新核对。" }, 409);
          sql
            .prepare("UPDATE report_receipts SET accepted=?, reference=? WHERE link=? AND accepted IS NULL")
            .run(Date.now(), reference, id);
        }
        return json({ ok: true });
      });
    }
    if (!data) throw Error();
    const old = mode === "live" ? await legacy(manager) : null;
    let row = mode === "live" ? current(manager) : undefined;
    if (action === "create" && (row || old))
      return json({ error: "已有实时链接，修改授权前请先撤销。" }, 409);
    if (!row && !old) {
      if (expected || id || (action === "sync" && hasLiveHistory(manager))) throw new RevisionConflict();
      const fresh = randomBytes(24).toString("hex"),
        now = Date.now();
      atomic(() => {
        db().prepare("UPDATE report_links SET revoked=1 WHERE manager=? AND expires<=?").run(manager, now);
        if (mode === "live" && current(manager)) throw new RevisionConflict();
        db()
          .prepare("INSERT INTO report_links VALUES(?,?,?,?,?,0,?,?)")
          .run(fresh, manager, ownerHash, mode, now + days * 86400000, now, JSON.stringify(options));
      });
      created = fresh;
      row = getLink(fresh)!;
    }
    const key = row?.id ?? manager;
    if (id !== undefined && id !== key) throw new RevisionConflict();
    if (row) {
      options = JSON.parse(row.options);
      data = {
        ...forDelivery(data, options),
        delivery: { ...options, mode: row.mode, expires: row.expires },
      };
    } else {
      data = forDelivery(data, options);
    }
    const last = await saveEdition(key, expected, data);
    if (row && getLink(key)?.revoked) throw new RevisionConflict();
    const response = json({ report: row ? describe(row, last) : handle(key, last) });
    const secure = req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:";
    response.cookies.set(cookie, owner, {
      httpOnly: true,
      sameSite: "strict",
      secure,
      path: "/api/client-reports/manage",
      maxAge: 365 * 86400,
    });
    return response;
  } catch (e) {
    if (created) db().prepare("UPDATE report_links SET revoked=1 WHERE id=?").run(created);
    return e instanceof RevisionConflict
      ? json({ error: "链接已更新、到期或撤销，请刷新后重试。" }, 409)
      : json({ error: "报表未写入，请检查服务端持久化目录。" }, 503);
  }
}
