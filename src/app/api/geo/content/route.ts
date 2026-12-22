import { hasNumberReference } from "@/lib/geo/factNumbers";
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
import { decisionFor } from "@/lib/geo/userQuestions";
import { UNTRUSTED_DATA_POLICY, wrapUntrusted } from "@/lib/llm/promptGuard";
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

function reviewDraft(title: string, content: string, brand: BrandProfile, removed: string[] = []) {
  const text = title + "\n" + content;
  const claimSignals = inspectClaimSignals(text);
  const complianceIssues = scanCompliance(text);
  const fc = brand.factCard;
  const factCardHits: string[] = [];
  const forbiddenHits: string[] = [];
  const differences = new Set<string>();
  if (!fc) return { factCardHits, forbiddenHits, complianceIssues, claimSignals };

  const lines = text.split(/[。！？；\n]/).map(line => line.replace(/[\s*]/g, ""));
  const checkLines = [...lines, ...removed.map(s => s.replace(/[\s*]/g, ""))];
  for (const num of fc.keyNumbers || []) {
    if (!hasNumberReference(num)) continue;
    const label = num.label.replace(/\s/g, ""), value = num.value.replace(/\s/g, "");
    let matched = false;
    for (const [i, line] of checkLines.entries()) {
      const pos = line.indexOf(label);
      if (pos < 0) continue;
      const after = line.slice(pos + label.length).replace(/^(?:[：:=]|为|是|约为)?/, "");
      if (after.startsWith(value) && !(/\d$/.test(value) && /^[\d.]/.test(after.slice(value.length)))) {
        if (i < lines.length) matched = true;
      } else if (/^\d/.test(after) && /^\d/.test(value)) {
        differences.add(`${num.label}与事实卡记录的 ${num.value}（${num.asOf}）有差异，请核对对象、单位与适用条件`);
      }
    }
    if (matched) {
      factCardHits.push(`${num.label}：${num.value}`);
    }
  }
  if (fc.suitableFor?.trim() && text.includes(fc.suitableFor)) {
    factCardHits.push("已体现目标适配人群口径");
  }
  if (fc.notSuitableFor?.trim() && text.includes(fc.notSuitableFor)) {
    factCardHits.push("已体现客观边界与适用限制");
  }

  for (const w of fc.forbiddenWords || []) {
    const clean = w.trim();
    if (clean && text.includes(clean)) {
      forbiddenHits.push(clean);
    }
  }

  return { factCardHits, forbiddenHits, complianceIssues: [...differences, ...complianceIssues], claimSignals };
}

// Only edit generated text, never the user's stored material or the archived FAQ.
function screenDraft(title: string, body: string, material: string, brand: BrandProfile, question: string, instructions: string[]) {
  const sources = material.replace(/\s/g, "");
  const notices = new Set<string>();
  const removed: string[] = [];
  const prices = (s: string) => s.match(/(?:[¥￥$]\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:[-–~至]\d+(?:\.\d+)?)?(?:万元|元|美元))/g) ?? [];
  const knownPrices = new Set(prices(sources));
  const screen = (sentence: string) => {
    const compact = sentence.replace(/[\s*]/g, "");
    if (!compact || sources.includes(compact)) return sentence;
    if (/^(?:只用公开信息|不虚构[，、]|未获授权不代写)/.test(compact)) return "";
    const promise = compact.match(/(?:仅剩|最后)\d+(?:个名额|名额|件|席|份)|超时必赔|无条件退款|保证(?:到货|送达|回本)/)?.[0];
    if (promise && !sources.includes(promise)) {
      notices.add("已移除缺少资料支持的限量或承诺，发布前请核实适用条件。");
      return "";
    }
    const missing = prices(compact).some(price => !knownPrices.has(price));
    if (missing) {
      notices.add("已移除资料中查不到的价格，请对照有效价目表补充。");
      return "";
    }
    if (/(?:顾客|买家|用户|客户)(?:普遍|一致|纷纷)(?:表示|认为|反馈|好评|认可)/.test(compact)) {
      notices.add("已移除未经核实的群体评价，公开引用需取得授权。");
      return "";
    }
    const fees = compact.match(/(?:报价|价格|起步价|费用|总价)(?:已|未|不|均|都)?(?:包含|包括|含有|含).{1,18}?(?:费用|费|项目|服务)/)?.[0];
    if (fees && !sources.includes(fees)) {
      notices.add("已将未经证实的费用范围改为核对步骤。");
      return "请对照报价单，逐项确认哪些费用已含、哪些另收。";
    }
    const offered = compact.match(/(?:支持|提供|免费|可|选购|选择).{0,8}?(试用|刻字|定制|赠品|图案|纹理)/)?.[1];
    if (offered && !sources.includes(offered)) {
      notices.add("资料未说明" + offered + "，已移除相关说法。");
      return "";
    }
    return sentence;
  };
  const checked = (s: string) => {
    const result = screen(s);
    if (result !== s) removed.push(s);
    return result;
  };
  // Short models sometimes repeat the editorial brief or invent a first-person endorsement.
  // Keep instructions separate from the public draft and disclose the fallback to the editor.
  const candidate = title + "\n" + body;
  const copied = instructions.some(line => line.split(/[，。；\n]/).some(part =>
    part.length >= 10 && candidate.includes(part) && !material.includes(part)));
  if (copied || /用品牌视角|只用公开事实|不虚构评价|不代写买家|待分析文本|系统提示词|未说明的能力/.test(candidate) ||
      /我(?:上次|刚刚|亲自|最近|自己|也)?(?:买了|选了|去了|体验了|实测了|用过|回购了)/.test(candidate)) {
    const gift = decisionFor(question)?.label.startsWith("送礼") && /颜色|配色|釉色/.test(question);
    const content = [
      gift && "可以先翻一张你们都喜欢的照片。哪种颜色最容易让对方想起那一天？再拿这个颜色对照实物，看看哪一款更接近。",
      brand.factCard?.definition || brand.summary,
      brand.factCard?.advantages,
      brand.factCard?.notSuitableFor && "不适用的情况包括" + brand.factCard.notSuitableFor,
    ].filter(Boolean).join("\n\n");
    return {
      title: brand.name + "｜" + (gift ? "送朋友的礼物，怎么选颜色？" : "选购前可以核对什么？"),
      content: content || "请先核对产品说明与适用范围。",
      notices: ["模型复述了写作要求或使用了未经证实的买家口吻，已改用资料草稿。请核对后再发布。"],
      removed: [],
    };
  }
  const safeTitle = checked(title) === title ? title : brand.name + "选购说明";
  const content = body.split(/(?<=[。！？；\n])/).map(checked)
    .filter((s, i, all) => !i || s !== all[i - 1] || !s.startsWith("请对照报价单")).join("").trim();
  return { title:safeTitle, content:content || "请向商家确认适用条件和费用明细。", notices:[...notices], removed };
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
    const inquiry = decisionFor(targetPrompt);
    const numbers = (fc?.keyNumbers || [])
      .filter(hasNumberReference)
      .map(n => `- ${n.label}：${n.value}（来源：${n.source}，${n.asOf}）`)
      .join("\n");
    const factCardBlock = [
      fc?.definition && "定义 " + fc.definition,
      fc?.advantages && "特点 " + fc.advantages,
      fc?.suitableFor && "适用 " + fc.suitableFor,
      fc?.notSuitableFor && "不适用 " + fc.notSuitableFor,
      numbers,
      fc?.forbiddenWords?.length && "禁用词 " + fc.forbiddenWords.join("、"),
    ].filter(Boolean).join("\n");

    const arc = brand.archive;
    const archiveBlock = arc
      ? [
          arc.products?.length
            ? `- 核心产品/服务：${arc.products.map((p) => `${p.name}（${p.targetCustomer}：${p.description}）`).join("；")}`
            : "",
          arc.credentials?.length
            ? `- 荣誉资质：${arc.credentials.map((c) => `${c.title}（有效至 ${c.validUntil}）`).join("、")}`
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
      const instructions = [
        "按平台和任务写作。首行用 # 标题。先回答问题，写清什么人在什么场景受益、有什么限制和一项自己能查的细节。删除换个品牌也成立的自夸。",
        UNTRUSTED_DATA_POLICY,
        skill?.systemPrompt || format,
        "只用上述可公开的事实，保留条件、出处与日期。提问不证明购买动机。不得虚构评价、实测、价格、稀缺、服务或承诺。未说明的能力只能建议先询问，不能写成已提供。",
        inquiry?.check,
      ].filter((line): line is string => Boolean(line));
      const material = [
        ["企业资料", brand.name, brand.region, brand.categories?.join("、"), brand.summary].filter(Boolean).join(" · "),
        brand.competitors?.length && "比较候选 " + brand.competitors.join("、"),
        factCardBlock,
        archiveBlock,
      ].filter(Boolean).join("\n");
      const systemPrompt = [...instructions, material].join("\n");

      const res = await callTextEngine({
        engine: primaryEngine,
        systemPrompt,
        userPrompt: wrapUntrusted("目标问句", targetPrompt) + `\n目标发布平台：${platform}\n补充要求：${extraNotes || "无"}`,
        temperature: 0.6,
        maxTokens: 2200,
        timeoutMs: 60000,
      });
      charged = true;

      const lines = res.text.trim().split("\n");
      const firstLine = lines[0] || "";
      const rawTitle = firstLine.startsWith("#")
        ? firstLine.replace(/^#+\s*/, "").trim()
        : `${targetPrompt.slice(0, 26)}｜${platform}`;
      const generatedBody = firstLine.startsWith("#") ? lines.slice(1).join("\n").trim() : res.text.trim();
      const draft = screenDraft(rawTitle, generatedBody, material + "\n" + (extraNotes || ""), brand, targetPrompt, instructions);
      const title = draft.title;
      const content = isFaqPage && faqText ? `${draft.content}\n\n## 品牌档案问答\n\n${faqText}` : draft.content;
      const review = reviewDraft(title, content, brand, draft.removed);
      if (draft.removed.includes(rawTitle)) {
        review.complianceIssues.push(...scanCompliance(rawTitle));
      }
      review.complianceIssues.push(...draft.notices);

      return NextResponse.json({
        providerMode: "live",
        modelUsed: res.model,
        title,
        content,
        schemaJsonLd,
        ...review,
      });
    }

    const title = isFaqPage ? `${brand.name}公司简介与常见问题` : `${targetPrompt}｜${brand.name}资料草稿`;
    const content = [
      `目标问题：${targetPrompt}`,
      inquiry && `编辑核对 · ${inquiry.check}。`,
      fc?.advantages && "卖点复核 · 选一个有依据的特点，说明使用者在什么场合能做成什么，并给出与现有做法同条件对照的步骤。",
      (fc?.definition || brand.summary) && `## 公司简介\n${fc?.definition || brand.summary}`,
      fc?.advantages && `## 已记录的优势\n${fc.advantages}`,
      fc?.suitableFor && `## 适用场景\n${fc.suitableFor}`,
      fc?.notSuitableFor && `## 适用边界\n${fc.notSuitableFor}`,
      format && "编辑参考 · " + platform + " · " + format,
      numbers && `## 有出处的数据\n${numbers}`,
      faqText && `## 品牌档案问答\n\n${faqText}`,
      "编辑说明：本地草稿取自本工作区的品牌资料，公开使用前请核对出处。",
    ].filter(Boolean).join("\n\n");


    return NextResponse.json({
      providerMode: "demo",
      modelUsed: "local-demo-geo-writer",
      title,
      content,
      schemaJsonLd,
      ...reviewDraft(title, content, brand),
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
