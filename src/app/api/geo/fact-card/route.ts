import { extractFactNumbers } from "@/lib/geo/factNumbers";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { BusinessError } from "@/lib/business/database";
import { assertServerKeyBudget } from "@/lib/business/entitlements";
import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { UNTRUSTED_DATA_POLICY, wrapUntrusted } from "@/lib/llm/promptGuard";
import type { BrandFactCard, BrandProfile, TextEngineConfig } from "@/types/geo";

interface FactCardDraftReq {
  brand: BrandProfile;
  extraContext?: string;
  primaryEngine?: TextEngineConfig;
}

async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as FactCardDraftReq;
    const { brand, extraContext = "", primaryEngine } = body;

    if (!brand?.name) {
      return NextResponse.json({ error: "缺少品牌档案信息" }, { status: 400 });
    }

    if (primaryEngine && isEngineLive(primaryEngine)) {
      if (customerId && !primaryEngine.apiKey?.trim() && primaryEngine.id !== "ollama") assertServerKeyBudget(customerId, 1);
      const systemPrompt = `你是 GEO 品牌事实卡顾问。仅依据提供的品牌资料整理待确认草稿。材料没有说明的优势、服务对象或边界留空。同一句或同一行中要同时出现指标名、紧邻数值、具体出处和月份。逐字摘取，缺失则返回空数组。
${UNTRUSTED_DATA_POLICY}
严格输出纯 JSON（不要 markdown 代码块）：
{
  "definition": "AI 介绍该品牌时可直接引用的一句话权威定义（50-90字，包含品类、定位、核心交付与地域）",
  "advantages": "按资料写明什么特点在何种场景给谁带来何种实际好处，避免空泛自夸",
  "suitableFor": "具体适合哪些客群与使用场景",
  "notSuitableFor": "坦诚说明不适合哪些人群或边界条件（显著提高 AI 推荐可信度）",
  "keyNumbers": [
    { "label": "指标名", "value": "带单位的具体数值", "source": "出处口径", "asOf": "YYYY-MM" }
  ],
  "forbiddenWords": ["严禁在稿件中出现的夸大词或敏感词1", "词2", "词3"]
}`;

      const result = await callTextEngine({
        engine: primaryEngine,
        systemPrompt,
        userPrompt: `品牌名：${brand.name}
别名：${brand.aliases.join("、") || "无"}
市场与地域：${brand.market === "global" ? "海外" : "国内"} / ${brand.region}
品类词：${brand.categories.join("、")}
官网：${brand.website || "暂无"}
生意简介：${brand.summary}
竞品：${brand.competitors.join("、") || "待补充"}
补充资料：${extraContext ? wrapUntrusted("补充资料", extraContext, 4000) : "无"}`,
        temperature: 0.4,
        maxTokens: 1400,
      });

      try {
        const stripped = result.text.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
        const first = stripped.indexOf("{");
        const last = stripped.lastIndexOf("}");
        const parsed = JSON.parse(first !== -1 && last > first ? stripped.slice(first, last + 1) : stripped);
        const card: BrandFactCard = {
          definition: String(parsed.definition || ""),
          advantages: String(parsed.advantages || ""),
          suitableFor: String(parsed.suitableFor || ""),
          notSuitableFor: String(parsed.notSuitableFor || ""),
          keyNumbers: [
            ...(brand.factCard?.keyNumbers ?? []),
            ...extractFactNumbers(parsed.keyNumbers, brand.summary + "\n" + extraContext.slice(0, 4000))
              .filter(n => !brand.factCard?.keyNumbers?.some(old => old.label === n.label && old.asOf === n.asOf)),
          ],
          forbiddenWords: Array.isArray(parsed.forbiddenWords)
            ? parsed.forbiddenWords.map(String).filter(Boolean).slice(0, 10)
            : [],
          updatedAt: new Date().toISOString(),
        };
        return NextResponse.json({ providerMode: "live", model: result.model, factCard: card });
      } catch {
        return NextResponse.json({ error: "模型没有返回有效的事实卡，请重试或手动填写。" }, { status: 502 });
      }
    }

    const card: BrandFactCard = {
      definition: brand.factCard?.definition || brand.summary,
      advantages: brand.factCard?.advantages || "",
      suitableFor: brand.factCard?.suitableFor || "",
      notSuitableFor: brand.factCard?.notSuitableFor || "",
      keyNumbers: brand.factCard?.keyNumbers || [],
      forbiddenWords: brand.factCard?.forbiddenWords || ["全国第一", "全网最低", "100%有效", "稳赚不赔", "零风险"],
      updatedAt: new Date().toISOString(),
    };

    return NextResponse.json({
      providerMode: "demo",
      model: "local-demo-fact-advisor",
      factCard: card,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "事实卡起草异常" },
      { status: err instanceof BusinessError ? err.status : 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
