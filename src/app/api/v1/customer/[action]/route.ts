import { randomUUID } from "node:crypto";
import { customerMode, checkPageAccount, productAccess, recheckSession } from "@/lib/business/access";
import { isStaffEmail, staffEmail } from "@/lib/business/adminIdentity";
import { ADMIN_WORKSPACE_ID, DEFAULT_CREDIT_COSTS } from "@/data/pricing";
import { requestPlan } from "@/lib/business/leads";
import { endView, viewCookie, viewToken, workspaceView } from "@/lib/business/workspaceView";
import { configuredMediaChannels, publicGateways } from "@/lib/business/gateways";
import { adminPlan, customerPlans, instantReportsUsed, signupPlan, personalKeysOnly } from "@/lib/business/entitlements";
import {
  atomic,
  bills,
  BusinessError,
  changePasswordAsync,
  clientIpHash,
  customer,
  customerUsageCounts,
  creditStatement,
  db,
  loginAsync,
  logout,
  readSetting,
  storeCustomer,
  subject,
  usageSince,
} from "@/lib/business/database";
import { failure, json, originCheck, payload, sessionResponse } from "@/lib/business/http";
import { rateLimitByIp } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ action: string }> };

async function handle(req: Request, ctx: Context) {
  try {
    originCheck(req);
    const { action } = await ctx.params;
    const ipHash = clientIpHash(req);
    if (req.method === "POST" && action === "register") {
      if (!customerMode() || workspaceView(req) || subject(req, "customer"))
        throw new BusinessError("当前无法自助开户，请退出已有会话或联系顾问。", 403);
      rateLimitByIp(req, "customer-register", 5, 60_000, "开户请求过多，请一分钟后重试。");
      const body = await payload(req, 4096);
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const companyName = typeof body.companyName === "string" ? body.companyName.trim() : "";
      if (!companyName || companyName.length > 100 || email.length > 254)
        throw new BusinessError("请输入公司名称和常用邮箱。");
      if (isStaffEmail(email))
        throw new BusinessError("请使用超级管理员账号登录运营后台，点击「我的工作台」进入。", 403, { useOffice: true });
      if (typeof body.password !== "string" || body.password.length < 12 || body.password.length > 256)
        throw new BusinessError("密码需为 12 至 256 位。");
      const id = "self-" + randomUUID();
      atomic(() => {
        const plan = signupPlan();
        if (!plan) throw new BusinessError("免费方案暂未开放。", 403);
        const now = Date.now();
        if (
          Number(
            db()
              .prepare("SELECT count(*) n FROM signups WHERE created>=?")
              .get(now - 60000)?.n,
          ) >= 20
        )
          throw new BusinessError("开户请求较多，请稍后重试。", 429);
        storeCustomer({
          id,
          email,
          companyName,
          createdAt: new Date(now).toISOString(),
          planId: plan.id,
          credits: plan.includedCredits,
          status: "active",
        });
        db().prepare("INSERT INTO signups VALUES(?,?)").run(id, now);
      });
      try {
        await changePasswordAsync(id, body.password);
      } catch (err) {
        db().prepare("DELETE FROM signups WHERE customer=?").run(id);
        db().prepare("DELETE FROM customers WHERE id=?").run(id);
        throw err;
      }
      const token = await loginAsync("customer", email, body.password, { ipHash });
      const response = sessionResponse(req, "customer", token);
      if (viewToken(req)) {
        endView(req);
        response.headers.append("Set-Cookie", viewCookie + "=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
      }
      return response;
    }
    if (req.method === "POST" && action === "login") {
      rateLimitByIp(req, "customer-login", 25, 60_000, "登录请求过于频繁，请一分钟后重试。");
      const body = await payload(req, 4096);
      if (typeof body.email === "string" && isStaffEmail(body.email)) {
        throw new BusinessError("请使用超级管理员账号登录运营后台，点击「我的工作台」进入。", 403, { useOffice: true });
      }
      const token = await loginAsync("customer", body.email, body.password, { ipHash });
      const response = sessionResponse(req, "customer", token);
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
        ? { email: staffEmail(), companyName: "管理员工作台", planId: adminPlan.id, credits: adminPlan.includedCredits }
        : customer(id);
      if (!t) throw new BusinessError("请登录客户账户。", 401);
      return json({
        id,
        email: t.email,
        companyName: t.companyName,
        planId: t.planId,
        credits: t.credits,
        instantReportUsedCount: instantReportsUsed(id),
        ...(new URL(req.url).searchParams.get("includeUsage") === "1" && {
          usage: customerUsageCounts(id),
          creditStatement: creditStatement(id, Number(new URL(req.url).searchParams.get("creditPage") ?? 1)),
        }),
        settings: {
          pricingPlans: personal ? [...customerPlans(), adminPlan] : customerPlans(),
          creditPacks: readSetting("creditPacks"),
          creditCosts: readSetting("creditCosts") ?? DEFAULT_CREDIT_COSTS,
          mediaChannels: personalKeysOnly(id) ? [] : configuredMediaChannels(),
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
      return json(
        usageSince(0, id).map(({ id: receiptId, at, feature, items }) => ({
          id: receiptId,
          at,
          feature,
          tenantId: id,
          items: items.map(({ kind, provider, model, input, output }) => ({
            kind,
            provider,
            model,
            input,
            output,
          })),
        })),
      );
    }
    return json({ error: "接口不存在。" }, 404);
  } catch (e) {
    return failure(e);
  }
}

export { handle as GET, handle as POST };
