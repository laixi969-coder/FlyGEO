import { BusinessError, clientIpHash } from "@/lib/business/database";
import { failure, json, originCheck, transportCheck } from "@/lib/business/http";
import { endView, redeemHandoff, viewCookie, workspaceView } from "@/lib/business/workspaceView";
import { readBodyBytes } from "@/lib/server/boundedBody";

export const dynamic = "force-dynamic";

function setCookie(req: Request, response: Response, token: string, seconds: number) {
  const secure = req.headers.get("x-forwarded-proto") === "https" || req.url.startsWith("https:");
  response.headers.set("Set-Cookie", `${viewCookie}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`);
  return response;
}

// The browser posts a one-use ticket from the validated office origin. Never put it in a URL.
export async function POST(req: Request) {
  try {
    transportCheck(req);
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded")
      throw new BusinessError("入口格式无效。", 415);
    const form = new URLSearchParams((await readBodyBytes(req, 1024)).toString());
    const { token, maxAge } = redeemHandoff(form.get("ticket") || "", req.headers.get("origin") || "", clientIpHash(req));
    endView(req);
    return setCookie(req, new Response(null, { status: 303, headers: { Location: "/", "Cache-Control": "no-store" } }), token, maxAge);
  } catch (e) {
    return failure(e);
  }
}

export function DELETE(req: Request) {
  try {
    originCheck(req);
    const view = workspaceView(req);
    if (view && view.identity !== req.headers.get("x-flygeo-expected-customer"))
      throw new BusinessError("工作台已切换，请刷新后重试。", 409);
    endView(req);
    return setCookie(req, json({ ok: true }), "", 0);
  } catch (e) {
    return failure(e);
  }
}
