import { agentKnowledge } from "@/lib/geo/editorialFacts";
import { beijingDay } from "@/lib/geo/clientReport";
import { productAccess, recheckSession } from "@/lib/business/access";
import { atomic, BusinessError, customer, db, digest, recordAudit } from "@/lib/business/database";
import { failure, json, payload } from "@/lib/business/http";
import { portfolio } from "@/lib/business/portfolio";
import { parseBrandSnapshot, validId, type BrandSnapshot } from "@/lib/geo/brandSnapshot";
import { enforceRateLimit } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";
const deny = () => {
  throw new BusinessError("无权访问此品牌或协作已结束。", 403);
};
const conflict = () => {
  throw new BusinessError("云端版本已变化，已保留本机内容。请刷新清单并核对版本。", 409);
};
const idOf = (value: unknown) => {
  if (!validId(value)) throw new BusinessError("记录编号无效。");
  return value;
};
function reviewers(owner: string, brand: string) {
  return db()
    .prepare("SELECT reviewer FROM brand_reviewers WHERE owner=? AND brand=?")
    .all(owner, brand)
    .map((r) => r.reviewer);
}
function list(actor: string) {
  const sql = db();
  const own = sql
    .prepare("SELECT brand,name,revision,updated FROM brand_snapshots WHERE owner=? ORDER BY updated DESC")
    .all(actor)
    .map((r) => ({ ...r, reviewers: reviewers(actor, String(r.brand)) }));
  const assigned = sql
    .prepare(
      `SELECT s.owner,s.brand,s.name,s.revision,s.updated FROM brand_reviewers g
    JOIN brand_snapshots s USING(owner,brand) WHERE g.reviewer=? ORDER BY s.updated DESC`,
    )
    .all(actor)
    .filter((r) => customer(String(r.owner))?.status === "active");
  return { own, assigned, metrics: portfolio(actor) };
}

function get(actor: string, req: Request) {
  const q = new URL(req.url).searchParams;
  if (!q.has("brand")) return list(actor);
  const brand = idOf(q.get("brand")),
    owner = idOf(q.get("owner") || actor);
  if (owner !== actor && (customer(owner)?.status !== "active" || !reviewers(owner, brand).includes(actor)))
    return deny();
  const row = db()
    .prepare("SELECT revision,data FROM brand_snapshots WHERE owner=? AND brand=?")
    .get(owner, brand);
  if (!row) throw new BusinessError("云端暂无此品牌", 404);
  const data: BrandSnapshot = JSON.parse(String(row.data));
  if (q.get("view") === "knowledge") {
    if (owner !== actor) return deny();
    return { brand, revision: row.revision, ...agentKnowledge(data.brand.archive?.editorial, beijingDay(Date.now())) };
  }
  if (q.get("view") === "restore") {
    if (owner !== actor) return deny();
    return { revision: row.revision, data };
  }
  // Only the published review surface is visible to collaborators. No original probes, orders or brand archive.
  const comments = db()
    .prepare(
      `SELECT reviewer,article,revision,decision,note,updated FROM brand_comments
    WHERE owner=? AND brand=? AND (?=owner OR reviewer=?) ORDER BY updated DESC`,
    )
    .all(owner, brand, actor, actor);
  return {
    revision: row.revision,
    comments,
    articles: data.articles.map(({ id, title, content, targetPrompt, platform, revision }) => ({
      id,
      title,
      content,
      targetPrompt,
      platform,
      revision: revision ?? 1,
    })),
  };
}

function write(actor: string, input: Record<string, unknown>) {
  const { action, revision } = input;
  const brand = idOf(input.brand);
  const owner = action === "review" ? idOf(input.owner) : actor;
  if (!Number.isSafeInteger(revision) || Number(revision) < 0) throw new BusinessError("版本无效。");
  const snapshot = action === "save" ? parseBrandSnapshot(input.data, brand) : undefined;
  const data = snapshot && JSON.stringify(snapshot);
  return atomic(() => {
    const sql = db(),
      now = Date.now();
    if (owner !== actor && (customer(owner)?.status !== "active" || !reviewers(owner, brand).includes(actor)))
      return deny();
    const current = sql
      .prepare("SELECT revision,data FROM brand_snapshots WHERE owner=? AND brand=?")
      .get(owner, brand);
    if (snapshot && data && current?.data === data) return { revision: current.revision };
    if ((current?.revision ?? 0) !== revision) return conflict();
    // A recreated brand must reject edits based on its deleted snapshot, even if both were version 1.
    const key = digest(JSON.stringify([owner, brand]));
    if (snapshot && data) {
      const deleted = !current
        ? sql.prepare("SELECT revision FROM deleted_brand_versions WHERE key=?").get(key)
        : undefined;
      const next = Number(deleted?.revision ?? revision) + 1;
      sql
        .prepare(
          `INSERT INTO brand_snapshots(owner,brand,revision,name,data,updated) VALUES(?,?,?,?,?,?)
        ON CONFLICT(owner,brand) DO UPDATE SET revision=excluded.revision,name=excluded.name,data=excluded.data,updated=excluded.updated`,
        )
        .run(owner, brand, next, snapshot.brand.name, data, now);
      recordAudit(actor, "brand.sync", "v" + next, brand);
      return { revision: next };
    }
    if (!current) return deny();
    if (action === "delete") {
      sql.prepare("INSERT OR REPLACE INTO deleted_brand_versions VALUES(?,?)").run(key, Number(revision));
      sql.prepare("DELETE FROM brand_snapshots WHERE owner=? AND brand=?").run(owner, brand);
      sql.prepare("UPDATE guest_plans SET state='cancelled',cancelled=? WHERE owner=? AND brand=? AND state!='cancelled' AND through>=?")
        .run(now,"customer:"+owner,brand,beijingDay(now));
    } else if (action === "grant" || action === "revoke") {
      const reviewer = idOf(input.reviewer);
      if (action === "grant") {
        if (reviewer === actor || customer(reviewer)?.status !== "active")
          throw new BusinessError("请核对协作方提供的有效账户编号。");
        sql.prepare("INSERT OR IGNORE INTO brand_reviewers VALUES(?,?,?,?)").run(owner, brand, reviewer, now);
      } else
        sql
          .prepare("DELETE FROM brand_reviewers WHERE owner=? AND brand=? AND reviewer=?")
          .run(owner, brand, reviewer);
    } else if (action === "review") {
      const article = idOf(input.article);
      const { note, decision } = input;
      if (
        typeof note !== "string" ||
        note.length > 1500 ||
        (decision !== "建议修改" && decision !== "认可此稿") ||
        (decision === "建议修改" && !note.trim())
      )
        throw new BusinessError("请填写有效的审阅意见。");
      if (!(JSON.parse(String(current.data)) as BrandSnapshot).articles.some((a) => a.id === article))
        return deny();
      sql
        .prepare(
          `INSERT INTO brand_comments VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(owner,brand,revision,article,reviewer) DO UPDATE SET decision=excluded.decision,note=excluded.note,updated=excluded.updated`,
        )
        .run(owner, brand, Number(revision), article, actor, decision, note.trim(), now);
    } else throw new BusinessError("未知协作操作。");
    recordAudit(actor, "brand." + action, "v" + revision, brand);
    return { ok: true };
  });
}

async function handle(req: Request) {
  try {
    const session = productAccess(req);
    if (session instanceof Response) return session;
    if (session.role !== "customer") return deny();
    const { customerId } = session;
    enforceRateLimit({ scope: "brand-sync", key: customerId, limit: 60, windowMs: 60000 });
    if (req.method === "GET") return json(get(customerId, req));
    const input = await payload(req, 32 * 1024 * 1024);
    const expired = recheckSession(req, session);
    if (expired) return expired;
    return json(write(customerId, input));
  } catch (e) {
    return failure(e);
  }
}
export { handle as GET, handle as POST };
