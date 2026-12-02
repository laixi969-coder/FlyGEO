import { workspacePost } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import { DestinationError, outboundFetch, publicUrl } from "@/lib/server/outbound";

const ALLOWED_WEBHOOK_HOSTS = [
  "qyapi.weixin.qq.com",
  "oapi.dingtalk.com",
  "open.feishu.cn",
  "open.larksuite.com",
];

async function handlePost(req: Request) {
  try {
    const body = (await req.json()) as {
      provider: "wecom" | "dingtalk" | "feishu";
      url: string;
      brandName: string;
      message?: string;
    };

    const rawUrl = (body.url || "").trim();
    if (!rawUrl) {
      return NextResponse.json({ ok: false, message: "请输入群机器人 Webhook 地址" }, { status: 400 });
    }

    const parsed = publicUrl(rawUrl);
    if (parsed.protocol !== "https:" || !ALLOWED_WEBHOOK_HOSTS.includes(parsed.host)) {
      return NextResponse.json(
        {
          ok: false,
          message: "安全限制：仅支持企业微信 (qyapi.weixin.qq.com)、钉钉 (oapi.dingtalk.com) 与飞书 (open.feishu.cn) 官方 HTTPS Webhook",
        },
        { status: 400 }
      );
    }

    const text =
      body.message ||
      `[FlyGEO 风险预警连通测试] 品牌「${body.brandName || "未命名"}」已成功绑定群机器人告警，后续监测到高风险负面口碑或 AI 排名大幅下滑时将实时推送。`;

    const payload =
      body.provider === "feishu"
        ? { msg_type: "text", content: { text } }
        : { msgtype: "text", text: { content: text } };

    const res = await outboundFetch(parsed.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });

    const respText = await res.text();
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, message: `Webhook 推送失败 (${res.status}): ${respText.slice(0, 160)}` },
        { status: 200 }
      );
    }

    // WeCom / DingTalk / Feishu return HTTP 200 with non-zero errcode/code on auth/keyword rejection
    try {
      const respJson = JSON.parse(respText) as Record<string, unknown>;
      const errCode =
        typeof respJson.errcode === "number"
          ? respJson.errcode
          : typeof respJson.code === "number"
            ? respJson.code
            : typeof respJson.StatusCode === "number"
              ? respJson.StatusCode
              : 0;
      if (errCode !== 0) {
        const errMsg = String(respJson.errmsg || respJson.msg || respJson.StatusMessage || "平台拒绝了该消息");
        return NextResponse.json(
          { ok: false, message: `Webhook 被平台拒绝 (code ${errCode}): ${errMsg.slice(0, 160)}` },
          { status: 200 }
        );
      }
    } catch {
      // Non-JSON 200 response — treat as accepted
    }

    return NextResponse.json({ ok: true, message: "测试告警已成功推送至群机器人" });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Webhook 请求异常" },
      { status: err instanceof DestinationError ? 400 : 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
