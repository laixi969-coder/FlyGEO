import { workspacePost } from "@/lib/server/workspaceRoute";
import { BusinessError } from "@/lib/business/database";
import { assertServerKeyBudget } from "@/lib/business/entitlements";
import { NextResponse } from "next/server";
import { runBrandWebResearch } from "@/lib/geo/webResearch";
import type { ExternalIntegrationsConfig } from "@/types/geo";

interface KeywordRadarReq {
  brandName: string;
  keyword: string;
  pool: "neutral" | "negative" | "event";
  deepseekApiKey?: string;
  integrations?: Partial<ExternalIntegrationsConfig>;
}

async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as KeywordRadarReq;
    const brandName = (body.brandName || "").trim();
    const keyword = (body.keyword || "").trim();
    if (!brandName || !keyword) {
      return NextResponse.json({ error: "缺少品牌名或扫描关键词" }, { status: 400 });
    }
    const hasClientKey = Boolean(
      body.deepseekApiKey?.trim() ||
        body.integrations?.bochaApiKey?.trim() ||
        body.integrations?.tavilyApiKey?.trim() ||
        body.integrations?.serperApiKey?.trim(),
    );
    if (customerId && !hasClientKey) assertServerKeyBudget(customerId, 1);

    const research = await runBrandWebResearch({
      brandHint: `${brandName} ${keyword}`,
      deepseekApiKey: body.deepseekApiKey,
      integrations: body.integrations,
    });

    const hits = research.toolSteps.map((s) => ({
      title: s.label,
      domain: s.domain || "",
      url: s.url || "",
      summary: s.summary,
      layer: s.type === "工商查询" ? "搜索层" : s.type === "读取网页" ? "下钻层" : "热榜/搜索层",
    }));

    return NextResponse.json({
      providerUsed: research.providerUsed,
      mode: research.providerUsed !== "none" ? "live" : "demo",
      hits:
        hits.length > 0
          ? hits
          : [
              {
                title: `「${brandName} ${keyword}」全网讨论扫描（本地演示）`,
                domain: "zhihu.com",
                url: "",
                summary:
                  "在右上角「模型配置」填入 DeepSeek V4 Flash Key（原生支持 /v1/tools/search）或博查/Tavily Key 后，将实时拉取真实全网讨论与风险线索。",
                layer: "搜索层",
              },
            ],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "关键词雷达扫描失败" },
      { status: err instanceof BusinessError ? err.status : 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
