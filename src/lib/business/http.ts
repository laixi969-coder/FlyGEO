import { BodyTooLarge, readBodyBytes } from "@/lib/server/boundedBody";
import { logEvent } from "@/lib/server/logger";
import { BusinessError } from "./database";

export function json(value: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store", ...extraHeaders },
  });
}

export function transportCheck(req: Request) {
  const host = req.headers.get("host") || new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.slice(0, -1);
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) && proto !== "https")
    throw new BusinessError("远程连接需要 HTTPS。", 403);
  return proto + "://" + host;
}

export function originCheck(req: Request) {
  const site = transportCheck(req);
  const origin = req.headers.get("origin");
  if (
    req.method !== "GET" &&
    (req.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== site))
  )
    throw new BusinessError("请从当前应用提交。", 403);
}

export async function payload(req: Request, limit = 8 * 1024 * 1024) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    throw new BusinessError("需要 JSON。", 415);
  return JSON.parse((await readBodyBytes(req, limit)).toString("utf8"));
}

export function failure(e: unknown) {
  if (e instanceof BodyTooLarge) return json({ error: e.message }, 413);
  if (e instanceof BusinessError) {
    const retryAfter =
      typeof e.extra?.retryAfter === "number" ? { "Retry-After": String(e.extra.retryAfter) } : undefined;
    if (e.status >= 500) logEvent("error", "business.error", { status: e.status, error: e.message });
    return json({ error: e.message, ...(e.extra ?? {}) }, e.status, retryAfter);
  }
  if (e instanceof SyntaxError || e instanceof TypeError) return json({ error: "请求格式无效。" }, 400);
  if (e instanceof Error && !("code" in e)) return json({ error: e.message }, 400);
  logEvent("error", "http.unhandled_failure", { error: e });
  return json({ error: "数据服务暂不可用。" }, 503);
}

export function sessionResponse(req: Request, role: string, token: string) {
  const response = json({ ok: true });
  const secure = req.headers.get("x-forwarded-proto") === "https" || req.url.startsWith("https:");
  response.headers.set(
    "Set-Cookie",
    `flygeo_${role}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? 43200 : 0}${secure ? "; Secure" : ""}`,
  );
  return response;
}
