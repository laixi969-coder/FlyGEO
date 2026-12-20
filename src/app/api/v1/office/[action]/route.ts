import { issueHandoff } from "@/lib/business/workspaceView";
import { isDeepStrictEqual } from "node:util";
import { recheckSession } from "@/lib/business/access";
import {
  atomic,
  bills,
  BusinessError,
  changePassword,
  customer,
  customers,
  login,
  logout,
  secretEqual,
  settings,
  storeCustomer,
  subject,
  usageSince,
  validPassword,
  writeBills,
  writeSetting,
} from "@/lib/business/database";
import { failure, json, payload, sessionResponse } from "@/lib/business/http";
import { getLeads, updateLead } from "@/lib/business/leads";
import { runMigration } from "@/lib/business/migration";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ action: string }> };
async function handle(req: Request, ctx: Context) {
  try {
    const bridge = process.env.FLYGEO_ADMIN_BRIDGE_KEY;
    if (!bridge || !secretEqual(req.headers.get("x-flygeo-bridge") || "", bridge))
      throw new BusinessError("无权访问。", 403);
    const { action } = await ctx.params;
    if (req.method === "POST" && action === "login") {
      const body = await payload(req, 4096);
      return sessionResponse(req, "staff", login("staff", body.email, body.password));
    }
    if (!subject(req, "staff")) throw new BusinessError("请登录运营后台。", 401);
    if (req.method === "GET") {
      if (action === "leads") {
        const page = Number(new URL(req.url).searchParams.get("page") || 0);
        if (!Number.isSafeInteger(page) || page < 0 || page > 1000000) throw new BusinessError("页码无效。");
        return json(getLeads(page, new URL(req.url).searchParams.get("status") || ""));
      }
      if (action === "state") return json({ customers: customers(), settings: settings() });
      if (action === "billing") return json(bills());
      if (action === "usage") {
        const since = Number(new URL(req.url).searchParams.get("since") || 0);
        if (!Number.isSafeInteger(since) || since < 0) throw new BusinessError("起始时间无效。");
        return json(usageSince(since));
      }
    } else {
      const body = await payload(req, action === "migration" ? 128 * 1024 * 1024 : undefined);
      const expired = recheckSession(req, { role: "staff" });
      if (expired) return expired;
      if (action === "workspace") return json(issueHandoff(req, body));
      if (action === "leads") return json(updateLead(body));
      if (action === "logout") {
        logout(req, "staff");
        return sessionResponse(req, "staff", "");
      }
      if (action === "billing") return json(atomic(() => writeBills(body.rows, body.original)));
      if (action === "migration") return json(runMigration(body.source, body.commit === true));
      if (action === "password") {
        if (typeof body.id !== "string" || !body.id) throw new BusinessError("账号编号无效。");
        if (body.id === "staff") {
          if (typeof body.current !== "string" || !validPassword("staff", body.current))
            throw new BusinessError("当前密码无效。", 403);
        } else if (!customer(body.id)) throw new BusinessError("客户不存在。", 404);
        atomic(() => changePassword(body.id, body.password));
        return json({ ok: true });
      }
      if (action === "changes")
        return json(
          atomic(() => {
            for (const { before, after } of body.customers || []) {
              if (!after?.id || !isDeepStrictEqual(customer(after.id) ?? null, before))
                throw new BusinessError("客户已变更，请刷新后重试。", 409);
              storeCustomer(after);
            }
            const stored = settings();
            for (const [key, change] of Object.entries(body.settings || {}) as [
              string,
              { before: unknown; after: unknown },
            ][]) {
              if (
                ![
                  "apiUsageRates",
                  "brandOwners",
                  "monthlyApiBudget",
                  "pricingPlans",
                  "creditPacks",
                  "creditCosts",
                  "mediaChannels",
                  "adminAuditLogs",
                  "inboxMessages",
                  "distributionGateways",
                ].includes(key)
              )
                throw new BusinessError("未知配置项。");
              if (key in stored && !isDeepStrictEqual(stored[key], change.before))
                throw new BusinessError("配置已更新，请刷新后重试。", 409);
              writeSetting(key, change.after);
            }
            return { ok: true };
          }),
        );
    }
    return json({ error: "接口不存在。" }, 404);
  } catch (e) {
    return failure(e);
  }
}
export { handle as GET, handle as POST };
