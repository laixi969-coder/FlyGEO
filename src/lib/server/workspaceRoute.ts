import { productAccess, recheckSession } from "@/lib/business/access";
import { customer, readSetting } from "@/lib/business/database";
import { withUsageReceipt } from "./usageReceipt";
import { BodyTooLarge, readBodyBytes } from "./boundedBody";
import { requestError } from "./workspaceAccess";

const uploadRequestLimit = 9 * 1024 * 1024; // 8 MiB file plus multipart fields
type Route = (req: Request) => Promise<Response>;
type Handler = (req: Request, customerId?: string) => Promise<Response>;

export function workspaceGet(handler: Handler): Route {
  return async (req) => {
    const session = productAccess(req);
    const response = session instanceof Response ? session : await handler(req, session.customerId);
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
      const owners = session.role === "workspace" && brandId ? readSetting<Record<string, string>>("brandOwners") : undefined;
      const owner = owners && brandId && Object.hasOwn(owners, brandId) ? owners[brandId] : undefined;
      const tenantId = session.customerId ?? (typeof owner === "string" && customer(owner)?.status === "active" ? owner : undefined);
      const bounded = new Request(req.url, { method: req.method, headers: req.headers, signal: req.signal, body });
      const response = await withUsageReceipt(bounded, request => handler(request, session.customerId), tenantId);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    } catch (error) {
      if (error instanceof BodyTooLarge) return requestError(error.message, 413);
      return requestError("请求处理或用量保存失败。", 503);
    }
  };
}
