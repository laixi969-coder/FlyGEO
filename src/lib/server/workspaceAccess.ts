import { createHash, timingSafeEqual } from "node:crypto";

const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const localPeer = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/i;

export function requestError(message: string, status: number, headers?: Record<string, string>) {
  return Response.json({ ok: false, error: message, message }, {
    status, headers: { "Cache-Control": "private, no-store", ...headers },
  });
}

export function workspaceAccess(req: Request): Response | null {
  const host = req.headers.get("host") || "";
  const protocol = req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.slice(0, -1);
  const password = process.env.FLYGEO_WORKSPACE_PASSWORD;
  if (password) {
    if (!loopbackHost.test(host) && protocol !== "https") {
      return requestError("请通过 HTTPS 访问远程工作台。", 403);
    }
    const expected = "Basic " + Buffer.from("flygeo:" + password).toString("base64");
    const digest = (value: string) => createHash("sha256").update(value).digest();
    if (!timingSafeEqual(digest(req.headers.get("authorization") || ""), digest(expected))) {
      return requestError("请输入工作台账号和密码。", 401, { "WWW-Authenticate": 'Basic realm="FlyGEO", charset="UTF-8"' });
    }
  } else {
    const forwardedHost = req.headers.get("x-forwarded-host") || host;
    const peers = req.headers.get("x-forwarded-for");
    if (process.env.FLYGEO_LOOPBACK_ONLY !== "1" || !loopbackHost.test(host) ||
        !loopbackHost.test(forwardedHost) || req.headers.has("forwarded") ||
        (peers && !peers.split(",").every(peer => localPeer.test(peer.trim())))) {
      return requestError("远程工作台需要配置 FLYGEO_WORKSPACE_PASSWORD。", 403);
    }
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.get("origin");
    if (req.headers.get("sec-fetch-site") === "cross-site" ||
        (origin !== null && origin !== protocol + "://" + host)) {
      return requestError("请从当前 FlyGEO 工作台提交。", 403);
    }
  }
  return null;
}
