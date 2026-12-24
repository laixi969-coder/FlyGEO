import { portfolio } from "@/lib/business/portfolio";
import { issueHandoff } from "@/lib/business/workspaceView";
import { isDeepStrictEqual } from "node:util";
import { recheckSession } from "@/lib/business/access";
import { staffEmail } from "@/lib/business/adminIdentity";
import {
  atomic,
  beginMfaSetup,
  bills,
  BusinessError,
  changePasswordAsync,
  clientIpHash,
  confirmMfaSetup,
  customer,
  customers,
  db,
  disableMfa,
  listAuditLogs,
  loginAsync,
  logout,
  maskedSettings,
  mfaStatus,
  recordAudit,
  revokeSessions,
  secretEqual,
  storeCustomer,
  subject,
  usageSince,
  validPasswordAsync,
  writeBills,
  writeSetting,
} from "@/lib/business/database";
import { failure, json, payload, sessionResponse } from "@/lib/business/http";
import { getLeads, updateLead } from "@/lib/business/leads";
import { runMigration } from "@/lib/business/migration";
import { rateLimitByIp } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ action: string }> };

async function handle(req: Request, ctx: Context) {
  try {
    const bridge = process.env.FLYGEO_ADMIN_BRIDGE_KEY;
    if (!bridge || !secretEqual(req.headers.get("x-flygeo-bridge") || "", bridge))
      throw new BusinessError("无权访问。", 403);
    const { action } = await ctx.params;
    const ipHash = clientIpHash(req);
    if (req.method === "POST" && action === "login") {
      rateLimitByIp(req, "office-login", 20, 60_000, "登录尝试过于频繁，请一分钟后重试。");
      const body = await payload(req, 4096);
      const token = await loginAsync("staff", body.email, body.password, {
        ipHash,
        totp: typeof body.totp === "string" ? body.totp : undefined,
      });
      return sessionResponse(req, "staff", token);
    }
    if (!subject(req, "staff")) throw new BusinessError("请登录运营后台。", 401);
    if (req.method === "GET") {
      if (action === "leads") {
        const sp = new URL(req.url).searchParams;
        const page = Number(sp.get("page") || 0);
        if (!Number.isSafeInteger(page) || page < 0 || page > 1000000) throw new BusinessError("页码无效。");
        const beforeCreated = sp.has("beforeCreated") ? Number(sp.get("beforeCreated")) : undefined;
        const beforeId = sp.get("beforeId") || undefined;
        return json(getLeads(page, sp.get("status") || "", { beforeCreated, beforeId }));
      }
      if (action === "state") {
        const safeSettings = maskedSettings();
        const serverLogs = listAuditLogs(150);
        const legacyLogs = Array.isArray(safeSettings.adminAuditLogs) ? safeSettings.adminAuditLogs : [];
        return json({
          customers: customers(),
          settings: { ...safeSettings, adminAuditLogs: serverLogs.length ? serverLogs : legacyLogs },
          staffEmail: staffEmail(),
          mfa: mfaStatus("staff"),
        });
      }
      if (action === "billing") return json(bills());
      if (action === "portfolio") return json(portfolio());
      if (action === "usage") {
        const since = Number(new URL(req.url).searchParams.get("since") || 0);
        if (!Number.isSafeInteger(since) || since < 0) throw new BusinessError("起始时间无效。");
        return json(usageSince(since));
      }
      if (action === "deliveries") {
        const limit = Math.min(200, Math.max(1, Number(new URL(req.url).searchParams.get("limit") || 50)));
        const rows = db()
          .prepare(
            `SELECT id, idempotency_key AS idempotencyKey, owner, kind, gateway_id AS gatewayId,
              gateway_name AS gatewayName, status, attempts, http_status AS httpStatus,
              external_order_id AS externalOrderId, published_url AS publishedUrl, message,
              created_at AS createdAt, updated_at AS updatedAt
            FROM gateway_deliveries ORDER BY created_at DESC LIMIT ?`,
          )
          .all(limit);
        return json(rows);
      }
    } else {
      const body = await payload(req, action === "migration" ? 128 * 1024 * 1024 : undefined);
      const expired = recheckSession(req, { role: "staff" });
      if (expired) return expired;
      if (action === "workspace") return json(issueHandoff(req, body));
      if (action === "leads") {
        const updated = updateLead(body);
        recordAudit(staffEmail(), "更新销售线索", `${updated.brand} -> ${updated.status}`, updated.id, ipHash);
        return json(updated);
      }
      if (action === "logout") {
        logout(req, "staff");
        return sessionResponse(req, "staff", "");
      }
      if (action === "billing") {
        const result = atomic(() => writeBills(body.rows, body.original));
        recordAudit(staffEmail(), "写入账单记录", `新增/更新 ${result.saved} 条，跳过 ${result.skipped} 条`, "", ipHash);
        return json(result);
      }
      if (action === "migration") {
        const stats = runMigration(body.source, body.commit === true);
        if (body.commit === true) {
          recordAudit(
            staffEmail(),
            "执行历史账本迁移",
            `客户 ${stats.customers} / 账单 ${stats.billing} / 回执 ${stats.receipts}`,
            "",
            ipHash,
          );
        }
        return json(stats);
      }
      if (action === "revoke-sessions") {
        if (typeof body.id !== "string" || !body.id) throw new BusinessError("账号编号无效。");
        if (body.id !== "staff" && !customer(body.id)) throw new BusinessError("客户不存在。", 404);
        revokeSessions(body.id, staffEmail(), ipHash);
        return json({ ok: true });
      }
      if (action === "mfa") {
        if (body.op === "setup") return json(beginMfaSetup("staff"));
        if (body.op === "confirm") return json(confirmMfaSetup("staff", String(body.code || "")));
        if (body.op === "disable") return json(disableMfa("staff", String(body.code || "")));
        throw new BusinessError("未知双因素操作。");
      }
      if (action === "password") {
        if (typeof body.id !== "string" || !body.id) throw new BusinessError("账号编号无效。");
        if (body.id === "staff") {
          if (typeof body.current !== "string" || !(await validPasswordAsync("staff", body.current)))
            throw new BusinessError("当前密码无效。", 403);
        } else if (!customer(body.id)) throw new BusinessError("客户不存在。", 404);
        await changePasswordAsync(body.id, body.password);
        recordAudit(staffEmail(), body.id === "staff" ? "修改超管密码" : "设置客户密码", "", body.id, ipHash);
        return json({ ok: true });
      }
      if (action === "changes")
        return json(
          atomic(() => {
            for (const { before, after } of body.customers || []) {
              const current = after?.id ? (customer(after.id) ?? null) : null;
              if (!after?.id || !isDeepStrictEqual(current, before))
                throw new BusinessError("客户已变更，请刷新后重试。", 409);
              storeCustomer(after);
              const label = !before
                ? "新增客户"
                : before.status !== after.status
                  ? after.status === "suspended"
                    ? "停用客户并踢出全部会话"
                    : "恢复客户账户"
                  : before.planId !== after.planId
                    ? `调整套餐 ${before.planId} -> ${after.planId}`
                    : before.credits !== after.credits
                      ? `调整点数 ${before.credits} -> ${after.credits}`
                      : "更新客户资料";
              recordAudit(staffEmail(), label, after.email, after.id, ipHash);
            }
            const stored = maskedSettings();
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
              // Server audit_logs table is immutable and authoritative; ignore client overwrites.
              if (key === "adminAuditLogs") continue;
              if (key in stored && !isDeepStrictEqual(stored[key], change.before))
                throw new BusinessError("配置已更新，请刷新后重试。", 409);
              writeSetting(key, change.after);
              recordAudit(staffEmail(), "更新系统配置", key, key, ipHash);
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
