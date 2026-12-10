import { productAccess, customerMode } from "@/lib/business/access";
import { settings, subject } from "@/lib/business/database";
import { withUsageReceipt } from "./usageReceipt";
import { BodyTooLarge, readBodyBytes } from "./boundedBody";
import { requestError } from "./workspaceAccess";

const uploadRequestLimit = 9 * 1024 * 1024; // 8 MiB file plus multipart fields
type Handler = (req: Request) => Promise<Response>;

export function workspaceGet(handler: Handler): Handler {
  return async (req) => {
    const response = productAccess(req) || await handler(req);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };
}

export function workspacePost(handler: Handler, options?: { upload: true }): Handler {
  return async (req) => {
    const denied = productAccess(req);
    if (denied) return denied;
    const type = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (type !== "application/json" && !(options?.upload && type === "multipart/form-data")) {
      return requestError("请求格式无效。", 415);
    }
    try {
      const body = await readBodyBytes(req, options?.upload ? uploadRequestLimit : 8 * 1024 * 1024);
      const brandId = req.headers.get("x-flygeo-brand");
      const owner = !customerMode() && brandId ? settings().brandOwners?.[brandId] : undefined;
      return await withUsageReceipt(new Request(req.url, { method: req.method, headers: req.headers, signal: req.signal, body }), handler, subject(req,"customer") ?? owner);
    } catch (error) {
      if (error instanceof BodyTooLarge) return requestError(error.message, 413);
      return requestError("请求处理或用量保存失败。", 503);
    }
  };
}
