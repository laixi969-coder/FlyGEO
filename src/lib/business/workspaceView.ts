import { randomBytes } from "node:crypto";
import { staffEmail } from "./adminIdentity";
import { atomic, BusinessError, clientIpHash, cookieToken, customer, db, digest, recordAudit } from "./database";
import { ADMIN_WORKSPACE_ID } from "@/data/pricing";

// Only the office bridge may mint a handoff. A redeemed token has no office privileges.
export const viewCookie = "flygeo_view";
const newToken = () => randomBytes(32).toString("hex");
export function viewToken(req: Request) {
  return req.headers.get("cookie")?.match(/(?:^|;\s*)flygeo_view=([a-f0-9]{64})(?:;|$)/)?.[1];
}
function targetName(id: string) {
  if (id === ADMIN_WORKSPACE_ID) return "管理员工作台";
  const t = customer(id);
  return t?.status === "active" ? t.companyName.slice(0, 160) : null;
}
export function issueHandoff(req: Request, body: { mode?: unknown; customerId?: unknown }) {
  const office = req.headers.get("x-flygeo-office-origin");
  const staff = cookieToken(req, "staff");
  if (!staff || !office || !/^(?:https:\/\/[^/]+|http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?)$/.test(office)
      || new URL(office).origin !== office || process.env.FLYGEO_ACCESS_MODE === "workspace")
    throw new BusinessError("请从运营后台打开客户产品。", 403);
  const target = body.mode === "personal" && body.customerId === undefined ? ADMIN_WORKSPACE_ID
    : body.mode === "preview" && typeof body.customerId === "string" && body.customerId !== ADMIN_WORKSPACE_ID
      ? body.customerId : "";
  if (!target || !targetName(target)) throw new BusinessError("客户不存在或已停用。", 403);
  const ticket = newToken();
  const now = Date.now();
  db().prepare("DELETE FROM workspace_views WHERE expires<=? OR parent NOT IN (SELECT digest FROM sessions)").run(now);
  const sent = db().prepare(`INSERT INTO workspace_views(digest,parent,target,office,pending,expires)
    SELECT ?,digest,?,?,1,min(expires,?) FROM sessions WHERE digest=? AND subject='staff' AND expires>?`)
    .run(digest(ticket), target, office, now + 60000, digest(staff), now);
  if (!sent.changes) throw new BusinessError("请重新登录运营后台。", 401);
  recordAudit(
    staffEmail(),
    target === ADMIN_WORKSPACE_ID ? "打开管理员工作台" : "查看客户视角（签发票据）",
    target === ADMIN_WORKSPACE_ID ? "" : `只读预览 ${targetName(target)}`,
    target,
    clientIpHash(req),
  );
  return { ticket };
}

export function redeemHandoff(ticket: string, origin: string, ipHash = "") {
  return atomic(() => {
    const now = Date.now();
    const row = db().prepare(`SELECT v.parent,v.target,s.expires FROM workspace_views v
      JOIN sessions s ON v.parent=s.digest AND s.subject='staff'
      WHERE v.digest=? AND v.office=? AND v.pending=1 AND v.expires>? AND s.expires>?`)
      .get(digest(ticket), origin, now, now);
    if (!row || !targetName(String(row.target))) throw new BusinessError("入口已失效，请返回运营后台重新打开。", 403);
    const token = newToken();
    db().prepare("UPDATE workspace_views SET digest=?,pending=0,expires=? WHERE digest=?")
      .run(digest(token), row.expires, digest(ticket));
    const target = String(row.target);
    recordAudit(
      staffEmail(),
      target === ADMIN_WORKSPACE_ID ? "进入管理员工作台" : "进入客户只读视角",
      target === ADMIN_WORKSPACE_ID ? "" : String(targetName(target) || ""),
      target,
      ipHash,
    );
    return { token, maxAge: Math.ceil((Number(row.expires) - now) / 1000) };
  });
}

export function workspaceView(req: Request) {
  const token = viewToken(req);
  if (!token) return null;
  const now = Date.now();
  const row = db().prepare(`SELECT v.target,v.office FROM workspace_views v
    JOIN sessions s ON v.parent=s.digest AND s.subject='staff'
    WHERE v.digest=? AND v.pending=0 AND v.expires>? AND s.expires>?`).get(digest(token), now, now);
  if (!row) return null;
  const customerId = String(row.target);
  const name = targetName(customerId);
  if (!name) return null;
  const preview = customerId !== ADMIN_WORKSPACE_ID;
  return {
    role: "view" as const, customerId, preview, name, office: String(row.office),
    identity: preview ? "preview:" + customerId : ADMIN_WORKSPACE_ID,
  };
}
export type WorkspaceView = NonNullable<ReturnType<typeof workspaceView>>;

export function endView(req: Request) {
  const token = viewToken(req);
  if (token) db().prepare("DELETE FROM workspace_views WHERE digest=? AND pending=0").run(digest(token));
}
