import { NextResponse } from "next/server";
import { assertSafeLlmUrl } from "@/lib/llm/adapter";

const ALLOWED_WEBHOOK_HOSTS = [
  "qyapi.weixin.qq.com",
  "oapi.dingtalk.com",
  "open.feishu.cn",
  "open.larksuite.com",
];

export async function POST(req: Request) {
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

    const parsed = assertSafeLlmUrl(rawUrl);
    if (parsed.protocol !== "https:" || !ALLOWED_WEBHOOK_HOSTS.includes(parsed.hostname.toLowerCase())) {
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

    const res = await fetch(parsed.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json(
        { ok: false, message: `Webhook 推送失败 (${res.status}): ${errText.slice(0, 160)}` },
        { status: 200 }
      );
    }

    return NextResponse.json({ ok: true, message: "测试告警已成功推送至群机器人" });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Webhook 请求异常" },
      { status: 500 }
    );
  }
}
