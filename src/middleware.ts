import { NextResponse } from "next/server";
import { productAccess, customerMode } from "@/lib/business/access";
export function middleware(req: Request) {
  const path = new URL(req.url).pathname;
  const h = new Headers(req.headers);
  h.delete("x-flygeo-customer");
  if (path === "/check" || path === "/login" || path === "/admin" || path.startsWith("/admin/")) return NextResponse.next({ request: { headers: h } });
  const session = productAccess(req);
  if (session instanceof Response && session.status === 401 && customerMode()) {
    const host = req.headers.get("host") || new URL(req.url).host;
    const protocol = req.headers.get("x-forwarded-proto") === "https" ? "https:" : new URL(req.url).protocol;
    if (!/^[a-z0-9.:[\]-]+$/i.test(host)) return new Response(null,{status:400});
    return NextResponse.redirect(new URL("/login",protocol + "//" + host));
  }
  if (session instanceof Response) return session;
  if (session.customerId) h.set("x-flygeo-customer", session.customerId);
  return NextResponse.next({ request: { headers: h } });
}
export const config = { runtime: "nodejs", matcher: ["/((?!api/|_next/|client-report/|images/|icon\\.svg$).*)"] };
