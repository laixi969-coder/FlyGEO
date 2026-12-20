import crypto from "node:crypto";
import { safeLink } from "./sourceLinks";
import { outboundFetch, publicUrl } from "@/lib/server/outbound";
import type { DistributionGateway } from "@/types/geo";

export interface MediaDispatchPayload {
  brandName: string;
  channelId: string;
  channelName: string;
  platform: string;
  priceYuan?: number;
  title: string;
  content: string;
  targetPrompt?: string;
}

export interface CreatorDispatchPayload {
  brandName: string;
  creatorName: string;
  platform: string;
  budgetYuan: number;
  brief: string;
  isCustomScout?: boolean;
}

export interface GatewayDispatchResult {
  ok: boolean;
  gatewayId: string;
  gatewayName: string;
  publishedUrl?: string;
  externalOrderId?: string;
  message: string;
  httpStatus?: number;
  attempts?: number;
}

function base64Url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function markdownToSimpleHtml(md: string): string {
  const lines = (md || "").split(/\r?\n/);
  const blocks: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("### ")) {
      blocks.push(`<h3>${escapeHtml(line.slice(4))}</h3>`);
    } else if (line.startsWith("## ")) {
      blocks.push(`<h2>${escapeHtml(line.slice(3))}</h2>`);
    } else if (line.startsWith("# ")) {
      blocks.push(`<h1>${escapeHtml(line.slice(2))}</h1>`);
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      blocks.push(`<p>• ${escapeHtml(line.slice(2))}</p>`);
    } else {
      blocks.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  return blocks.join("\n") || "<p></p>";
}

function parseExtraHeaders(raw?: string): Record<string, string> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string" && k.trim()) {
          out[k.trim()] = v;
        }
      }
      return out;
    }
  } catch {
    // Ignore malformed JSON extra headers
  }
  return {};
}

function buildGhostJwt(adminKey: string): string {
  const parts = adminKey.trim().split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("Ghost Admin API Key 格式应为 id:secret（用英文冒号分隔）");
  }
  const [id, secretHex] = parts;
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT", kid: id }));
  const payload = base64Url(JSON.stringify({ iat: now, exp: now + 300, aud: "/admin/" }));
  const sig = base64Url(
    crypto.createHmac("sha256", Buffer.from(secretHex, "hex")).update(`${header}.${payload}`).digest()
  );
  return `${header}.${payload}.${sig}`;
}

function extractPublishedMeta(rawText: string): { publishedUrl: string; externalOrderId: string } {
  try {
    const json = JSON.parse(rawText) as Record<string, unknown>;
    const data =
      json.data && typeof json.data === "object" && !Array.isArray(json.data)
        ? (json.data as Record<string, unknown>)
        : {};
    const publishedUrl = String(
      json.publishedUrl ||
        json.url ||
        json.articleUrl ||
        json.link ||
        data.publishedUrl ||
        data.url ||
        data.articleUrl ||
        data.link ||
        ""
    ).trim();
    const externalOrderId = String(
      json.orderId ||
        json.id ||
        json.taskId ||
        data.orderId ||
        data.id ||
        data.taskId ||
        ""
    ).trim();
    return { publishedUrl: safeLink(publishedUrl)?.href || "", externalOrderId };
  } catch {
    return { publishedUrl: "", externalOrderId: "" };
  }
}

function buildTextSummary(
  kind: "media" | "creator" | "test",
  payload: MediaDispatchPayload | CreatorDispatchPayload | null,
  gatewayName: string
): { heading: string; markdown: string; lines: string[] } {
  if (kind === "test") {
    const now = new Date().toLocaleString("zh-CN", { hour12: false });
    const heading = "FlyGEO API 网关连通性测试";
    const lines = [
      `网关名称：${gatewayName}`,
      `测试时间：${now}`,
      `状态：来自 FlyGEO 管理后台的连通性验证请求`,
    ];
    return {
      heading,
      lines,
      markdown: `### ${heading}\n- **网关名称**：${gatewayName}\n- **测试时间**：${now}\n- **说明**：已收到此条测试消息即表示 Webhook 通道配置成功`,
    };
  }

  if (kind === "creator") {
    const p = payload as CreatorDispatchPayload;
    const heading = p.isCustomScout
      ? `【FlyGEO 定制达人寻访】${p.brandName}`
      : `【FlyGEO 达人合作建联】${p.brandName} × ${p.creatorName}`;
    const lines = [
      `品牌：${p.brandName}`,
      `目标达人：${p.creatorName}`,
      `投放平台：${p.platform}`,
      `参考预算：¥${p.budgetYuan}`,
      `合作 Brief：${p.brief}`,
    ];
    return {
      heading,
      lines,
      markdown: [
        `### ${heading}`,
        `- **品牌**：${p.brandName}`,
        `- **达人 / 需求**：${p.creatorName}`,
        `- **平台**：${p.platform}`,
        `- **预算**：¥${p.budgetYuan}`,
        `- **合作 Brief**：${p.brief}`,
      ].join("\n"),
    };
  }

  const m = payload as MediaDispatchPayload;
  const heading = `【FlyGEO 媒体发稿派单】${m.brandName} · ${m.channelName}`;
  const snippet = (m.content || "").replace(/\s+/g, " ").slice(0, 260);
  const lines = [
    `品牌：${m.brandName}`,
    `目标渠道：${m.channelName}（${m.platform}）`,
    `参考报价：¥${m.priceYuan ?? 0}/篇`,
    `稿件标题：${m.title}`,
    m.targetPrompt ? `目标 AI 提问词：${m.targetPrompt}` : "",
    snippet ? `正文摘要：${snippet}${m.content.length > 260 ? "..." : ""}` : "",
  ].filter(Boolean);
  return {
    heading,
    lines,
    markdown: [
      `### ${heading}`,
      `- **品牌**：${m.brandName}`,
      `- **目标渠道**：${m.channelName}（${m.platform}）`,
      `- **报价**：¥${m.priceYuan ?? 0}/篇`,
      `- **标题**：${m.title}`,
      m.targetPrompt ? `- **目标提问词**：${m.targetPrompt}` : "",
      snippet ? `- **摘要**：${snippet}${m.content.length > 260 ? "..." : ""}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

async function dispatchOnce(params: {
  gateway: DistributionGateway;
  kind: "media" | "creator" | "test";
  mediaPayload?: MediaDispatchPayload;
  creatorPayload?: CreatorDispatchPayload;
}): Promise<GatewayDispatchResult> {
  const { gateway, kind, mediaPayload, creatorPayload } = params;
  const rawUrl = (gateway.endpointUrl || "").trim();
  if (!rawUrl) {
    return {
      ok: false,
      gatewayId: gateway.id,
      gatewayName: gateway.name,
      message: `网关「${gateway.name}」尚未填写接口 URL`,
    };
  }

  let parsedBase: URL;
  try {
    parsedBase = publicUrl(rawUrl);
  } catch (err) {
    return {
      ok: false,
      gatewayId: gateway.id,
      gatewayName: gateway.name,
      message: err instanceof Error ? err.message : "无效的接口地址",
    };
  }

  const extraHeaders = parseExtraHeaders(gateway.extraHeadersJson);

  try {
    // 1. WordPress REST API
    if (gateway.preset === "wordpress") {
      const normalizedOriginPath = parsedBase.toString().replace(/\/+$/, "");
      const postsEndpoint = normalizedOriginPath.includes("/wp-json/")
        ? normalizedOriginPath
        : `${normalizedOriginPath}/wp-json/wp/v2/posts`;
      const testEndpoint = normalizedOriginPath.includes("/wp-json/")
        ? normalizedOriginPath.replace(/\/posts(\?.*)?$/, "/users/me")
        : `${normalizedOriginPath}/wp-json/wp/v2/users/me`;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...extraHeaders,
      };
      if (gateway.apiKey?.trim() && gateway.apiSecret?.trim()) {
        const basic = Buffer.from(`${gateway.apiKey.trim()}:${gateway.apiSecret.trim()}`).toString(
          "base64"
        );
        headers.Authorization = `Basic ${basic}`;
      } else if (gateway.apiKey?.trim()) {
        headers.Authorization = `Bearer ${gateway.apiKey.trim()}`;
      }

      if (kind === "test") {
        const res = await outboundFetch(testEndpoint, {
          method: "GET",
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        });
        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `WordPress 鉴权测试失败 (${res.status}): ${text.slice(0, 140)}`,
          };
        }
        return {
          ok: true,
          gatewayId: gateway.id,
          gatewayName: gateway.name,
          httpStatus: res.status,
          message: `WordPress REST API 连通且鉴权通过 (${testEndpoint})`,
        };
      }

      if (!mediaPayload) {
        return {
          ok: false,
          gatewayId: gateway.id,
          gatewayName: gateway.name,
          message: "WordPress 网关仅支持媒体稿件直发",
        };
      }

      const res = await outboundFetch(postsEndpoint, {
        method: "POST",
        headers,
        redirect: "error",
        body: JSON.stringify({
          title: mediaPayload.title,
          content: markdownToSimpleHtml(mediaPayload.content),
          status: gateway.publishStatus || "publish",
        }),
        signal: AbortSignal.timeout(18000),
      });
      const text = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          gatewayId: gateway.id,
          gatewayName: gateway.name,
          httpStatus: res.status,
          message: `WordPress 发稿失败 (${res.status}): ${text.slice(0, 160)}`,
        };
      }
      const { publishedUrl, externalOrderId } = extractPublishedMeta(text);
      return {
        ok: true,
        gatewayId: gateway.id,
        gatewayName: gateway.name,
        httpStatus: res.status,
        publishedUrl,
        externalOrderId,
        message: publishedUrl
          ? `已直发至 ${gateway.name} 并自动回填文章链接`
          : `已成功提交至 ${gateway.name}（状态：${gateway.publishStatus || "publish"}）`,
      };
    }

    // 2. Ghost Admin API
    if (gateway.preset === "ghost") {
      if (!gateway.apiKey?.trim()) {
        return {
          ok: false,
          gatewayId: gateway.id,
          gatewayName: gateway.name,
          message: "请填写 Ghost Admin API Key（id:secret 格式）",
        };
      }
      const jwt = buildGhostJwt(gateway.apiKey);
      const base = parsedBase.toString().replace(/\/+$/, "");
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Ghost ${jwt}`,
        ...extraHeaders,
      };

      if (kind === "test") {
        const siteUrl = base.includes("/ghost/api/")
          ? base.replace(/\/posts\/?(\?.*)?$/, "/site/")
          : `${base}/ghost/api/admin/site/`;
        const res = await outboundFetch(siteUrl, {
          method: "GET",
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        });
        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `Ghost Admin API 测试失败 (${res.status}): ${text.slice(0, 140)}`,
          };
        }
        return {
          ok: true,
          gatewayId: gateway.id,
          gatewayName: gateway.name,
          httpStatus: res.status,
          message: `Ghost Admin API 连通且 JWT 签名鉴权通过`,
        };
      }

      if (!mediaPayload) {
        return {
          ok: false,
          gatewayId: gateway.id,
          gatewayName: gateway.name,
          message: "Ghost 网关仅支持媒体稿件直发",
        };
      }

      const postsUrl = base.includes("/ghost/api/")
        ? base
        : `${base}/ghost/api/admin/posts/?source=html`;
      const res = await outboundFetch(postsUrl, {
        method: "POST",
        headers,
        redirect: "error",
        body: JSON.stringify({
          posts: [
            {
              title: mediaPayload.title,
              html: markdownToSimpleHtml(mediaPayload.content),
              status: gateway.publishStatus === "draft" ? "draft" : "published",
            },
          ],
        }),
        signal: AbortSignal.timeout(18000),
      });
      const text = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          gatewayId: gateway.id,
          gatewayName: gateway.name,
          httpStatus: res.status,
          message: `Ghost 发稿失败 (${res.status}): ${text.slice(0, 160)}`,
        };
      }
      let publishedUrl = "";
      let externalOrderId = "";
      try {
        const parsed = JSON.parse(text) as { posts?: Array<{ url?: string; id?: string }> };
        publishedUrl = safeLink(parsed.posts?.[0]?.url)?.href || "";
        externalOrderId = parsed.posts?.[0]?.id || "";
      } catch {
        // fallback
      }
      return {
        ok: true,
        gatewayId: gateway.id,
        gatewayName: gateway.name,
        httpStatus: res.status,
        publishedUrl,
        externalOrderId,
        message: publishedUrl
          ? `已直发至 Ghost（${gateway.name}）并自动回填出稿链接`
          : `已成功发布至 Ghost（${gateway.name}）`,
      };
    }

    // 3. Feishu Bot / Automation Webhook
    if (gateway.preset === "feishu_webhook") {
      const summary = buildTextSummary(
        kind,
        kind === "creator" ? creatorPayload || null : mediaPayload || null,
        gateway.name
      );
      const bodyObj: Record<string, unknown> = {
        msg_type: "interactive",
        card: {
          header: {
            title: { tag: "plain_text", content: summary.heading },
            template: kind === "creator" ? "purple" : "blue",
          },
          elements: [
            {
              tag: "markdown",
              content: summary.lines.join("\n"),
            },
          ],
        },
      };
      if (gateway.apiSecret?.trim()) {
        const timestamp = Math.floor(Date.now() / 1000).toString();
        const stringToSign = `${timestamp}\n${gateway.apiSecret.trim()}`;
        const sign = crypto.createHmac("sha256", stringToSign).update("").digest("base64");
        bodyObj.timestamp = timestamp;
        bodyObj.sign = sign;
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...extraHeaders,
      };
      if (gateway.apiKey?.trim()) {
        headers.Authorization = `Bearer ${gateway.apiKey.trim()}`;
      }
      const res = await outboundFetch(parsedBase.toString(), {
        method: "POST",
        headers,
        redirect: "error",
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(12000),
      });
      const text = await res.text();
      let feishuCode = 0;
      try {
        const j = JSON.parse(text) as { code?: number; StatusCode?: number; msg?: string };
        feishuCode = j.code ?? j.StatusCode ?? 0;
        if (!res.ok || feishuCode !== 0) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `飞书推送失败 (${feishuCode || res.status}): ${j.msg || text.slice(0, 140)}`,
          };
        }
      } catch {
        if (!res.ok) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `飞书推送异常 (${res.status}): ${text.slice(0, 140)}`,
          };
        }
      }
      return {
        ok: true,
        gatewayId: gateway.id,
        gatewayName: gateway.name,
        httpStatus: res.status,
        message:
          kind === "test"
            ? `飞书测试卡片发送成功，请查看对应群聊`
            : `已推送卡片至飞书履约通道「${gateway.name}」`,
      };
    }

    // 4. WeCom Bot Webhook
    if (gateway.preset === "wecom_webhook") {
      const summary = buildTextSummary(
        kind,
        kind === "creator" ? creatorPayload || null : mediaPayload || null,
        gateway.name
      );
      const res = await outboundFetch(parsedBase.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...extraHeaders },
        redirect: "error",
        body: JSON.stringify({
          msgtype: "markdown",
          markdown: { content: summary.markdown },
        }),
        signal: AbortSignal.timeout(12000),
      });
      const text = await res.text();
      try {
        const j = JSON.parse(text) as { errcode?: number; errmsg?: string };
        if (!res.ok || (typeof j.errcode === "number" && j.errcode !== 0)) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `企业微信推送失败 (${j.errcode ?? res.status}): ${j.errmsg || text.slice(0, 140)}`,
          };
        }
      } catch {
        if (!res.ok) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `企业微信推送异常 (${res.status}): ${text.slice(0, 140)}`,
          };
        }
      }
      return {
        ok: true,
        gatewayId: gateway.id,
        gatewayName: gateway.name,
        httpStatus: res.status,
        message:
          kind === "test"
            ? `企业微信测试消息已发出，请查看对应群聊`
            : `已推送派单消息至企业微信「${gateway.name}」`,
      };
    }

    // 5. DingTalk Bot Webhook
    if (gateway.preset === "dingtalk_webhook") {
      const summary = buildTextSummary(
        kind,
        kind === "creator" ? creatorPayload || null : mediaPayload || null,
        gateway.name
      );
      const targetUrl = new URL(parsedBase.toString());
      if (gateway.apiSecret?.trim()) {
        const timestamp = Date.now().toString();
        const stringToSign = `${timestamp}\n${gateway.apiSecret.trim()}`;
        const sign = crypto
          .createHmac("sha256", gateway.apiSecret.trim())
          .update(stringToSign)
          .digest("base64");
        targetUrl.searchParams.set("timestamp", timestamp);
        targetUrl.searchParams.set("sign", sign);
      }
      const prefix = gateway.apiKey?.trim() ? `[${gateway.apiKey.trim()}] ` : "";
      const res = await outboundFetch(targetUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...extraHeaders },
        redirect: "error",
        body: JSON.stringify({
          msgtype: "markdown",
          markdown: {
            title: `${prefix}${summary.heading}`,
            text: `${prefix}${summary.markdown}`,
          },
        }),
        signal: AbortSignal.timeout(12000),
      });
      const text = await res.text();
      try {
        const j = JSON.parse(text) as { errcode?: number; errmsg?: string };
        if (!res.ok || (typeof j.errcode === "number" && j.errcode !== 0)) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `钉钉推送失败 (${j.errcode ?? res.status}): ${j.errmsg || text.slice(0, 140)}`,
          };
        }
      } catch {
        if (!res.ok) {
          return {
            ok: false,
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            httpStatus: res.status,
            message: `钉钉推送异常 (${res.status}): ${text.slice(0, 140)}`,
          };
        }
      }
      return {
        ok: true,
        gatewayId: gateway.id,
        gatewayName: gateway.name,
        httpStatus: res.status,
        message:
          kind === "test"
            ? `钉钉测试消息已发出，请查看对应群聊`
            : `已推送派单消息至钉钉「${gateway.name}」`,
      };
    }

    // 6. Generic / CN PR API / Global PR API / Custom Webhook
    const bodyPayload: Record<string, unknown> =
      kind === "test"
        ? {
            source: "FlyGEO",
            event: "gateway.ping",
            gatewayId: gateway.id,
            gatewayName: gateway.name,
            preset: gateway.preset,
            sentAt: new Date().toISOString(),
          }
        : kind === "creator" && creatorPayload
          ? {
              source: "FlyGEO",
              event: "creator.inquiry",
              gatewayId: gateway.id,
              gatewayName: gateway.name,
              brandName: creatorPayload.brandName,
              creatorName: creatorPayload.creatorName,
              platform: creatorPayload.platform,
              budgetYuan: creatorPayload.budgetYuan,
              brief: creatorPayload.brief,
              isCustomScout: Boolean(creatorPayload.isCustomScout),
              submittedAt: new Date().toISOString(),
            }
          : {
              source: "FlyGEO",
              event: "media.publish",
              gatewayId: gateway.id,
              gatewayName: gateway.name,
              preset: gateway.preset,
              brandName: mediaPayload?.brandName || "",
              channelId: mediaPayload?.channelId || "",
              channelName: mediaPayload?.channelName || "",
              platform: mediaPayload?.platform || "",
              priceYuan: mediaPayload?.priceYuan ?? 0,
              title: mediaPayload?.title || "",
              content: mediaPayload?.content || "",
              targetPrompt: mediaPayload?.targetPrompt || "",
              submittedAt: new Date().toISOString(),
            };

    const rawBody = JSON.stringify(bodyPayload);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...extraHeaders,
    };

    if (gateway.authMode === "bearer" && gateway.apiKey?.trim()) {
      headers.Authorization = `Bearer ${gateway.apiKey.trim()}`;
    } else if (gateway.authMode === "api_key_header" && gateway.apiKey?.trim()) {
      const hName = (gateway.authHeaderName || "X-API-Key").trim() || "X-API-Key";
      headers[hName] = gateway.apiKey.trim();
    } else if (gateway.authMode === "basic" && gateway.apiKey?.trim()) {
      const basic = Buffer.from(
        `${gateway.apiKey.trim()}:${(gateway.apiSecret || "").trim()}`
      ).toString("base64");
      headers.Authorization = `Basic ${basic}`;
    } else if (gateway.authMode === "hmac_sign") {
      const ts = Math.floor(Date.now() / 1000).toString();
      if (gateway.apiKey?.trim()) {
        headers["X-FlyGEO-AppKey"] = gateway.apiKey.trim();
      }
      headers["X-FlyGEO-Timestamp"] = ts;
      if (gateway.apiSecret?.trim()) {
        const sig = crypto
          .createHmac("sha256", gateway.apiSecret.trim())
          .update(`${ts}.${rawBody}`)
          .digest("hex");
        headers["X-FlyGEO-Signature"] = sig;
      }
    }

    const res = await outboundFetch(parsedBase.toString(), {
      method: "POST",
      headers,
      redirect: "error",
      body: rawBody,
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        gatewayId: gateway.id,
        gatewayName: gateway.name,
        httpStatus: res.status,
        message: `网关「${gateway.name}」返回异常 (${res.status}): ${text.slice(0, 160)}`,
      };
    }

    const { publishedUrl, externalOrderId } = extractPublishedMeta(text);
    return {
      ok: true,
      gatewayId: gateway.id,
      gatewayName: gateway.name,
      httpStatus: res.status,
      publishedUrl: publishedUrl || undefined,
      externalOrderId: externalOrderId || undefined,
      message:
        kind === "test"
          ? `接口连通测试成功 (HTTP ${res.status})`
          : publishedUrl
            ? `已推送至「${gateway.name}」并自动回填出稿链接`
            : `已成功推单至「${gateway.name}」${externalOrderId ? `（外部单号：${externalOrderId}）` : "，等待出稿回调"}`,
    };
  } catch (err) {
    return {
      ok: false,
      gatewayId: gateway.id,
      gatewayName: gateway.name,
      message: `网关「${gateway.name}」调用失败：${err instanceof Error ? err.message : "网络异常"}`,
    };
  }
}

export async function dispatchToGateway(params: {
  gateway: DistributionGateway;
  kind: "media" | "creator" | "test";
  mediaPayload?: MediaDispatchPayload;
  creatorPayload?: CreatorDispatchPayload;
  maxRetries?: number;
}): Promise<GatewayDispatchResult> {
  const maxRetries = params.kind === "test" ? 0 : Math.min(3, Math.max(0, params.maxRetries ?? 2));
  let attempt = 0;
  let lastResult!: GatewayDispatchResult;
  while (attempt <= maxRetries) {
    attempt++;
    lastResult = await dispatchOnce(params);
    if (lastResult.ok) return { ...lastResult, attempts: attempt };
    // Never retry deterministic 4xx client/auth errors (except 429 rate limit).
    const status = lastResult.httpStatus;
    const retryable = status === undefined || status === 429 || status >= 500;
    if (!retryable || attempt > maxRetries) {
      return { ...lastResult, attempts: attempt };
    }
    const backoffMs = Math.min(2000, 250 * 2 ** (attempt - 1));
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
  }
  return { ...lastResult, attempts: attempt };
}
