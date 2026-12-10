import { secretEqual, subject } from "./database";
import { originCheck } from "./http";
import { workspaceAccess, requestError } from "@/lib/server/workspaceAccess";
export const customerMode = () => process.env.FLYGEO_ACCESS_MODE !== "workspace";
export function productAccess(req: Request) {
  try {
    originCheck(req);
  } catch {
    return requestError("请从应用的安全地址访问。", 403);
  }
  if (req.headers.has("x-flygeo-bridge")) {
    return process.env.FLYGEO_ADMIN_BRIDGE_KEY &&
      secretEqual(process.env.FLYGEO_ADMIN_BRIDGE_KEY, req.headers.get("x-flygeo-bridge") || "") &&
      subject(req, "staff")
      ? null
      : requestError("请登录运营后台。", 403);
  }
  if (!customerMode()) return workspaceAccess(req);
  return subject(req, "customer") ? null : requestError("请登录客户账户。", 401);
}
