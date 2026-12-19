import { productAccess, recheckSession } from "@/lib/business/access";
import { personalKeysOnly } from "@/lib/business/entitlements";
import { BusinessError } from "@/lib/business/database";
import { failure, json, payload } from "@/lib/business/http";
import {
  controlPlan,
  createPlan,
  identifier,
  listRetests,
  ownerKey,
  readResult,
  setLearning,
} from "@/lib/business/retests";

export const dynamic = "force-dynamic";
async function handle(req: Request) {
  try {
    const session = productAccess(req);
    if (session instanceof Response) return session;
    if (session.role === "staff") throw new BusinessError("请使用客户工作台。", 403);
    const owner = ownerKey(session.customerId);
    if (req.method === "GET") {
      const params = new URL(req.url).searchParams;
      if (params.has("plan")) return json(readResult(owner, params.get("plan")!, Number(params.get("day"))));
      return json(listRetests(owner, identifier(params.get("brand")!)));
    }
    const data = await payload(req, 512 * 1024);
    const expired = recheckSession(req, session);
    if (expired) return expired;
    const brand = identifier(data.brand);
    switch (data.action) {
      case "create":
        if (personalKeysOnly(session.customerId)) throw new BusinessError("托管复测需开通服务。可先用自己的模型手动复测。",403);
        if (data.input?.brand?.id !== brand) throw new BusinessError("品牌不匹配");
        createPlan(owner, data.input);
        break;
      case "pause":
      case "resume":
      case "cancel":
        controlPlan(owner, data.plan, data.action);
        break;
      case "enable":
      case "disable":
      case "reset":
        setLearning(owner, brand, data.action);
        break;
      default:
        throw new BusinessError("未知操作");
    }
    return json(listRetests(owner, brand));
  } catch (e) {
    return failure(e);
  }
}
export { handle as GET, handle as POST };
