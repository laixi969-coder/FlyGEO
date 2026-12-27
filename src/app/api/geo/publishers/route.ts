import { workspacePost } from "@/lib/server/workspaceRoute";
import { requestError } from "@/lib/server/workspaceAccess";
import { DestinationError } from "@/lib/server/outbound";
import { productAccess, recheckSession } from "@/lib/business/access";
import { BusinessError } from "@/lib/business/database";
import { publisherAction } from "@/lib/business/publishers";

export const POST = workspacePost(async (req) => {
  const session = productAccess(req);
  if (session instanceof Response) return session;
  if (session.role === "staff" || (session.role === "view" && session.preview))
    return requestError("请从自己的工作台操作发文账号", 403);
  const owner = session.customerId ? "customer:" + session.customerId : "workspace";
  const recheck = () => {
    if (recheckSession(req, session)) throw new BusinessError("登录已失效，请重新登录", 403);
  };
  try {
    const input = await req.json().catch(() => null);
    const data = await publisherAction(owner, input, recheck);
    return Response.json(data);
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    if (e instanceof DestinationError) return requestError(e.message, 400);
    return requestError("未取得发文渠道的有效响应，请检查网络和账号，提交后请先查原单。", 502);
  }
});
