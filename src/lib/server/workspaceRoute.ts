import { productAccess, recheckSession } from "@/lib/business/access";
import { personalKeysOnly } from "../business/entitlements";
import { ownKeysOnly, workspaceUsageOwner, withUsageReceipt } from "./usageReceipt";
import { BodyTooLarge, readBodyBytes } from "./boundedBody";
import { requestError } from "./workspaceAccess";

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
      return requestError("请求处理或用量保存失败。", 503);
    }
  };
}
