import { readBodyBytes, BodyTooLarge } from "@/lib/server/boundedBody";

// Only these versioned operations may cross from the staff host to the business API.
const actions = new Set([
  "login",
  "workspace",
  "leads",
  "state",
  "billing",
  "usage",
  "portfolio",
  "changes",
  "migration",
  "password",
  "logout",
  "revoke-sessions",
  "mfa",
  "deliveries",
]);
export async function forward(req: Request, action: string, geo = false) {
  const err = (error: string, status: number) =>
    Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
  if (!(geo ? ["env-status", "publish-media", "keyword-mining"].includes(action) : actions.has(action)))
    return err("未知接口。", 404);
  const host = req.headers.get("host"),
    protocol = req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.slice(0, -1);
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host || "") && protocol !== "https")
    return err("需要 HTTPS。", 403);
  if (
    req.method !== "GET" &&
    (req.headers.get("sec-fetch-site") === "cross-site" ||
      (req.headers.get("origin") && req.headers.get("origin") !== protocol + "://" + host))
  )
    return err("请从运营后台提交。", 403);
  const bridge = process.env.FLYGEO_ADMIN_BRIDGE_KEY,
    base = process.env.FLYGEO_BUSINESS_ORIGIN;
  if (!bridge || !base) return err("请配置业务服务地址及后台连接密钥。", 503);
  try {
    const url = new URL((geo ? "/api/geo/" : "/api/v1/office/") + action, base);
    if (
      url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    )
      return err("业务服务连接需要 HTTPS。", 503);
    url.search = new URL(req.url).search;
    const headers = new Headers({ "x-flygeo-bridge": bridge, "content-type": "application/json" });
    const forwardedFor = req.headers.get("x-forwarded-for");
    const realIp = req.headers.get("x-real-ip");
    if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
    if (realIp) headers.set("x-real-ip", realIp);
    let productOrigin: string | undefined;
    if (!geo && action === "workspace") {
      const office = protocol + "://" + host;
      if (req.method !== "POST" || req.headers.get("origin") !== office)
        return err("请从运营后台打开工作台。", 403);
      const product = new URL(process.env.FLYGEO_PRODUCT_ORIGIN || base);
      if (product.protocol !== "https:" && !(product.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(product.hostname)))
        return err("请配置客户工作台的 HTTPS 地址。", 503);
      productOrigin = product.origin;
      headers.set("x-flygeo-office-origin", office);
    }
    const token = req.headers.get("cookie")?.match(/(?:^|;\s*)(flygeo_staff=[a-f0-9]{64})(?:;|$)/)?.[1];
    if (!token && action !== "login") return err("请登录运营后台。", 401);
    if (token) headers.set("cookie", token);
    const data =
      req.method === "POST"
        ? new Uint8Array(await readBodyBytes(req, action === "migration" ? 128 * 1024 * 1024 : 8 * 1024 * 1024))
        : undefined;
    const response = await fetch(url, {
      method: req.method,
      headers,
      body: data,
      redirect: "error",
      cache: "no-store",
    });
    if (productOrigin && response.ok) {
      const { ticket } = await response.json();
      return Response.json({ ticket, productOrigin }, { headers: { "Cache-Control": "no-store" } });
    }
    const result = new Response(response.body, {
      status: response.status,
      headers: { "content-type": "application/json", "Cache-Control": "private, no-store" },
    });
    const cookie = response.headers.get("set-cookie");
    if (cookie)
      result.headers.set(
        "set-cookie",
        cookie + (protocol === "https" && !cookie.includes("; Secure") ? "; Secure" : ""),
      );
    return result;
  } catch (e) {
    return e instanceof BodyTooLarge ? err(e.message, 413) : err("业务服务暂不可用。", 503);
  }
}
