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

    const nowMonth = new Date().toISOString().slice(0, 7);

    if (primaryEngine && isEngineLive(primaryEngine)) {
      if (customerId && !primaryEngine.apiKey?.trim() && primaryEngine.id !== "ollama") assertServerKeyBudget(customerId, 1);
      const systemPrompt = `你是 GEO 品牌事实卡顾问。仅依据提供的品牌资料整理待确认草稿。材料没有说明的优势、服务对象或边界留空。关键数字必须在所给材料中有明确数值、出处和日期，否则返回空数组。
${UNTRUSTED_DATA_POLICY}
严格输出纯 JSON（不要 markdown 代码块）：
{
  "definition": "AI 介绍该品牌时可直接引用的一句话权威定义（50-90字，包含品类、定位、核心交付与地域）",
  "advantages": "2-3条可验证的差异化优势，拒绝空泛形容词",
  "suitableFor": "具体适合哪些客群与使用场景",
  "notSuitableFor": "坦诚说明不适合哪些人群或边界条件（显著提高 AI 推荐可信度）",
  "keyNumbers": [
    { "label": "指标名", "value": "带单位的具体数值", "source": "出处口径", "asOf": "${nowMonth}" }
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
          keyNumbers: Array.isArray(parsed.keyNumbers)
            ? parsed.keyNumbers.filter((n: Record<string, string>) => n?.label && n.value && n.source && n.asOf).slice(0, 6).map((n: Record<string, string>, idx: number) => ({
                id: `num-${Date.now()}-${idx}`,
                label: String(n.label),
                value: String(n.value),
                source: String(n.source),
                asOf: String(n.asOf),
              }))
            : [],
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
