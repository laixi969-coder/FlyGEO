import { NextResponse } from "next/server";
import { productAccess, customerMode } from "@/lib/business/access";
import { subject } from "@/lib/business/database";
export function middleware(req: Request) {
  const path = new URL(req.url).pathname;
  if (path === "/login" || path === "/admin" || path.startsWith("/admin/")) return NextResponse.next();
  const denied = productAccess(req);
  if (denied && denied.status === 401 && customerMode()) {
    const host = req.headers.get("host") || new URL(req.url).host;
    const protocol = req.headers.get("x-forwarded-proto") === "https" ? "https:" : new URL(req.url).protocol;
    if (!/^[a-z0-9.:[\]-]+$/i.test(host)) return new Response(null,{status:400});
    return NextResponse.redirect(new URL("/login",protocol + "//" + host));
  }
  if (denied) return denied;
  const h = new Headers(req.headers);
  h.delete("x-flygeo-customer");
  if (customerMode()) h.set("x-flygeo-customer", subject(req, "customer")!);
  return NextResponse.next({ request: { headers: h } });
}
export const config = { runtime: "nodejs", matcher: ["/((?!api/|_next/|client-report/|icon\\.svg$).*)"] };
