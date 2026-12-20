import { customerMode, productAccess } from "@/lib/business/access";
import { DEFAULT_CREDIT_COSTS } from "@/data/pricing";
import { readSetting } from "@/lib/business/database";
import { customerPlans, signupPlan } from "@/lib/business/entitlements";
import { randomBytes } from "node:crypto";
import { atomic, BusinessError, db, digest } from "@/lib/business/database";
import { failure, json, originCheck, payload } from "@/lib/business/http";
import {
  checkEngines,
  createVisit,
  budgetUsed,
  dailyLimit,
  field,
  runSlot,
  startCheck,
  visitFor,
} from "@/lib/business/quickChecks";
import { book } from "@/lib/business/leads";
import { withUsageReceipt } from "@/lib/server/usageReceipt";
import { BodyTooLarge } from "@/lib/server/boundedBody";
import { rateLimitByIp } from "@/lib/server/rateLimit";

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
      rateLimitByIp(req, "quick-check-visit", 30, 60_000, "访问过于频繁，请一分钟后重试。");
      const engines = dailyLimit() > budgetUsed() ? checkEngines().map((e) => e.shortName) : [];
      const token = createVisit(visitor, body.source, {
        entry: body.entry,
        device: body.device,
        available: engines.length > 0,
      });
      const cost = readSetting<typeof DEFAULT_CREDIT_COSTS>("creditCosts") ?? DEFAULT_CREDIT_COSTS;
      const plans = customerPlans()
        .filter((p) => p.market === "domestic" && p.enabled)
        .map(({ name, engineLimit, monthlyPrice }) => ({ name, engineLimit, monthlyPrice }));
      const response = json({
        token,
        engines,
        signup: customerMode() && !!signupPlan(),
        cost: cost.probePerCall,
        plans,
        workspace: !customerMode() || !(productAccess(req) instanceof Response),
      });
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
      rateLimitByIp(req, "quick-check-answer-ip", 12, 86_400_000, "当前网络今天已达到免费实测上限，请明天再试或预约人工解读。");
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
      if (["evidence", "share", "monitor", "imported", "sample"].includes(body.action)) {
        if (body.action === "evidence" && !visit.report?.slots.some((s) => s.answer))
          throw new BusinessError("请先取得原文。");
        db().prepare("INSERT OR IGNORE INTO quick_events VALUES(?,?,?)").run(id, body.action, Date.now());
        return json({ ok: true });
      }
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
