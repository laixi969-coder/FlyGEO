import { configuredMediaChannels, publicGateways } from "@/lib/business/gateways";
import { customerPlans, instantReportsUsed } from "@/lib/business/entitlements";
import {
  bills,
  BusinessError,
  customer,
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
        settings: {
          pricingPlans: customerPlans(),
          creditPacks: readSetting("creditPacks"),
          creditCosts: readSetting("creditCosts"),
          mediaChannels: configuredMediaChannels(),
          inboxMessages: readSetting("inboxMessages"),
          distributionGateways: publicGateways(),
        },
        billing: bills(id)
          .filter((r) => r.kind !== "expense")
          .map(({ kind, date, reference, cents, paymentRef }) => ({
            kind,
            date,
            reference,
            cents,
            paymentRef,
          })),
      });
    }
    if (req.method === "GET" && action === "usage") return json(usageSince(0, id));
    return json({ error: "接口不存在。" }, 404);
  } catch (e) {
    return failure(e);
  }
}
export { handle as GET, handle as POST };
