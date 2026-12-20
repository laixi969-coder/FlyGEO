import { productAccess, recheckSession } from "@/lib/business/access";
import { BusinessError, clientIpHash } from "@/lib/business/database";
import { personalKeysOnly } from "../business/entitlements";
import { ownKeysOnly, workspaceUsageOwner, withUsageReceipt } from "./usageReceipt";
import { BodyTooLarge, readBodyBytes } from "./boundedBody";
import { requestError } from "./workspaceAccess";
import { enforceRateLimit } from "./rateLimit";
import { logEvent } from "./logger";

const uploadRequestLimit = 9 * 1024 * 1024; // 8 MiB file plus multipart fields
type Route = (req: Request) => Promise<Response>;
type Handler = (req: Request, customerId?: string) => Promise<Response>;

const HOSTED_ONLY_ROUTES = new Set([
  "publish-media",
  "dispatch-creator",
  "keyword-mining",
  "keyword-radar",
  "platform-access",
  "community-questions",
]);

function hostedOnlyError(req: Request, personal: boolean) {
  if (!personal) return null;
  const route = new URL(req.url).pathname.split("/").pop() || "";
  return HOSTED_ONLY_ROUTES.has(route)
    ? requestError("自助免费账户未开通托管渠道，请在套餐页申请。", 403)
    : null;
}

export function workspaceGet(handler: Handler): Route {
  return async (req) => {
    const session = productAccess(req);
    if (session instanceof Response) {
      session.headers.set("Cache-Control", "private, no-store");
      return session;
    }
    try {
      const actorKey = session.customerId ?? `${session.role}:${clientIpHash(req)}`;
      enforceRateLimit({ scope: "geo-get", key: actorKey, limit: 120, windowMs: 60_000 });
    } catch (error) {
      if (error instanceof BusinessError) {
        const retryAfter = typeof error.extra?.retryAfter === "number" ? { "Retry-After": String(error.extra.retryAfter) } : undefined;
        return requestError(error.message, error.status, retryAfter);
      }
    }
    const personal = personalKeysOnly(session.customerId);
    const blocked = hostedOnlyError(req, personal);
    if (blocked) {
      blocked.headers.set("Cache-Control", "private, no-store");
      return blocked;
    }
    const response = await ownKeysOnly.run(personal, () => handler(req, session.customerId));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };
}

export function workspacePost(handler: Handler, options?: { upload: true }): Route {
  return async (req) => {
    const session = productAccess(req);
    if (session instanceof Response) return session;
    try {
      const actorKey = session.customerId ?? `${session.role}:${clientIpHash(req)}`;
      enforceRateLimit({ scope: "geo-post", key: actorKey, limit: 60, windowMs: 60_000 });
    } catch (error) {
      if (error instanceof BusinessError) {
        const retryAfter = typeof error.extra?.retryAfter === "number" ? { "Retry-After": String(error.extra.retryAfter) } : undefined;
        return requestError(error.message, error.status, retryAfter);
      }
    }
    const type = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (type !== "application/json" && !(options?.upload && type === "multipart/form-data")) {
      return requestError("请求格式无效。", 415);
    }
    try {
      const body = await readBodyBytes(req, options?.upload ? uploadRequestLimit : 8 * 1024 * 1024);
      const expired = recheckSession(req, session);
      if (expired) return expired;
      const brandId = req.headers.get("x-flygeo-brand");
      const tenantId = session.role === "workspace" ? workspaceUsageOwner(brandId) : session.customerId;
      const bounded = new Request(req.url, {
        method: req.method,
        headers: req.headers,
        signal: req.signal,
        body,
      });
      const personal = personalKeysOnly(session.customerId);
      const blocked = hostedOnlyError(req, personal);
      if (blocked) return blocked;
      const response = await ownKeysOnly.run(personal, () =>
        withUsageReceipt(bounded, (request) => handler(request, session.customerId), tenantId),
      );
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    } catch (error) {
      if (error instanceof BodyTooLarge) return requestError(error.message, 413);
      if (error instanceof BusinessError) {
        const retryAfter = typeof error.extra?.retryAfter === "number" ? { "Retry-After": String(error.extra.retryAfter) } : undefined;
        return requestError(error.message, error.status, retryAfter);
      }
      logEvent("error", "workspace.post_failed", { path: new URL(req.url).pathname, error });
      return requestError("请求处理或用量保存失败。", 503);
    }
  };
}
