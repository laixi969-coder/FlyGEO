import { randomBytes } from "node:crypto";
import { atomic, BusinessError, db, digest } from "@/lib/business/database";
import { failure, json, originCheck, payload } from "@/lib/business/http";
import {
  checkEngines,
  createVisit,
  dailyLimit,
  field,
  runSlot,
  startCheck,
  visitFor,
} from "@/lib/business/quickChecks";
import { book } from "@/lib/business/leads";
import { withUsageReceipt } from "@/lib/server/usageReceipt";
import { BodyTooLarge } from "@/lib/server/boundedBody";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    originCheck(req);
    const body = await payload(req, 4096);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new BusinessError("请求格式无效。");
    const cookie = req.headers.get("cookie")?.match(/(?:^|;\s*)flygeo_check=([a-f0-9]{64})(?:;|$)/)?.[1];
    const credential = cookie ?? randomBytes(32).toString("hex");
    const visitor = digest(credential);
    if (body.action === "visit") {
      const token = createVisit(visitor, body.source);
      const engines = dailyLimit() ? checkEngines().map((e) => e.shortName) : [];
      const response = json({ token, engines });
      if (!cookie)
        response.headers.set(
          "Set-Cookie",
          "flygeo_check=" +
            credential +
            "; HttpOnly; Path=/api/check; SameSite=Strict; Max-Age=172800" +
            (req.url.startsWith("https:") || req.headers.get("x-forwarded-proto") === "https"
              ? "; Secure"
              : ""),
        );
      return response;
    }
    const id = digest(field(body.token, 64, "检测编号", 64));
    if (body.action === "answer") {
      const target = field(body.target, 36, "模型");
      const result = await withUsageReceipt(req, async () =>
        json({ slot: await runSlot(id, visitor, target, body.retry === true) }),
      );
      // Usage receipts stay on the server.
      return json({ slot: (await result.json()).slot });
    }
    return atomic(() => {
      const visit = visitFor(id, visitor);
      if (body.action === "start") return json(startCheck(visit, body));
      if (body.action === "book") return json(book(visit, body));
      if (body.action === "view") {
        if (visit.report?.slots.some((s) => s.answer))
          db().prepare("UPDATE quick_visits SET viewed=1 WHERE id=?").run(id);
        return json({ ok: true });
      }
      if (body.action === "read") return json({ report: visit.report, booked: visit.booked });
      throw new BusinessError("未知操作。", 404);
    });
  } catch (error) {
    if (error instanceof BusinessError || error instanceof BodyTooLarge || error instanceof SyntaxError)
      return failure(error);
    return json({ error: "快检服务暂时不可用，请稍后重试。" }, 503);
  }
}
