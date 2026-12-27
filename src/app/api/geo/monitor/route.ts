import { productAccess, recheckSession } from "@/lib/business/access";
import { BusinessError } from "@/lib/business/database";
import { failure, json, payload } from "@/lib/business/http";
import { validId } from "@/lib/geo/brandSnapshot";
import { ownerKey, identifier } from "@/lib/business/retests";
import { guestStatus, scheduleGuest, controlGuest, deliveries } from "@/lib/business/guestPlans";

export const dynamic = "force-dynamic";
function brandId(value: unknown) {
  if (!validId(value)) throw new BusinessError("品牌编号无效。");
  return value;
}
async function handle(req: Request) {
  try {
    const session = productAccess(req);
    if (session instanceof Response) return session;
    if (session.role === "staff" || (session.role === "view" && session.preview))
      throw new BusinessError("只读视角不提供托管会话。", 403);
    const owner = ownerKey(session.customerId);
    if (req.method === "GET") {
      const params = new URL(req.url).searchParams;
      const brand = brandId(params.get("brand"));
      if (params.has("after")) return json(deliveries(owner, brand, Number(params.get("after"))));
      return json(guestStatus(owner, brand));
    }
    const body = await payload(req, 2 * 1024 * 1024);
    const expired = recheckSession(req, session);
    if (expired) return expired;
    const brand = brandId(body.brand);
    switch (body.action) {
      case "create":
        scheduleGuest(owner, brand, body);
        break;
      case "pause":
      case "resume":
      case "cancel":
        controlGuest(owner, brand, identifier(body.id), body.action);
        break;
      default:
        throw new BusinessError("未知操作。");
    }
    return json(guestStatus(owner, brand));
  } catch (e) {
    return failure(e);
  }
}
export { handle as GET, handle as POST };
