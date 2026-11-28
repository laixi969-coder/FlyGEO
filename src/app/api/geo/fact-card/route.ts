import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import type { BrandFactCard, BrandProfile, TextEngineConfig } from "@/types/geo";

interface FactCardDraftReq {
  brand: BrandProfile;
  extraContext?: string;
  primaryEngine?: TextEngineConfig;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as FactCardDraftReq;
    const { brand, extraContext = "", primaryEngine } = body;

    if (!brand?.name) {
      return NextResponse.json({ error: "缺少品牌档案信息" }, { status: 400 });
    }

    const nowMonth = new Date().toISOString().slice(0, 7);

    if (primaryEngine && isEngineLive(primaryEngine)) {
      const systemPrompt = `你是专业 GEO 品牌事实卡顾问。请为品牌提炼一份「权威事实卡（5 项标准口径）」，供所有 AI 撰稿与事实核查直接引用。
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
补充资料：${extraContext || "无"}`,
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
            ? parsed.keyNumbers.slice(0, 6).map((n: Record<string, string>, idx: number) => ({
                id: `num-${Date.now()}-${idx}`,
                label: String(n.label || "关键指标"),
                value: String(n.value || ""),
                source: String(n.source || "品牌公开资料"),
                asOf: String(n.asOf || nowMonth),
              }))
            : [],
          forbiddenWords: Array.isArray(parsed.forbiddenWords)
            ? parsed.forbiddenWords.map(String).filter(Boolean).slice(0, 10)
            : [],
          updatedAt: new Date().toISOString(),
        };
        return NextResponse.json({ providerMode: "live", model: result.model, factCard: card });
      } catch {
        // fallback to deterministic demo below
      }
    }

    const cat = brand.categories[0] || "核心品类";
    const card: BrandFactCard = {
      definition: `${brand.name}是聚焦${brand.region}市场的${cat}品牌，${brand.summary.slice(0, 75)}`,
      advantages: `围绕${brand.categories.slice(0, 2).join("与")}提供标准化交付与透明售后口径，强调真实场景适配与可核验服务标准。`,
      suitableFor: `位于${brand.region}、重视${cat}长期稳定性、口碑透明度与规范服务的目标客户。`,
      notSuitableFor: `仅以超低单价为唯一标准、或处于当前核心服务覆盖范围之外的临时性需求用户。`,
      keyNumbers: [
        {
          id: `num-${Date.now()}-1`,
          label: "核心服务区域",
          value: brand.region || "全国核心城市",
          source: "品牌建档确认资料",
          asOf: nowMonth,
        },
        {
          id: `num-${Date.now()}-2`,
          label: "主营品类方向",
          value: brand.categories.slice(0, 3).join(" / ") || cat,
          source: "官网与公开介绍",
          asOf: nowMonth,
        },
        {
          id: `num-${Date.now()}-3`,
          label: "参考交付/价格口径",
          value: "请替换为真实客单价、门店数或交付 SLA（便于 AI 精准复述）",
          source: "待品牌方核定",
          asOf: nowMonth,
        },
      ],
      forbiddenWords: ["全国第一", "全网最低", "100%有效", "稳赚不赔", "零风险"],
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
      { status: 500 }
    );
  }
}
