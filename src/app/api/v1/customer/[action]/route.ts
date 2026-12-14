import { DEFAULT_CREDIT_COSTS } from "@/data/pricing";
import { requestPlan } from "@/lib/business/leads";
import { checkPageAccount, recheckSession } from "@/lib/business/access";
import { configuredMediaChannels, publicGateways } from "@/lib/business/gateways";
import { customerPlans, instantReportsUsed } from "@/lib/business/entitlements";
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
      return sessionResponse(req, "customer", login("customer", body.email, body.password));
    }
    const id = subject(req, "customer");
    if (!id) throw new BusinessError("请登录客户账户。", 401);
    const changed = checkPageAccount(req, id);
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
      const t = customer(id);
      return json({
        id,
        email: t.email,
        companyName: t.companyName,
        planId: t.planId,
        credits: t.credits,
        instantReportUsedCount: instantReportsUsed(id),
        ...(new URL(req.url).searchParams.get("includeUsage") === "1" && { usage: customerUsageCounts(id) }),
        settings: {
          pricingPlans: customerPlans(),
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
