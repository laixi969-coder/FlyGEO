import { secretEqual, subject } from "./database";
import { originCheck } from "./http";
import { workspaceAccess, requestError } from "@/lib/server/workspaceAccess";
export const customerMode = () => process.env.FLYGEO_ACCESS_MODE !== "workspace";
type ProductSession = { role: "customer"; customerId: string } | { role: "staff" | "workspace"; customerId?: undefined };

export function productAccess(req: Request): ProductSession | Response {
  try {
    originCheck(req);
  } catch {
    return requestError("请从应用的安全地址访问。", 403);
  }
  if (req.headers.has("x-flygeo-bridge")) {
    return process.env.FLYGEO_ADMIN_BRIDGE_KEY &&
      secretEqual(process.env.FLYGEO_ADMIN_BRIDGE_KEY, req.headers.get("x-flygeo-bridge") || "") &&
      subject(req, "staff")
      ? { role: "staff" }
      : requestError("请登录运营后台。", 403);
  }
  if (!customerMode()) return workspaceAccess(req) ?? { role: "workspace" };
  const customerId = subject(req, "customer");
  return customerId ? { role: "customer", customerId } : requestError("请登录客户账户。", 401);
}

// Uploads can outlive a login. Check again before using the authenticated identity to write data.
export function recheckSession(req: Request, session: ProductSession) {
  if (session.role === "workspace" || subject(req, session.role) === (session.customerId ?? "staff")) return null;
  return requestError("会话已失效，请重新登录。", 401);
}
