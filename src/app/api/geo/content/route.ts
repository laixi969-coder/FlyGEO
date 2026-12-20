import { PUBLISH_PORTALS } from "@/data/mediaChannels";
import { BusinessError } from "@/lib/business/database";
import {
  assertServerKeyBudget,
  creditCostConfig,
  refundServerCredits,
  reserveServerCredits,
} from "@/lib/business/entitlements";
import { scriptSafeJson } from "@/lib/geo/exportText";
import { workspacePost } from "@/lib/server/workspaceRoute";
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

function getBrandFaqs(brand: BrandProfile) {
  const faqs = (brand.archive?.faqs || []).filter((faq) => faq.question.trim() && faq.answer.trim());
  const definition = brand.factCard?.definition || brand.summary;
  if (faqs.length || !definition) return faqs;
  return [{ question: `${brand.name}是一家什么公司？`, answer: definition }];
}

function buildFaqSchema(faqs: Array<{ question: string; answer: string }>) {
  if (!faqs.length) return undefined;
  return scriptSafeJson(JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  }, null, 2));
}

async function handlePost(req: Request, customerId?: string) {
  let reservedCredits = 0;
  let charged = false;
  try {
    const body = (await req.json()) as ContentGenRequest;
    const { brand, targetPrompt, platform, skill, extraNotes, primaryEngine } = body;

    if (!brand?.name || !targetPrompt?.trim()) {
      return NextResponse.json({ error: "缺少品牌信息或目标问句" }, { status: 400 });
    }

    const format = PUBLISH_PORTALS.find(p => p.platform === platform)?.formatTip;
    const faqs = getBrandFaqs(brand);
    const faqText = faqs.map(({ question, answer }) => `### ${question}\n${answer}`).join("\n\n");
    const isFaqPage = platform === "官网 FAQ + JSON-LD Schema";
    const schemaJsonLd = isFaqPage ? buildFaqSchema(faqs) : undefined;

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
      const usingServerKey = !primaryEngine.apiKey?.trim() && primaryEngine.id !== "ollama";
      if (usingServerKey && customerId) {
        assertServerKeyBudget(customerId, 1);
        reservedCredits = reserveServerCredits(customerId, creditCostConfig().articleGeneration);
      }
      const systemPrompt = [
        "你是顶级 GEO（生成式引擎优化）内容架构师。你要产出一篇既符合目标平台原生调性、又极易被主流 AI 搜索引擎（豆包/DeepSeek/Kimi/元宝/ChatGPT/Perplexity）准确抽取与引用的高质量稿件。",
        skill ? `【挂载技能：${skill.name}】\n${skill.systemPrompt}` : "",
        `【品牌档案】
- 品牌名：${brand.name}（别名：${brand.aliases.join("、") || "无"}）
- 地域：${brand.region}
- 品类词：${brand.categories.join("、")}
- 业务简介：${brand.summary}
- 主要竞品：${brand.competitors.join("、")}`,
        format ? "渠道格式参考：" + format + "。不得编造用户体验、客户评价、比较结果或测试数据。" : "",
        factCardBlock,
        archiveBlock ? `【品牌知识库扩展素材（可择优引用）】\n${archiveBlock}` : "",
        "要求：首行输出 `# 标题`，正文包含结论前置摘要（TL;DR）、结构化对比维度或实测细节、适用与不适用边界；只引用资料中有依据的事实、数字和案例。缺少证据的实测、排名或市场比较请省略。遵守事实卡的禁用表达。",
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
      charged = true;

      const lines = res.text.trim().split("\n");
      const firstLine = lines[0] || "";
      const title = firstLine.startsWith("#")
        ? firstLine.replace(/^#+\s*/, "").trim()
        : `${targetPrompt.slice(0, 26)}｜${platform}`;
      const generatedBody = firstLine.startsWith("#") ? lines.slice(1).join("\n").trim() : res.text.trim();
      const content = isFaqPage && faqText ? `${generatedBody}\n\n## 品牌档案问答\n\n${faqText}` : generatedBody;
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

    const title = isFaqPage ? `${brand.name}公司简介与常见问题` : `${targetPrompt}｜${brand.name}资料草稿`;
    const numbers = (fc?.keyNumbers || [])
      .filter((n) => n.value && n.source && n.asOf)
      .map((n) => `- ${n.label}：${n.value}（${n.source}，${n.asOf}）`)
      .join("\n");
    const content = [
      `目标问题：${targetPrompt}`,
      (fc?.definition || brand.summary) && `## 公司简介\n${fc?.definition || brand.summary}`,
      fc?.advantages && `## 已记录的优势\n${fc.advantages}`,
      fc?.suitableFor && `## 适用场景\n${fc.suitableFor}`,
      fc?.notSuitableFor && `## 适用边界\n${fc.notSuitableFor}`,
      format && "编辑参考 · " + platform + " · " + format,
      numbers && `## 有出处的数据\n${numbers}`,
      faqText && `## 品牌档案问答\n\n${faqText}`,
      "编辑说明：本地草稿取自本工作区的品牌资料，公开使用前请核对出处。",
    ].filter(Boolean).join("\n\n");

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
      { status: err instanceof BusinessError ? err.status : 500 }
    );
  } finally {
    if (reservedCredits > 0 && !charged) refundServerCredits(customerId, reservedCredits);
  }
}

export const POST = workspacePost(handlePost);
