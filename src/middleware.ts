import { viewCookie, viewToken } from "@/lib/business/workspaceView";
import { NextResponse } from "next/server";
import { productAccess, customerMode } from "@/lib/business/access";
export function middleware(req: Request) {
  const path = new URL(req.url).pathname;
  const h = new Headers(req.headers);
  h.delete("x-flygeo-customer");
  h.delete("x-flygeo-workspace");
  h.delete("x-flygeo-view");
  if (path === "/check" || path === "/login" || path === "/admin" || path.startsWith("/admin/")) return NextResponse.next({ request: { headers: h } });
  const session = productAccess(req);
  if (session instanceof Response && session.status === 401 && customerMode()) {
    const host = req.headers.get("host") || new URL(req.url).host;
    const protocol = req.headers.get("x-forwarded-proto") === "https" ? "https:" : new URL(req.url).protocol;
    if (!/^[a-z0-9.:[\]-]+$/i.test(host)) return new Response(null,{status:400});
    const destination = path === "/" ? "/check" + new URL(req.url).search : "/login";
    const response = NextResponse.redirect(new URL(destination, protocol + "//" + host));
    if (viewToken(req)) response.cookies.delete(viewCookie);
    return response;
  }
  if (session instanceof Response) return session;
  h.set("x-flygeo-workspace","1");
  if (session.customerId) h.set("x-flygeo-customer", session.customerId);
  if (session.role === "view") {
    const { preview, name, office } = session;
    h.set("x-flygeo-view", encodeURIComponent(JSON.stringify({ preview, name, office })));
  }
  return NextResponse.next({ request: { headers: h } });
}
export const config = { runtime: "nodejs", matcher: ["/((?!api/|_next/|client-report/|images/|icon\\.svg$).*)"] };
