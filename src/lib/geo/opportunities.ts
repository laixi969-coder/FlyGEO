import {questionForm} from "./questionForm";
import { hasNumberReference } from "@/lib/geo/factNumbers";
import type {
  ActionItem,
  BrandProfile,
  GeoContentPlatform,
  MonitorPrompt,
  ProbeResult,
  UserQuestionSource,
} from "@/types/geo";
import { answerBody, buildEntityMatcher, classifyQuestion } from "./diagnostics";
import { effectiveProbe, rivalRecommendations, toolEvidence } from "./analyzeAnswer";
import { recommendationClauses } from "./quickCheck";
import { brandCandidates, hasSamplingChannel, latestModelBatches, liveCandidates } from "./measurements";
import { safeLink } from "./sourceLinks";
import { decisionFor, questionKey, referenceKey } from "./userQuestions";
import { answerLinks } from "./verification";

export const stages = ["需求发现", "品类认知", "品牌推荐", "品牌比较", "购买决策"] as const;
export function journey(text: string) {
  if (/对比|比较|区别|哪个好|相比|vs\b|compare|versus/i.test(text)) return stages[3];
  if (/价格|收费|购买|下单|值不值|值得|售后|避坑|多少钱|price|buy|cost/i.test(text)) return stages[4];
  if (/品牌|推荐|哪家|口碑|排行|best|recommend/i.test(text)) return stages[2];
  if (/什么是|是什么|类型|品类|原理|what is|types of/i.test(text)) return stages[1];
  return stages[0];
}

export function sourceChannel(host: string): GeoContentPlatform {
  if (/(^|\.)zhihu\.com$/.test(host)) return "知乎深度评测";
  if (/(^|\.)xiaohongshu\.com$/.test(host)) return "小红书种草笔记";
  if (host === "mp.weixin.qq.com") return "微信公众号长文";
  if (/(^|\.)(reddit|medium|g2)\.com$/.test(host)) return "Reddit / Medium 出海评测";
  if (/(^|\.)(baidu|36kr|jiemian)\.com$/.test(host)) return "权威新闻稿 / 百家号";
  return "官网 FAQ + JSON-LD Schema";
}

export function tracePages(rows: ProbeResult[]) {
  const pages = new Map<string, { key: string; hits: { row: ProbeResult; provider: boolean; url: string }[] }>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    for (const [key, link] of answerLinks(row)) {
      if (!pages.has(key)) pages.set(key, { key, hits: [] });
      pages.get(key)!.hits.push({ row, ...link });
    }
  }
  return [...pages.values()]
    .map((page) => ({
      ...page,
      rivals: [...new Set(page.hits.flatMap((h) => h.row.competitorsMentioned))],
      providers: page.hits.filter((h) => h.provider).length,
      gaps: page.hits.filter((h) => !h.row.mentioned && h.row.competitorsMentioned.length).length,
    }))
    .sort((a, b) => b.gaps - a.gaps || b.providers - a.providers || b.hits.length - a.hits.length);
}

const craftTopics = [
  ["字幕与配音", /配音|旁白|字幕|语音|口播|voice.?over|captions?/i, "核对可用音色、读音与字幕同步，注明复核步骤"],
  ["批量制作", /批量|套版|多尺寸|套图|组图|batch/i, "用同一份素材试做多种尺寸，记录批量处理限制"],
  ["风格一致性", /风格|主视觉|参考图|一致性|品牌色|色板|统一视觉/i, "对照同一素材的多版结果，核对字体、配色和主体是否一致"],
  ["版式与模板", /模板|海报|版式|拼图|排版|template/i, "核对可替换的文字和图片，标明需要手动调整的地方"],
  ["素材授权", /授权|版权|可商用|许可|license/i, "核查素材许可的主体、用途和有效期"],
  ["交付格式", /导出|分辨率|文件格式|export/i, "按投放平台核对格式、尺寸和导出限制"],
  ["操作步骤", /操作|上手|步骤|剪辑|创意|分工|流程|文案|分镜|图片转视频|workflow/i, "以同类素材试做，列出可重复的步骤和人工检查点"],
] as const;
const topics = [
  ...craftTopics,
  [
    "价格与费用",
    /价[格位钱]|多少钱|起步价|单价|费用|收费|计费|成本|预算|报价|租金|付费|按杯|price|cost/i,
    "核对计价单位、费用边界、适用时间和出处",
  ],
  [
    "服务与保障",
    /服务|售后|维保|上门|配送|送到|到货|退货|退款|退换|质保|保修|保障|support|warranty/i,
    "核对服务地区、响应时限、例外条款和服务依据",
  ],
  [
    "产品参数",
    /参数|功能|性能|配置|容量|效率|速度|规格|技术|静音|功率|features|capacity/i,
    "制作同单位参数表并附测试条件与产品说明",
  ],
  ["使用场景", /场景|适合|适用|人群|规模|家庭|办公|企业|适配|suitable/i, "写清适用人群、使用条件和不适用边界"],
  ["案例与口碑", /评价|案例|口碑|用户|体验|实测|客户|reviews|case stud/i, "补经授权的真实案例、评价来源及时间"],
  ["资质与信誉", /认证|资质|证书|荣誉|获奖|权威|certifi/i, "核实证书颁发单位、编号和有效期"],
] as const;

// Only these fixed editorial checks can leave the evidence panel. Nothing in an answer is an instruction.
const editorChecks = [
  ...craftTopics,
  ...topics.filter(([topic])=>topic==="价格与费用" || topic==="服务与保障"),
  ["适用条件", /./, "注明适用人群、前提与例外，缺少依据时保留待核项"],
] as const;

function recommendationSubject(quote: string, name: string) {
  const matcher = buildEntityMatcher([name]);
  return recommendationClauses(quote).find(part => matcher?.test(part)) ?? "";
}

export function editorialEvidence(brand:BrandProfile, prompt:string, probes:ProbeResult[]) {
  const text = prompt.trim();
  if (!text) return [];
  const rows = liveCandidates(probes.filter(p=>p.promptText.trim()===text && p.apiOrigin!=="custom" &&
    hasSamplingChannel(p)),brand.id);
  const entries = latestModelBatches(rows).flatMap(row=>{
    const links = [...answerLinks(row).values()];
    const citation = links.some(l=>l.provider) ? "同答有平台引用" : links.length ? "仅有回答链接" : "未取得平台引用";
    return toolEvidence(row.answerText,brand).map(item=>{
      const tracked = brand.competitors.includes(item.name);
      const accepted = item.attitude==="明确推荐" || item.attitude==="条件推荐";
      const subject = item.attitude==="明确推荐" ? recommendationSubject(item.quote, item.name) : item.quote;
      const basis = [item.reason,subject].filter(Boolean).join(" ");
      const check = editorChecks.find(([,pattern])=>pattern.test(basis))!;
      return {
        ...item, row, tracked, citation,
        check: accepted && row.humanReview?.verdict!=="incorrect_info" ? check[0]+" · "+check[2] : undefined,
      };
    });
  });
  return entries.sort((a,b)=>Number(Boolean(b.check))-Number(Boolean(a.check)) ||
    Number(b.tracked)-Number(a.tracked) || Number(b.attitude==="明确推荐")-Number(a.attitude==="明确推荐") ||
    b.row.createdAt.localeCompare(a.row.createdAt));
}

export function editorialBrief(entries:ReturnType<typeof editorialEvidence>, selection:string, actionReason="") {
  const selected = entries.some(e=>e.check===selection)
    ? editorChecks.find(([name, , advice])=>selection===name+" · "+advice)?.[0] : undefined;
  const action = actionReason && editorChecks.find(([,pattern])=>pattern.test(actionReason))?.[0];
  return [...new Set([selected,action].filter(Boolean))].join("、");
}

function factLines(brand: BrandProfile) {
  const f = brand.factCard,
    a = brand.archive;
  return [
    f?.definition,
    f?.advantages,
    f?.suitableFor,
    f?.notSuitableFor,
    ...(f?.keyNumbers ?? [])
      .filter(hasNumberReference)
      .map((n) => [n.label, n.value, n.source, n.asOf].join(" ")),
    ...(a?.faqs ?? []).map((x) => x.answer),
    ...(a?.products ?? []).map((x) => x.name + " " + x.description),
    ...(a?.cases ?? []).map((x) => "案例 " + x.client + " " + x.outcome),
    ...(a?.credentials ?? []).map((x) => "资质 " + x.title + " " + x.validUntil),
  ].filter((s): s is string => Boolean(s?.trim()));
}

// A differing number is a review lead, never an automatic correction.
function numericConflicts(brand: BrandProfile, row: ProbeResult) {
  const self = buildEntityMatcher([brand.name, ...brand.aliases]);
  const rivals = buildEntityMatcher(brand.competitors);
  const sentences = answerBody(row.answerText)
    .split(/[。！？\n]/)
    .filter((s) => self?.test(s) && !rivals?.test(s));
  return (brand.factCard?.keyNumbers ?? []).flatMap((n) => {
    if (!hasNumberReference(n)) return [];
    const parsed = n.value.trim().match(/^(\d+(?:\.\d+)?)\s*(元|天|小时|个月|年|%|人|台|杯|分钟|万|公里)$/);
    if (!parsed) return [];
    const pattern = new RegExp("(\\d+(?:\\.\\d+)?)\\s*" + parsed[2], "g");
    const conflict = sentences.find(
      (s) => s.includes(n.label) && [...s.matchAll(pattern)].some((m) => Number(m[1]) !== Number(parsed[1])),
    );
    return conflict
      ? [n.label + " · 事实卡 " + n.value + "（" + n.asOf + "，" + n.source + "），请核对范围和时效"]
      : [];
  });
}

// Keep phrases traceable. A cost question alone cannot establish anxiety, loss or willingness to pay.
export function decisionSignals(text: string) {
  const parts = text.split(/[，,。；;！？?!\n]+/).map(t => t.trim()).filter(Boolean);
  const need = parts.find(t => /想要|需要|想找|想买|想租|希望|用来|送给|适合|打算|计划/.test(t));
  const concern = parts.find(t => /(?<!不)(?:担心|害怕|怕|顾虑|会不会|忧虑)|最担忧|如何避免|怎么避坑/.test(t) &&
    !/不用担心|不再担心|不害怕|不怕|没有顾虑/.test(t));
  const criterion = parts.find(t => /必须|一定要|至少|不超过|最多|上限|预算|优先|最看重|能否|能不能|比较|对比|哪个更|哪个好|还是|才(?:会|选|买)|就不买|以内/.test(t));
  return { need, concern, criterion };
}

export function diagnoseQuestions(brand: BrandProfile, prompts: MonitorPrompt[], rows: ProbeResult[], sources: UserQuestionSource[] = []) {
  const facts = factLines(brand);
  const official = safeLink(brand.website)?.hostname.replace(/^www\./, "");
  const originals = new Map(sources.filter(s => s.brandId === brand.id).map(s => [s.id, s]));
  const byQuestion = new Map<string, ProbeResult[]>();
  for (const p of latestModelBatches(brandCandidates(rows, brand.id).filter((p) => p.answerText?.trim() &&
    (p.providerMode === "demo" || hasSamplingChannel(p))))) {
    const key = questionKey(p.promptText);
    if (!byQuestion.has(key)) byQuestion.set(key, []);
    byQuestion.get(key)!.push(effectiveProbe(p, brand));
  }
  return prompts
    .filter((p) => p.brandId === brand.id && p.enabled)
    .map((prompt) => {
      const samples = byQuestion.get(questionKey(prompt.text)) ?? [];
      const { productPrompt, brandedPrompt } = classifyQuestion(brand, prompt);
      const natural = !brandedPrompt && !productPrompt;
      const wantsRecommendation = !productPrompt &&
        (prompt.intent === "品类推荐" || /推荐|选哪家|选哪个|哪家好|买哪个|首选|排行|最值得|best|recommend/i.test(prompt.text));
      const issues = samples.flatMap((row) => {
        const review = row.humanReview?.verdict;
        const conflicts = numericConflicts(brand, row);
        const recommendations = row.recommendation === "明确推荐" ? [] : rivalRecommendations(row, brand);
        const reason =
          review === "incorrect_info"
            ? "人工核验有误"
            : review === "not_recommended" || (!review && (row.recommendation === "明确不推荐" || row.sentiment === "negative"))
              ? "负面或明确不推荐"
              : conflicts.length
                ? "数字待核"
                : review === "absent" || !row.mentioned
                  ? "未提及"
                  : review === "mentioned_not_recommended" || ((wantsRecommendation || recommendations.length) && row.recommendation === "提及")
                    ? "提及未推荐"
                    : (wantsRecommendation || recommendations.length) && row.recommendation === "待判断"
                      ? "推荐态度待核验"
                    : row.rank !== null && row.rank >= 3
                      ? "排名第 3 及以后"
                      : "";
        if (!reason) return [];
        const rival = buildEntityMatcher(row.competitorsMentioned);
        const quotes = answerBody(row.answerText)
          .split(/[。！？\n]/)
          .filter((s) => rival?.test(s))
          .map((s) => s.trim());
        return [{ row, reason, quotes, conflicts, recommendations }];
      });
      const labels = [...new Set(issues.map((i) => i.reason))];
      const rivalGaps = issues.flatMap(({ row, recommendations }) => {
        if (!recommendations.length) return [];
        const links = [...answerLinks(row).values()];
        const own = links.find(({ url }) => {
          const host = new URL(url).hostname;
          return official && (host === official || host.endsWith("." + official));
        });
        const source = links.find(l => l.provider && l !== own) ?? links.find(l => l !== own);
        const evidence = !official ? "未登记官网" : own?.provider ? "已引用官网" :
          own ? "仅正文提到官网" : links.some(l => l.provider) ? "标注引用中未见官网" : "未取得平台引用";
        return recommendations.map(({ name, quote, reason }) => {
          const text = reason || recommendationSubject(quote, name);
          const topic = topics.find(([, match]) => match.test(text) && !facts.some(f => match.test(f)))
            ?? topics.find(([, match]) => match.test(text));
          return { name, quote, reason, row, source, evidence, own, topic: topic?.[0], advice: topic?.[2] };
        });
      }).sort((a,b) => Number(Boolean(b.source?.provider)) - Number(Boolean(a.source?.provider)));
      const lead = rivalGaps[0];
      const references = new Map<string, UserQuestionSource>();
      for (const id of prompt.originalSources ?? []) {
        const s = originals.get(id);
        if (s && questionKey(s.text) === questionKey(prompt.text)) references.set(referenceKey(s), s);
      }
      const signals = decisionSignals(prompt.text);
      const candidateText = [prompt.text, ...issues.flatMap((i) => i.quotes)].join("\n");
      const gaps = topics
        .filter(([, match]) => match.test(candidateText))
        .map(([topic, match, advice]) => ({
          topic,
          advice,
          fact: facts.find((s) => match.test(s)),
        }));
      const pages = tracePages(issues.map((i) => i.row));
      const reference = pages.find(p => lead?.source?.provider && p.hits.some(h => h.url === lead.source?.url))
        ?? pages.find((p) => p.providers > 0) ?? pages[0];
      const channel = reference ? sourceChannel(new URL(reference.key).hostname) : "官网 FAQ + JSON-LD Schema";
      const priority = labels.some((l) => ["人工核验有误", "负面或明确不推荐", "数字待核", "未提及"].includes(l))
        ? "P0"
        : "P1";
      const hits = samples.filter((s) => s.mentioned).length;
      const inquiry = decisionFor(prompt.text);
      const next = labels.some((l) => l === "人工核验有误" || l === "数字待核")
        ? "先对照原始资料核实差异，确认适用范围后再纠正并复测"
        : labels.includes("负面或明确不推荐") ? "先核实负面说法与适用条件，列明处理措施和最新公开依据，再按原题复测"
        : labels.includes("推荐态度待核验") ? "先核对原文中的推荐对象、条件和否定语句，再决定是否写稿"
        : lead ? [lead.row.engineName + " 明确推荐了" + lead.name + "，" + lead.evidence,
          lead.advice ?? inquiry?.check ?? "逐项对照原题补充可核查的适用条件和例外",
          lead.own?.provider ? "查已引用页能否直接回答原题，更新后按原入口复测" : "把依据补到可公开的原始页面，按原入口复测推荐与同页引用"].join("。")
        : inquiry?.check ?? (gaps.find((g) => !g.fact) ?? gaps[0])?.advice ?? "核对原题、回答和适用的品牌资料，确认缺什么再决定是否补写";
      const contentAdvice = [
        signals.need && "用同场景的可核查案例说明适用范围",
        signals.concern && "逐项回应疑虑，列明限制和例外，不推断是否成交",
        signals.criterion && "按题中选择条件列出同口径对比表，缺少依据的项目标待核",
        labels.includes("提及未推荐") && "对照推荐对象，核对本品牌可证明的差异与适用条件",
      ].filter(Boolean).join("。");
      const action: Omit<ActionItem, "id" | "createdAt"> = {
        brandId: brand.id,
        promptId:prompt.id,
        promptText: prompt.text,
        weakEngines: [...new Set(issues.map((i) => i.row.engineName))],
        recommendedChannel: channel,
        priority,
        status: "todo",
        reason: [labels.join("、"), next, contentAdvice].filter(Boolean).join("。") + "。",
      };
      return {
        prompt,
        samples,
        hits,
        signals,
        references: [...references.values()],
        issues,
        rivalGaps,
        labels,
        natural,
        gaps,
        reference,
        action,
        stage: journey(prompt.text),
        decision: inquiry?.label,
      };
    })
    .sort(
      (a, b) =>
        a.action.priority.localeCompare(b.action.priority) ||
        Number(b.labels.includes("人工核验有误")) - Number(a.labels.includes("人工核验有误")) ||
        Number(b.labels.some(l => /数字待核|负面/.test(l))) - Number(a.labels.some(l => /数字待核|负面/.test(l))) ||
        Number(b.natural) - Number(a.natural) ||
        Number(Boolean(b.rivalGaps.length)) - Number(Boolean(a.rivalGaps.length)) ||
        (b.prompt.originalSources?.length ?? 0) - (a.prompt.originalSources?.length ?? 0) ||
        b.issues.length - a.issues.length,
    );
}

// Rank by independent references, so repeating the same import cannot inflate demand.
export function unansweredVoices(sources: UserQuestionSource[], prompts: MonitorPrompt[], brandId: string) {
  const active = new Set(
    prompts.filter((p) => p.brandId === brandId && p.enabled).map((p) => questionForm(p.text,p.questionKind).followUp ? JSON.stringify([questionKey(p.text),questionKey(p.coreKeyword??"")]) : questionKey(p.text)),
  );
  const questions = new Map<string, { source: (typeof sources)[number]; references: Set<string> }>();
  for (const source of sources) {
    const key = questionForm(source.text).followUp ? JSON.stringify([questionKey(source.text),questionKey(source.core)]) : questionKey(source.text);
    if (source.brandId !== brandId || active.has(key)) continue;
    const group = questions.get(key) ?? { source, references: new Set<string>() };
    if (source.observedOn > group.source.observedOn) group.source = source;
    group.references.add(referenceKey(source));
    questions.set(key, group);
  }
  return [...questions.values()].sort(
    (a, b) => b.references.size - a.references.size || b.source.observedOn.localeCompare(a.source.observedOn),
  );
}
