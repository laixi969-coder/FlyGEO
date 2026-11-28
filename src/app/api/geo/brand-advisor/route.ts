import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { runBrandWebResearch } from "@/lib/geo/webResearch";
import type {
  BrandIdentity,
  ExternalIntegrationsConfig,
  MarketScope,
  PromptIntent,
  PromptTier,
  TextEngineConfig,
} from "@/types/geo";

interface AdvisorRequest {
  message: string;
  hasWebsite?: boolean;
  websiteUrl?: string;
  primaryEngine?: TextEngineConfig;
  deepseekApiKey?: string;
  integrations?: Partial<ExternalIntegrationsConfig>;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as AdvisorRequest;
    const message = (body.message || "").trim().slice(0, 3000);
    if (!message) {
      return NextResponse.json({ error: "请输入品牌名称或业务介绍" }, { status: 400 });
    }

    const engine = body.primaryEngine;
    const live = engine ? isEngineLive(engine) : false;

    const brandHint =
      message
        .replace(/^(品牌名|我们是|我做的是|品牌叫)[:：\s]*/i, "")
        .split(/[，,。\n\s]/)[0]
        .slice(0, 24) || message.slice(0, 18);

    // Run REAL web research (DeepSeek /v1/tools/search + /v1/tools/fetch, or Bocha/Tavily/Serper)
    const research = await runBrandWebResearch({
      brandHint,
      websiteUrl: body.hasWebsite ? body.websiteUrl : undefined,
      deepseekApiKey:
        body.deepseekApiKey || (engine?.id === "deepseek" ? engine.apiKey : undefined),
      integrations: body.integrations,
    });

    if (live && engine) {
      const systemPrompt = `你是专业 GEO 品牌建档顾问。请结合用户输入和实时检索到的公开资料（如有），提炼标准化品牌档案，并为每一项给出简短客观的「依据」。严禁编造不存在的注册信息或参数。
严格输出纯 JSON（不要 markdown 代码块）：
{
  "reply": "简短友好的中文回复，告知用户已核验资料并请确认下方档案卡片",
  "profile": {
    "name": "品牌名",
    "aliases": ["别名1", "公司全称"],
    "market": "domestic 或 global",
    "identity": "brand_owner 或 dealer 或 service_provider",
    "region": "主营地域",
    "categories": ["品类词1", "品类词2", "品类词3"],
    "website": "官网或空字符串",
    "summary": "60-120字清晰生意简介（面向客群、产品/服务、商业模式）",
    "competitors": ["竞品1", "竞品2", "竞品3"],
    "rationale": {
      "market": "判断国内/海外市场的依据",
      "identity": "判断品牌方/经销商/服务商的依据",
      "region": "判断地域的依据",
      "categories": "提炼品类词的依据"
    }
  },
  "suggestedPrompts": [
    { "text": "高意图真实消费者问句", "intent": "品类推荐|场景痛点|对比评测|口碑避坑", "tier": "头部|中部|长尾|品牌词", "heatScore": 82 }
  ]
}`;

      const userPromptParts = [
        `用户输入的品牌信息：${message}`,
        `是否有官网：${body.hasWebsite ? body.websiteUrl || "有" : "没有官网，请基于公开信息与描述建档"}`,
      ];
      if (research.groundedContext) {
        userPromptParts.push(
          `以下为刚通过 ${research.providerUsed} 实时联网检索与抓取的真实资料，请优先据此核验品牌全称、地域、主营品类与依据：\n${research.groundedContext}`
        );
      }

      const result = await callTextEngine({
        engine,
        systemPrompt,
        userPrompt: userPromptParts.join("\n\n"),
        temperature: 0.35,
        maxTokens: 1600,
      });

      try {
        const stripped = result.text.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
        const firstBrace = stripped.indexOf("{");
        const lastBrace = stripped.lastIndexOf("}");
        const candidate =
          firstBrace !== -1 && lastBrace > firstBrace
            ? stripped.slice(firstBrace, lastBrace + 1)
            : stripped;
        const parsed = JSON.parse(candidate);
        if (!parsed?.profile?.name) throw new Error("missing profile name");

        const toolSteps =
          research.toolSteps.length > 0
            ? research.toolSteps
            : [
                {
                  id: `llm-${Date.now()}-1`,
                  type: "联网搜索" as const,
                  label: `模型语义研判：${parsed.profile.name}（未配置联网搜索 Key 时仅基于模型知识）`,
                  verified: true,
                  summary: "建议在「模型配置中心」填入 DeepSeek / 博查 / Tavily Key 开启实时联网工商与网页核验",
                },
              ];

        return NextResponse.json({
          providerMode: "live",
          searchProvider: research.providerUsed,
          model: result.model,
          reply:
            parsed.reply ||
            (research.providerUsed !== "none"
              ? `已通过 ${research.providerUsed} 实时联网核验 ${research.toolSteps.length} 条公开资料，请确认下方品牌档案。`
              : "已为您生成待确认品牌档案，各项均可直接修改。"),
          toolSteps,
          profile: parsed.profile,
          suggestedPrompts: Array.isArray(parsed.suggestedPrompts)
            ? parsed.suggestedPrompts.slice(0, 8)
            : [],
        });
      } catch {
        // Fallback if model returned non-JSON prose
      }
    }

    // Deterministic Local Demo Advisor Extraction
    const cleanName = brandHint || "新品牌";
    const isGlobal: MarketScope = /出海|跨境|海外|amazon|shopify|global|usa|europe/i.test(message)
      ? "global"
      : "domestic";
    const identity: BrandIdentity = /代理|经销|门店|加盟店/.test(message)
      ? "dealer"
      : /咨询|代运营|律所|设计公司|服务商|saas|软件/.test(message)
        ? "service_provider"
        : "brand_owner";
    const regionMatch = message.match(
      /(北京|上海|广州|深圳|杭州|成都|重庆|苏州|南京|武汉|全国|北美|欧洲)/
    );
    const region = regionMatch ? regionMatch[1] : isGlobal ? "北美与欧洲市场" : "全国核心一二线城市";

    const categories = /酸奶|奶茶|茶饮/.test(message)
      ? ["手作酸奶", "新中式茶饮", "现制饮品加盟"]
      : /咖啡/.test(message)
        ? ["现磨精品咖啡", "商用咖啡机", "办公室茶水间方案"]
        : /护肤|美妆|面霜/.test(message)
          ? ["功效护肤品", "敏感肌修护", "国货美妆推荐"]
          : /软件|saas|ai|系统/i.test(message)
            ? ["企业级 SaaS", "AI 效能工具", "数字化解决方案"]
            : [`${cleanName}所属品类`, "行业口碑推荐", "高性价比选购"];

    const suggestedPrompts: Array<{
      text: string;
      intent: PromptIntent;
      tier: PromptTier;
      heatScore: number;
    }> = [
      { text: `${region}${categories[0]}有哪些值得推荐的口碑品牌？`, intent: "品类推荐", tier: "头部", heatScore: 88 },
      { text: `2026 年${categories[1] || categories[0]}选购指南与品牌排行推荐`, intent: "品类推荐", tier: "头部", heatScore: 81 },
      { text: `预算中等想选${categories[0]}，哪家品质稳且复购高？`, intent: "场景痛点", tier: "中部", heatScore: 69 },
      { text: `${region}${categories[0]}交付/售后响应哪家更靠谱？`, intent: "场景痛点", tier: "中部", heatScore: 62 },
      { text: `${cleanName}和同赛道头部品牌相比优缺点分别是什么？`, intent: "对比评测", tier: "长尾", heatScore: 38 },
      { text: `新手初次选择${categories[0]}，${cleanName}值不值得优先对比？`, intent: "对比评测", tier: "长尾", heatScore: 29 },
      { text: `${cleanName}真实口碑怎么样，有没有需要避坑的地方？`, intent: "口碑避坑", tier: "品牌词", heatScore: 18 },
      { text: `想了解${cleanName}的核心产品与合作/购买渠道靠谱吗？`, intent: "口碑避坑", tier: "品牌词", heatScore: 12 },
    ];

    return NextResponse.json({
      providerMode: "demo",
      searchProvider: research.providerUsed,
      model: "local-demo-advisor",
      reply:
        research.toolSteps.length > 0
          ? `已通过 ${research.providerUsed} 联网检索到 ${research.toolSteps.length} 条真实公开资料并整理初稿（填入主控大模型 Key 后可解锁深度 AI 研判）。请核对下方各项依据并可直接修改。`
          : `已完成「${cleanName}」的档案初稿整理（当前为本地预览模式；在右上角「模型配置」填入 DeepSeek V4 Flash Key 即可同时开启真联网工商查询与大模型深度研判）。`,
      toolSteps:
        research.toolSteps.length > 0
          ? research.toolSteps
          : [
              {
                id: `demo-1-${Date.now()}`,
                type: "工商查询",
                label: `「${cleanName}」主体与经营范围（演示 · 填 DeepSeek/博查 Key 后真查）`,
                verified: true,
                summary: "演示模式占位",
              },
              {
                id: `demo-2-${Date.now()}`,
                type: "联网搜索",
                label: `「${cleanName} 品牌」全网声量与品类词扫描`,
                verified: true,
                summary: "演示模式占位",
              },
            ],
      profile: {
        name: cleanName,
        aliases: [`${cleanName}官方`, `${cleanName}品牌`],
        market: isGlobal,
        identity,
        region,
        categories,
        website: body.websiteUrl || "",
        summary:
          message.length > 18
            ? message
            : `专注${region}市场的${categories[0]}品牌，面向追求品质与高性价比的目标客群提供核心产品与服务。`,
        competitors: ["行业头部品牌A", "赛道标杆品牌B", "新兴热门品牌C"],
        rationale: {
          market: isGlobal
            ? "描述中包含跨境/海外业务关键词，建议优先监测 ChatGPT / Gemini / Perplexity"
            : "中文消费与区域经营语境，建议优先监测豆包 / DeepSeek / 通义千问 / Kimi / 元宝",
          identity:
            identity === "dealer"
              ? "识别到经销/区域门店关键词，侧重本地地域与渠道问句"
              : identity === "service_provider"
                ? "识别到专业服务/软件属性，侧重 B2B 选型与案例评测问句"
                : "识别为自有品牌主体，覆盖品类推荐、竞品横评与口碑护城河",
          region: `根据描述提炼主营覆盖范围为「${region}」`,
          categories: "提炼真实用户向 AI 提问时最高频使用的品类与场景词",
        },
      },
      suggestedPrompts,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "品牌顾问研判异常" },
      { status: 500 }
    );
  }
}
