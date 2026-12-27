import { relevantFacts } from "@/lib/geo/editorialFacts";
import { hasNumberReference } from "@/lib/geo/factNumbers";
import { asksForTerms, comparableTerm, evidenceDateValid, promisedFeatures, publicTextIssue } from "@/lib/geo/articleEvidence";
import { calendarDate } from "@/lib/geo/customerBilling";
import { PUBLISH_PORTALS } from "@/data/mediaChannels";
import { BusinessError } from "@/lib/business/database";
import { beginCredits } from "@/lib/server/usageReceipt";
import { scriptSafeJson } from "@/lib/geo/exportText";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { matchesFactValue, reviewDraft, scanCompliance } from "@/lib/geo/publication";
import { questionForm } from "@/lib/geo/questionForm";
import { decisionFor } from "@/lib/geo/userQuestions";
import { buildEntityMatcher } from "@/lib/geo/diagnostics";
import { actionChecks, editorialExample, editorialTopic, unsupportedScenarioClaim } from "@/lib/geo/editorialScenario";
import { UNTRUSTED_DATA_POLICY, wrapUntrusted } from "@/lib/llm/promptGuard";
import type { BrandProfile, GeoContentPlatform, GeoSkill, TextEngineConfig } from "@/types/geo";

interface ContentGenRequest {
  brand: BrandProfile;
  targetPrompt: string;
  platform: GeoContentPlatform;
  skill?: GeoSkill | null;
  extraNotes?: string;
  actionBrief?: string;
  primaryEngine?: TextEngineConfig;
}

const compactClaim = (s: string) => s.replace(/^\s*[#>-]+\s+/, "").replace(/[\s*]/g, "").replace(/[。！；]+$/, "");
const money = /(?:[¥￥$€]\d+(?:,\d{3})*(?:\.\d+)?|\d+(?:,\d{3})*(?:\.\d+)?(?:[-–~至]\d+(?:\.\d+)?)?(?:万元|元|美元|欧元))/g;

function datedFacts(brand: BrandProfile, today = calendarDate()) {
  return (brand.factCard?.keyNumbers || []).filter(n => hasNumberReference(n) && evidenceDateValid(n.asOf, today));
}

// Keep complete terms together. A question, prohibited phrase or part of a negation
// in the model's context is not evidence for a positive claim.
function draftEvidence(brand: BrandProfile, extraNotes?: string) {
  const fc = brand.factCard;
  const terms = new Set([
    brand.summary, fc?.definition, fc?.advantages, fc?.suitableFor, extraNotes,
    ...(brand.archive?.editorial || []).map(f => f.statement),
    ...(brand.archive?.products || []).map(p => p.description),
    ...(brand.archive?.faqs || []).map(f => f.answer),
  ].flatMap(text => (text || "").split(/(?<=[。！？；\n])/)).map(comparableTerm).filter(s => s && !/[?？]$/.test(s)));
  const numbers = datedFacts(brand);
  const missingPrice = (sentence: string, supplied: boolean) => [...sentence.matchAll(money)].some(match => {
    const before = sentence.slice(0, match.index).replace(/(?:[：:=]|为|是|约为)$/, "");
    const after = sentence.slice(match.index);
    // A supplied delivery fee can supplement a base price. It cannot override that same fee on the fact card.
    const sameItem = numbers.filter(n => before.endsWith(compactClaim(n.label)));
    return sameItem.length ? !sameItem.some(n => compactClaim(n.value).startsWith(match[0]) && matchesFactValue(after, n)) : !supplied;
  });
  return { terms, missingPrice };
}

// Only edit generated text, never the user's stored material or the archived FAQ.
function screenDraft(title: string, body: string, material: string, request: ContentGenRequest, instructions: string[]) {
  const { brand, targetPrompt: question, extraNotes } = request;
  const { terms, missingPrice } = draftEvidence(brand, extraNotes);
  const notices = new Set<string>();
  const removed: string[] = [];
  const screen = (sentence: string) => {
    if (publicTextIssue(sentence)) {
      notices.add("已移除内部说明或含授权信息的链接。");
      return "";
    }
    const compact = compactClaim(sentence);
    if (!compact) return sentence;
    const supplied = terms.has(comparableTerm(sentence));
    if (/^(?:只用公开信息|不虚构[，、]|未获授权不代写)/.test(compact)) return "";
    if (missingPrice(compact, supplied)) {
      notices.add("已移除与事实卡不符的价格，请核对收费项目、金额、计价单位和标注出处。");
      return "";
    }
    if (supplied) return sentence;
    if (asksForTerms(compact)) return sentence;
    const features = promisedFeatures(compact);
    if (features.length) {
      notices.add("已移除缺少本品牌原文支持的功能说法，请核对" + features.join("、") + "及使用条件。");
      return "";
    }
    if (/(?:仅剩|最后)\d+(?:个名额|名额|件|席|份)|超时必赔|无条件退款|保证(?:到货|送达|回本)/.test(compact)) {
      notices.add("已移除缺少资料支持的限量或承诺，发布前请核实适用条件。");
      return "";
    }
    if (/(?:顾客|买家|用户|客户)(?:普遍|一致|纷纷)(?:表示|认为|反馈|好评|认可)/.test(compact)) {
      notices.add("已移除未经核实的群体评价，公开引用需取得授权。");
      return "";
    }
    if (/(?:报价|价格|起步价|费用|总价)(?:已|未|不|均|都)?(?:包含|包括|含有|含).{1,18}?(?:费用|费|项目|服务)/.test(compact)) {
      notices.add("已将未经证实的费用范围改为核对步骤。");
      return "请对照报价单，逐项确认哪些费用已含、哪些另收。";
    }
    const offered = compact.match(/(?:支持|提供|免费|可|选购|选择).{0,8}?(试用|刻字|定制|赠品|图案|纹理)/)?.[1];
    if (offered) {
      notices.add("已移除与资料原文不一致的" + offered + "说法，请核对适用条件。");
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
  const example = editorialExample(question);
  const assumed = example && unsupportedScenarioClaim(question, candidate);
  const copied = instructions.some(line => line.split(/[，。；\n]/).some(part =>
    part.length >= 10 && candidate.includes(part) && !material.includes(part)));
  if (assumed || copied || /用品牌视角|只用公开事实|不虚构评价|不代写买家|待分析文本|系统提示词|未说明的能力/.test(candidate) ||
      /我(?:上次|刚刚|亲自|最近|自己|也)?(?:买了|选了|去了|体验了|实测了|用过|回购了)/.test(candidate)) {
    const gift = decisionFor(question)?.label.startsWith("送礼") && /颜色|配色|釉色/.test(question);
    const content = [
      example?.lead, example?.practice, example?.check,
      gift && "可以先翻一张你们都喜欢的照片。哪种颜色最容易让对方想起那一天？再拿这个颜色对照实物，看看哪一款更接近。",
      brand.factCard?.definition || brand.summary,
      brand.factCard?.advantages,
      brand.factCard?.notSuitableFor && "不适用的情况包括" + brand.factCard.notSuitableFor,
    ].filter(Boolean).join("\n\n");
    return {
      title: example?.title ?? (brand.name + "｜" + (gift ? "送朋友的礼物，怎么选颜色？" : "选购前可以核对什么？")),
      content: content || "请先核对产品说明与适用范围。",
      notices: [(assumed || "模型复述了写作要求或使用了未经证实的买家口吻") + "，已改用资料草稿。请核对后再发布。"],
      removed: [],
    };
  }
  const safeTitle = checked(title) === title ? title : brand.name + "选购说明";
  const content = body.split(/(?<=[。！？；\n])/).map(checked)
    .filter((s, i, all) => !i || s !== all[i - 1] || !s.startsWith("请对照报价单")).join("").trim();
  return { title:safeTitle, content:content || "请向商家确认适用条件和费用明细。", notices:[...notices], removed };
}

const questionKey = (s: string) => s.trim().replace(/\s+/g, " ").replace(/[?？。]+$/, "");
function getBrandFaqs(brand: BrandProfile) {
  const unique = new Map<string, {question:string; answer:string}>();
  const conflicts = new Set<string>();
  for (const row of brand.archive?.faqs ?? []) {
    const question = row.question.trim(), answer = row.answer.trim();
    const key = questionKey(question);
    if (!key || !answer) continue;
    if (unique.has(key) && unique.get(key)?.answer !== answer) conflicts.add(key);
    else unique.set(key, { question, answer });
  }
  const definition = brand.factCard?.definition || brand.summary;
  if (!unique.size && definition) unique.set("definition", { question: brand.name + "是一家什么公司？", answer: definition });
  // One question with two incompatible answers cannot be resolved by insertion order.
  for (const key of conflicts) unique.delete(key);
  return { faqs: [...unique.values()], conflicts };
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
  try {
    const body = (await req.json()) as ContentGenRequest;
    const { targetPrompt, platform, skill, primaryEngine } = body;
    const brief = typeof body.actionBrief === "string" ? body.actionBrief.trim().slice(0, 2000) : "";

    if (!body.brand?.name || !targetPrompt?.trim()) {
      return NextResponse.json({ error: "缺少品牌信息或目标问句" }, { status: 400 });
    }
    const issue = publicTextIssue([targetPrompt,body.brand.name,body.brand.region,body.brand.categories?.join("、")].join("\n"));
    if (issue) return NextResponse.json({error:issue},{status:400});

    const format = PUBLISH_PORTALS.find(p => p.platform === platform)?.formatTip;
    const raw = body.brand;
    const { faqs: archiveQuestions, conflicts } = getBrandFaqs(raw);
    if (conflicts.has(questionKey(targetPrompt))) {
      return NextResponse.json({ error: "档案对这道原题有多个不同答案，请先核对品牌问答。" }, { status: 409 });
    }
    const example = editorialExample(targetPrompt);
    const topic = editorialTopic(targetPrompt);
    const focus = actionChecks(brief);
    const rivals = buildEntityMatcher(raw.competitors ?? []);
    const own = (s: string) => !publicTextIssue(s || "") && !rivals?.test(s?.normalize("NFKC") ?? "") && !/竞品|友商|竞争对手/.test(s);
    const field = (s: string) => own(s) ? s : "";
    const extraNotes = field(body.extraNotes ?? "");
    // Sources for the current question only. Keep competitor material out of the
    // prompt, the factual allowlist, local copy and the machine-readable FAQ.
    const faqs = archiveQuestions.filter(f => own(f.question + "\n" + f.answer) &&
      (questionKey(f.question) === questionKey(targetPrompt) ||
       (topic ? editorialTopic(f.question) === topic : /常见问题|问答汇总|FAQ/i.test(targetPrompt))));
    const matched = faqs.find(f => questionKey(f.question) === questionKey(targetPrompt));
    const faqText = (rows: typeof faqs) => rows.map(({ question, answer }) => `### ${question}\n${answer}`).join("\n\n");
    const isFaqPage = platform === "官网 FAQ + JSON-LD Schema";
    const schemaJsonLd = isFaqPage ? buildFaqSchema(faqs) : undefined;

    const card = raw.factCard;
    const fc = card && {
      ...card, definition: field(card.definition), advantages: field(card.advantages),
      suitableFor: field(card.suitableFor), notSuitableFor: field(card.notSuitableFor),
      // A single project budget cannot price both options in a how-to comparison.
      keyNumbers: example?.compareOnly ? [] : (card.keyNumbers ?? []).filter(n => hasNumberReference(n) && own([n.label,n.value,n.source].join(" ")) &&
        (!example || questionKey(targetPrompt).includes(questionKey(n.label)))),
    };
    const brand: BrandProfile = {
      ...raw, summary: field(raw.summary), factCard: fc,
      archive: raw.archive && {
        ...raw.archive,
        editorial: relevantFacts(raw.archive.editorial,targetPrompt,calendarDate()).filter(f=>own(f.statement)),
        faqs: (raw.archive.faqs ?? []).filter(f => faqs.some(item => item.question === f.question.trim())),
        products: raw.archive.products?.filter(p => own([p.name,p.description,p.targetCustomer].join(" "))),
        credentials: raw.archive.credentials?.filter(c => own(c.title)),
      },
    };
    const inquiry = decisionFor(targetPrompt);
    const form=questionForm(targetPrompt);
    const today = calendarDate();
    const facts = datedFacts(brand, today);
    const numbers = facts.map(n => `- ${n.label}：${n.value}（来源：${n.source}，${n.asOf}）`).join("\n");
    const factCardBlock = [
      fc?.definition && "定义 " + fc.definition,
      fc?.advantages && "特点 " + fc.advantages,
      fc?.suitableFor && "适用 " + fc.suitableFor,
      fc?.notSuitableFor && "不适用 " + fc.notSuitableFor,
      numbers,
      fc?.forbiddenWords?.length && "禁用词 " + fc.forbiddenWords.join("、"),
    ].filter(Boolean).join("\n");

    const arc = brand.archive;
    const credentials = arc?.credentials?.filter(c => {
      const end = c.validUntil?.trim();
      return end && (/^(?:长期有效|长期|永久有效|永久)$/.test(end) ||
        (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(end) ? end >= today.slice(0, 7) : evidenceDateValid(today, today, end)));
    });
    const archiveBlock = arc
      ? [
          ...(arc.editorial ?? []).map(f => "- " + f.topic + "（已复核） " + f.statement),
          arc.products?.length
            ? `- 核心产品/服务：${arc.products.map((p) => `${p.name}（${p.targetCustomer}：${p.description}）`).join("；")}`
            : "",
          credentials?.length
            ? `- 荣誉资质：${credentials.map((c) => `${c.title}（有效至 ${c.validUntil}）`).join("、")}`
            : "",
          faqs.length
            ? `- 官方问答口径：${faqs.map((f) => `Q:${f.question} A:${f.answer}`).join("；")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

    if (primaryEngine && isEngineLive(primaryEngine)) {
      const usingServerKey = !primaryEngine.apiKey?.trim() && primaryEngine.id !== "ollama";
      const charge = beginCredits(customerId, "content", Number(usingServerKey), Number(!usingServerKey));
      const instructions = [
        "按平台和任务写作。首行用 # 标题，突出读者要做的决定，避免整句照搬长问题或附加品牌后缀。先回答问题，写清什么人在什么场景受益、有什么限制和一项自己能查的细节。删除换个品牌也成立的自夸。",
        "首段直接回答目标问题，缺依据时点明无法确认的部分与查证办法。把来源、日期与适用条件写在相关主张旁。不要写行业背景开场、编辑说明或编造网址。",
        UNTRUSTED_DATA_POLICY,
        skill?.systemPrompt || format,
        "只用上述可公开的事实，保留条件、出处与日期。提问不证明购买动机。不得虚构评价、实测、价格、稀缺、服务或承诺。未说明的能力只能建议先询问，不能写成已提供。",
        "报价须保留原项目名、金额和计价单位。服务条款请逐句照录，保留限制。档案提问、禁用词和否定条款不能作为报价或承诺依据。",
        form.followUp && "提问省略了具体对象。先用一句话澄清问的是哪款产品或哪项服务，不要自行认定对象或列出未经确认的价格。",
        (form.short || form.casual) && "延续提问的口吻，用简短白话先回答眼前这件事。用户没说的条件留为未知，最多追问一个最影响选择的条件。",
        inquiry?.check,
        "只有明确属于本品牌的资料能支持品牌主张。不要把竞品功能、用户愿望、示范步骤或行业通用做法写成本品牌承诺。",
        example?.brief,
        example && "不要假定提问者所在城市、发帖时段、工具费用、制作时长或实际获客效果。品牌的服务地区不代表用户所在地。",
        focus.length > 0 && "可供读者自行核对的方法，仅在相关时选用。" + focus.join(""),
      ].filter((line): line is string => Boolean(line));
      const material = [
        ["企业资料", brand.name, brand.region, brand.categories?.join("、"), brand.summary].filter(Boolean).join(" · "),
        factCardBlock,
        archiveBlock,
      ].filter(Boolean).join("\n");
      const systemPrompt = [...instructions, wrapUntrusted("品牌资料", material, material.length)].join("\n");

      const res = await callTextEngine({
        engine: primaryEngine,
        systemPrompt,
        userPrompt: wrapUntrusted("目标问句", targetPrompt) +
          `\n目标发布平台：${platform}\n` + wrapUntrusted("补充资料", extraNotes || "无"),
        temperature: 0.6,
        maxTokens: 2200,
        timeoutMs: 60000,
      });

      if (!res.text.trim()) throw new Error("模型未返回稿件，本次不扣点。");
      const lines = res.text.trim().split("\n");
      const firstLine = lines[0] || "";
      const rawTitle = firstLine.startsWith("#")
        ? firstLine.replace(/^#+\s*/, "").trim()
        : example?.title ?? `${targetPrompt.slice(0, 26)}｜${platform}`;
      const generatedBody = firstLine.startsWith("#") ? lines.slice(1).join("\n").trim() : res.text.trim();
      const input = { ...body, brand, extraNotes };
      const draft = screenDraft(rawTitle, generatedBody, material, input, instructions);
      const title = draft.title;
      const extra = isFaqPage ? faqs.filter(f => !((title + "\n" + draft.content).includes(f.question) && draft.content.includes(f.answer))) : [];
      const content = extra.length ? `${draft.content}\n\n## 常见问题\n\n${faqText(extra)}` : draft.content;
      const review = reviewDraft(title, content, brand, draft.removed);
      if (draft.removed.includes(rawTitle)) {
        review.complianceIssues.push(...scanCompliance(rawTitle));
      }
      review.complianceIssues.push(...draft.notices);

      if (charge && usingServerKey) charge.succeeded = 1;
      return NextResponse.json({
        providerMode: "live",
        modelUsed: res.model,
        title,
        content,
        schemaJsonLd,
        ...review,
      });
    }

    const title = example?.title ?? `${targetPrompt}｜${brand.name}`;
    const answer = matched?.answer;
    const extra = isFaqPage ? faqs.filter(f => f !== matched) : [];
    const relevant = facts.filter(f => questionKey(targetPrompt).includes(questionKey(f.label)));
    const direct = relevant.length === 1 && relevant[0];
    const opening = answer || (form.followUp ? "你问的是哪款产品或哪项服务？" : direct
      ? `${direct.label}为${direct.value}（来源：${direct.source}，${direct.asOf}）。`
      : inquiry?.label.includes("询价") ? "现有资料无法确认这笔费用。" : "");
    const guidance = inquiry?.check && !answer && !example ? inquiry.check.replace("请读者", "请") + "。" : "";
    const details = example ? [
      fc?.definition || brand.summary,
      fc?.advantages,
      fc?.suitableFor && "- 适用范围　" + fc.suitableFor,
      fc?.notSuitableFor && "- 不适用范围　" + fc.notSuitableFor,
    ].filter(Boolean).join("\n") : "";
    const general = !form.followUp && !example && !inquiry?.label.includes("询价");
    const content = [
      opening + guidance || example?.lead || (extra.length ? "" : fc?.definition || brand.summary) || "现有资料不足以确认答案，请先核对产品说明和适用范围。",
      example?.practice,
      example && "## 怎样核验成品\n" + example.check,
      example && focus.length && "## 交付前再确认\n" + focus.map(step => "- " + step).join("\n"),
      details && `## ${brand.name}的适用范围\n${details}\n\n选用前请用自己的素材试做，确认哪些环节还需另找工具。`,
      general && fc?.suitableFor && `## 适合哪些人\n${fc.suitableFor}`,
      general && fc?.notSuitableFor && `## 哪些情况不适合\n${fc.notSuitableFor}`,
      general && fc?.advantages && `## 产品特点\n${fc.advantages}`,
      !opening && numbers && `## 相关数据\n${numbers}`,
      extra.length > 0 && `## 常见问题\n\n${faqText(extra)}`,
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
  }
}

export const POST = workspacePost(handlePost);
