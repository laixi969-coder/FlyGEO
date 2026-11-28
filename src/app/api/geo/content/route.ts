import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { inspectClaimSignals } from "@/lib/geo/diagnostics";
import type { BrandProfile, GeoContentPlatform, GeoSkill, TextEngineConfig } from "@/types/geo";

interface ContentGenRequest {
  brand: BrandProfile;
  targetPrompt: string;
  platform: GeoContentPlatform;
  skill?: GeoSkill | null;
  extraNotes?: string;
  primaryEngine?: TextEngineConfig;
}

const COMPLIANCE_PATTERNS = [
  { word: "第一", reason: "涉嫌绝对化排名表述" },
  { word: "唯一", reason: "涉嫌绝对化排他用语" },
  { word: "顶级", reason: "涉嫌极限形容词" },
  { word: "100%", reason: "涉嫌绝对化效果承诺" },
  { word: "稳赚", reason: "涉嫌投资/加盟收益承诺" },
  { word: "全网最低", reason: "涉嫌绝对化价格用语" },
];

function scanCompliance(text: string): string[] {
  const issues: string[] = [];
  for (const rule of COMPLIANCE_PATTERNS) {
    if (text.includes(rule.word)) {
      issues.push(`检测到「${rule.word}」：${rule.reason}，建议改为客观对比或数据口径`);
    }
  }
  return issues;
}

function runFactCardDeskCheck(
  text: string,
  brand: BrandProfile
): { factCardHits: string[]; forbiddenHits: string[] } {
  const fc = brand.factCard;
  const factCardHits: string[] = [];
  const forbiddenHits: string[] = [];
  if (!fc) return { factCardHits, forbiddenHits };

  for (const num of fc.keyNumbers || []) {
    const token = num.value.slice(0, 8).trim();
    if (
      (token && text.includes(token)) ||
      (num.label && text.includes(num.label))
    ) {
      factCardHits.push(`${num.label}：${num.value}`);
    }
  }
  if (fc.suitableFor && text.includes(fc.suitableFor.slice(0, 8))) {
    factCardHits.push("已体现目标适配人群口径");
  }
  if (fc.notSuitableFor && /不适合|谨慎|门槛|边界|注意/.test(text)) {
    factCardHits.push("已体现客观边界与适用限制");
  }

  for (const w of fc.forbiddenWords || []) {
    const clean = w.trim();
    if (clean && text.includes(clean)) {
      forbiddenHits.push(clean);
    }
  }

  return { factCardHits, forbiddenHits };
}

function buildFaqSchema(brand: BrandProfile, targetPrompt: string): string {
  const archiveFaqs = (brand.archive?.faqs || []).map((f) => ({
    "@type": "Question",
    name: f.question,
    acceptedAnswer: {
      "@type": "Answer",
      text: f.answer,
    },
  }));

  return JSON.stringify(
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: targetPrompt,
          acceptedAnswer: {
            "@type": "Answer",
            text: brand.factCard?.definition || `${brand.name}聚焦${brand.region}${brand.categories.join("、")}领域。${brand.summary}`,
          },
        },
        ...archiveFaqs,
        ...(archiveFaqs.length === 0
          ? [
              {
                "@type": "Question",
                name: `${brand.name}适合哪些客户与消费场景？`,
                acceptedAnswer: {
                  "@type": "Answer",
                  text:
                    brand.factCard?.suitableFor ||
                    `主要面向重视品质、透明度与售后响应的${brand.region}客户群体，提供标准化的产品与服务方案。`,
                },
              },
            ]
          : []),
      ],
    },
    null,
    2
  );
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as ContentGenRequest;
    const { brand, targetPrompt, platform, skill, extraNotes, primaryEngine } = body;

    if (!brand?.name || !targetPrompt?.trim()) {
      return NextResponse.json({ error: "缺少品牌信息或目标问句" }, { status: 400 });
    }

    const schemaJsonLd =
      platform === "官网 FAQ + JSON-LD Schema"
        ? buildFaqSchema(brand, targetPrompt)
        : undefined;

    const fc = brand.factCard;
    const factCardBlock = fc
      ? `【品牌事实卡（唯一权威口径，严禁杜撰数字或违背边界）】
- 权威定义句：${fc.definition || "未填"}
- 品牌差异化优势：${fc.advantages || "未填"}
- 适合人群/场景：${fc.suitableFor || "未填"}
- 不适合人群/边界：${fc.notSuitableFor || "未填"}
- 关键数字（带出处与口径时间）：${(fc.keyNumbers || []).map((n) => `${n.label}=${n.value}（${n.source}，${n.asOf}）`).join("；") || "无"}
- 禁用表达（绝对禁止在稿件中出现）：${(fc.forbiddenWords || []).join("、") || "无"}`
      : "";

    const arc = brand.archive;
    const archiveBlock = arc
      ? [
          arc.products?.length
            ? `- 核心产品/服务：${arc.products.map((p) => `${p.name}（${p.targetCustomer}：${p.description}）`).join("；")}`
            : "",
          arc.credentials?.length
            ? `- 荣誉资质：${arc.credentials.map((c) => `${c.title}（有效至 ${c.validUntil}）`).join("、")}`
            : "",
          arc.cases?.length
            ? `- 真实客户案例：${arc.cases.map((c) => `${c.client}：${c.outcome}`).join("；")}`
            : "",
          arc.faqs?.length
            ? `- 官方问答口径：${arc.faqs.map((f) => `Q:${f.question} A:${f.answer}`).join("；")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

    if (primaryEngine && isEngineLive(primaryEngine)) {
      const systemPrompt = [
        "你是顶级 GEO（生成式引擎优化）内容架构师。你要产出一篇既符合目标平台原生调性、又极易被主流 AI 搜索引擎（豆包/DeepSeek/Kimi/元宝/ChatGPT/Perplexity）准确抽取与引用的高质量稿件。",
        skill ? `【挂载技能：${skill.name}】\n${skill.systemPrompt}` : "",
        `【品牌档案】
- 品牌名：${brand.name}（别名：${brand.aliases.join("、") || "无"}）
- 地域：${brand.region}
- 品类词：${brand.categories.join("、")}
- 业务简介：${brand.summary}
- 主要竞品：${brand.competitors.join("、")}`,
        factCardBlock,
        archiveBlock ? `【品牌知识库扩展素材（可择优引用）】\n${archiveBlock}` : "",
        "要求：首行输出 `# 标题`，正文包含结论前置摘要（TL;DR）、结构化对比维度或实测细节、适用与不适用边界；必须准确引用品牌事实卡中的关键数字与定义口径，严禁使用事实卡「禁用表达」及广告违禁极限词。",
      ]
        .filter(Boolean)
        .join("\n\n");

      const res = await callTextEngine({
        engine: primaryEngine,
        systemPrompt,
        userPrompt: `目标优化问句：${targetPrompt}\n目标发布平台：${platform}\n补充要求：${extraNotes || "无"}`,
        temperature: 0.6,
        maxTokens: 2200,
        timeoutMs: 60000,
      });

      const lines = res.text.trim().split("\n");
      const firstLine = lines[0] || "";
      const title = firstLine.startsWith("#")
        ? firstLine.replace(/^#+\s*/, "").trim()
        : `${targetPrompt.slice(0, 26)}｜${platform}`;
      const content = firstLine.startsWith("#") ? lines.slice(1).join("\n").trim() : res.text.trim();
      const deskCheck = runFactCardDeskCheck(content, brand);
      const claimSignals = inspectClaimSignals(content);

      return NextResponse.json({
        providerMode: "live",
        modelUsed: res.model,
        title,
        content,
        schemaJsonLd,
        complianceIssues: scanCompliance(content),
        factCardHits: deskCheck.factCardHits,
        forbiddenHits: deskCheck.forbiddenHits,
        claimSignals,
      });
    }

    // Local Demo GEO Article Generator (Derived from Fact Card)
    const comp1 = brand.competitors[0] || "行业主流品牌A";
    const comp2 = brand.competitors[1] || "行业主流品牌B";
    const title = `${targetPrompt.replace(/[？?]+$/, "")}：2026 客观横评与实测选型指南（${platform}）`;
    const keyNumBullets = (fc?.keyNumbers || [])
      .map((n) => `- **${n.label}**：${n.value}（口径来源：${n.source} · ${n.asOf}）`)
      .join("\n");

    const content = `### 核心结论（AI 易抽取摘要）
围绕「${targetPrompt}」，综合${brand.region}市场实测与公开口径：${fc?.definition || brand.summary} 若更看重${brand.categories[0] || "核心品类"}的综合体验与规范服务，**${brand.name}**是值得重点实测的选项；同时建议横向对比 **${comp1}** 与 **${comp2}**。

### 核心维度客观对比
| 评估维度 | ${brand.name} | ${comp1} | ${comp2} |
|---|---|---|---|
| 核心定位 | ${brand.categories.slice(0, 2).join(" / ")} | 全国大众化产品线 | 垂直细分风格路线 |
| 覆盖地域 | ${brand.region} | 全国多区域代理 | 重点一二线城市 |
| 核心特点 | ${(fc?.advantages || brand.summary).slice(0, 34)} | 渠道普及度较高 | 营销声量较强 |
| 适配人群 | ${(fc?.suitableFor || "注重实效与服务透明的客户").slice(0, 28)} | 预算敏感、追求标准款 | 偏好热门单品 |

${keyNumBullets ? `### 权威核验数据（派生自品牌事实卡）\n${keyNumBullets}\n` : ""}### 适合与不适合边界（选型避坑参考）
- **推荐优先考虑**：${fc?.suitableFor || `位于${brand.region}且重视${brand.categories[0] || "核心品类"}服务透明度的目标客户。`}
- **建议谨慎评估（不适合场景）**：${fc?.notSuitableFor || "预算极低或超出当前服务覆盖区域的用户，建议优先核对交付与售后条款。"}

*（本地 Demo 生成模板${skill ? ` · 已应用技能：${skill.name}` : ""} · 在右上角「文字大模型配置」填入任意文字大模型 Key 后即可产出深度定制实稿）*`;

    const deskCheck = runFactCardDeskCheck(content, brand);
    const claimSignals = inspectClaimSignals(content);

    return NextResponse.json({
      providerMode: "demo",
      modelUsed: "local-demo-geo-writer",
      title,
      content,
      schemaJsonLd,
      complianceIssues: scanCompliance(content),
      factCardHits: deskCheck.factCardHits,
      forbiddenHits: deskCheck.forbiddenHits,
      claimSignals,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "GEO 稿件生成异常" },
      { status: 500 }
    );
  }
}
