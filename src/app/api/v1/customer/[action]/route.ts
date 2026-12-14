import { ADMIN_WORKSPACE_ID, DEFAULT_CREDIT_COSTS, SUPER_ADMIN_EMAIL } from "@/data/pricing";
import { requestPlan } from "@/lib/business/leads";
import { endView, viewCookie, viewToken } from "@/lib/business/workspaceView";
import { checkPageAccount, productAccess, recheckSession } from "@/lib/business/access";
import { configuredMediaChannels, publicGateways } from "@/lib/business/gateways";
import { adminPlan, customerPlans, instantReportsUsed } from "@/lib/business/entitlements";
import {
  bills,
  BusinessError,
  customer,
  customerUsageCounts,
  login,
  logout,
  readSetting,
  subject,
  usageSince,
} from "@/lib/business/database";
import { failure, json, originCheck, payload, sessionResponse } from "@/lib/business/http";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ action: string }> };
async function handle(req: Request, ctx: Context) {
  try {
    originCheck(req);
    const { action } = await ctx.params;
    if (req.method === "POST" && action === "login") {
      const body = await payload(req, 4096);
      const response = sessionResponse(req, "customer", login("customer", body.email, body.password));
      if (viewToken(req)) {
        endView(req);
        response.headers.append("Set-Cookie", viewCookie + "=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
      }
      return response;
    }
    const view = viewToken(req) ? productAccess(req) : null;
    if (view instanceof Response) return view;
    if (view && (view.role !== "view" || req.method !== "GET"))
      throw new BusinessError("管理员工作台不能代客户提交操作。", 403);
    const id = view?.customerId ?? subject(req, "customer");
    if (!id) throw new BusinessError("请登录客户账户。", 401);
    const changed = checkPageAccount(req, view?.identity ?? id);
    if (changed) return changed;
    if (req.method === "POST" && action === "apply") {
      const body = await payload(req, 2048);
      const expired = recheckSession(req, { role: "customer", customerId: id });
      return expired ?? json(requestPlan(id, body));
    }
    if (req.method === "POST" && action === "logout") {
      logout(req, "customer");
      return sessionResponse(req, "customer", "");
    }
    if (req.method === "GET" && action === "account") {
      const personal = id === ADMIN_WORKSPACE_ID;
      const t = personal
        ? { email: SUPER_ADMIN_EMAIL, companyName: "管理员工作台", planId: adminPlan.id, credits: adminPlan.includedCredits }
        : customer(id);
      return json({
        id,
        email: t.email,
        companyName: t.companyName,
        planId: t.planId,
        credits: t.credits,
        instantReportUsedCount: instantReportsUsed(id),
        ...(new URL(req.url).searchParams.get("includeUsage") === "1" && { usage: customerUsageCounts(id) }),
        settings: {
          pricingPlans: personal ? [...customerPlans(), adminPlan] : customerPlans(),
          creditPacks: readSetting("creditPacks"),
          creditCosts: readSetting("creditCosts") ?? DEFAULT_CREDIT_COSTS,
          mediaChannels: configuredMediaChannels(),
          inboxMessages: readSetting("inboxMessages"),
          distributionGateways: publicGateways(),
        },
        billing: bills(id)
          .filter((r) => r.kind === "payment" || r.kind === "refund" || r.kind === "renewal")
          .map(({ kind, date, reference, cents, paymentRef }) => ({
            kind,
            date,
            reference,
            cents,
            paymentRef,
          })),
      });
    }
    if (req.method === "GET" && action === "usage") {
      // Older imports may contain extra metadata. Only return the public receipt fields.
      return json(usageSince(0, id).map(({ id: receiptId, at, feature, items }) => ({
        id: receiptId, at, feature, tenantId: id,
        items: items.map(({ kind, provider, model, input, output }) => ({ kind, provider, model, input, output })),
      })));
    }
    return json({ error: "接口不存在。" }, 404);
  } catch (e) {
    return failure(e);
  }
}
export { handle as GET, handle as POST };
