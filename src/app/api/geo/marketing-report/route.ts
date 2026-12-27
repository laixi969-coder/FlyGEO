import { assertServerKeyBudget, withReportAllowance } from "@/lib/business/entitlements";
import { outcomeCounts, referralStats } from "@/lib/business/referrals";
import { BusinessError } from "@/lib/business/database";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { verdictLabels } from "@/lib/geo/clientReport";
import { questionForm } from "@/lib/geo/questionForm";
import { decisionFor } from "@/lib/geo/userQuestions";
import type { keywordReport } from "@/lib/geo/keywordReport";
import type { PlatformCoverage } from "@/lib/geo/domesticCoverage";
import type { summarizeProbeEvidence } from "@/lib/geo/measurements";
import type { BrandProfile, TextEngineConfig } from "@/types/geo";

interface MarketingReportRequest {
  brand: BrandProfile;
  reportType: "instant" | "monthly";
  periodLabel: string;
  totalProbes: number;
  evidence?: ReturnType<typeof summarizeProbeEvidence>;
  openActions?: string[];
  coverage?: PlatformCoverage[];
  keywords?: ReturnType<typeof keywordReport>;
  workspaceOrigin?: string;
  plannedActions?: Array<{ question: string; reason: string; status: string }>;
  mentionRate: number;
  engineRankings: Array<{
    engineName: string;
    samples: number;
    mentionRate: number;
    avgRank: number | null;
    topCitationDomain: string;
  }>;
  competitorLeaderboard: Array<{
    name: string;
    isSelf: boolean;
    mentions: number;
    sharePct: number;
    avgRank: number | null;
  }>;
  topSourceDomains: Array<{ domain: string; hits: number }>;
  articleSummary: {
    total: number;
    published: number;
    indexed: number;
    retested?: number;
    comparable?: number;
    items: Array<{ title: string; platform: string; status: string; publishedUrl?: string }>;
  };
  referralMonth?: string;
  referralSummary: {
    outcomes?: ReturnType<typeof outcomeCounts>;
    legacy: number;
    totalVisits: number;
    topEngine: string;
    topLandingPath: string;
  };
  negativeReputationCount: number;
  engine?: TextEngineConfig;
}

function reportLink(label: string, raw: string) {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    const href = url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
    return "[" + label + " · " + url.hostname + "](" + href + ")";
  } catch { return ""; }
}

function outcomeSummary({ outcomes }: MarketingReportRequest["referralSummary"]) {
  if (!outcomes || !(outcomes.leads + outcomes.orders)) return "本期暂无已授权的业务登记，独立访客数和成交结果未知。";
  return `按北京时间和业务发生时间，授权登记有效咨询 ${outcomes.leads} 条，其中关联访问 ${outcomes.linkedLeads} 条。已成交订单 ${outcomes.orders} 笔，其中关联访问 ${outcomes.linkedOrders} 笔。无法归因 ${outcomes.unmatched} 条（咨询与订单合计）。仅统计人工核实登记的业务，关联不能证明 AI 引流促成成交。`;
}

function measuredReport(body: MarketingReportRequest, evidence: NonNullable<MarketingReportRequest["evidence"]>) {
  const { brand, articleSummary, reportType } = body;
  const { discovery, branded, product, models, questions } = evidence;
  const total = discovery.total + branded.total + product.total + (evidence.followUps?.total??0);
  const fraction = (n: number, d: number) => d ? `${n}/${d}` : "未抽样";
  const tableCell = (value: string) => value.replace(/\|/g, "｜").replace(/[\r\n]+/g, " ");
  const linked = models.reduce((n, m) => n + m.linkedAnswers, 0);
  const cited = models.reduce((n, m) => n + m.citedAnswers, 0);
  const searched = models.reduce((n, m) => n + m.confirmedSearches, 0);
  const coverage = body.coverage;
  const complete = coverage?.filter((r) => r.full).length ?? 0;
  const coverageLabel = coverage?.length ? `国内七家中有 ${complete}/7 家答齐当前启用的 ${coverage[0].requiredQuestions} 道题。` : "";
  const executiveSummary = coverageLabel + `${models.length} 个取样入口共返回 ${total} 条真实回答，覆盖 ${questions.length} 道题。${evidence.followUps?.total ? "其中 "+evidence.followUps.total+" 条需上文，单列观察。" : ""}自然问句品牌提及为 ${fraction(discovery.hits, discovery.total)}，其中明确推荐为 ${fraction(discovery.recommended, discovery.total)}，有推荐序号的为 ${fraction(discovery.ranked, discovery.total)}。点名问句品牌提及为 ${fraction(branded.hits, branded.total)}。仅给产品名时回答提及母品牌为 ${fraction(product.hits, product.total)}。共有 ${linked} 条回答带来源网址，${cited} 条带服务商标注的引用网址。`;
  const products = brand.archive?.products ?? [];
  const inquiry = body.keywords?.find(q => q.enabled && q.originalCount > 0 && decisionFor(q.text));
  const check = inquiry && decisionFor(inquiry.text)?.check;
  const actions = body.openActions ?? [];
  const peers = body.competitorLeaderboard.filter((c) => !c.isSelf);
  const publicSources = brand.sources.filter((s) => s.verified && /^https?:\/\//i.test(s.url || ""));
  const lines = [
    `# ${brand.name} · GEO 优化报告`, "", body.periodLabel, "",
    "## 实测结论", "", executiveSummary, "",
    ...(evidence.unknownChannels ? [`另有 ${evidence.unknownChannels} 份历史回答的取样渠道未知，未纳入本报告统计。`, ""] : []),
    reportType === "instant" ? "即时报告按模型和问句取最近一批成功的 API 回答，官网和应用按会话计数。每个分母均为对应类型的实际回答数。"
      : "月度报告按所选月份汇总成功回答。每个分母均为对应类型的实际回答数。",
    "自然问句不含品牌名称或已登记别名。点名问句检查品牌识别。仅给产品名的品牌词问句单列，检查产品与所属品牌的关联。失败调用与本地模拟均排除。", "",
    ...(coverage?.length ? ["## 国内七家测评覆盖", "", coverageLabel, "",
      "| 平台 | 达标题数 | API 有回答的题数 | 官网有回答的题数 | 状态 |", "| --- | --- | --- | --- | --- |",
      ...coverage.map((r) => `| ${r.name} | ${r.answeredQuestions}/${r.requiredQuestions} | ${r.apiQuestions} | ${r.webQuestions} | ${r.full ? "已完成" : r.answeredQuestions ? "部分完成" : "未测"} |`), "",
      "每道题至少取得一次完整回答才计入覆盖。API 栏记录模型接口，官网栏只记录官方网页对话。报告仅将已取得的回答纳入提及率分母。产品归属是否回答正确，需要对照原文核验。", ""] : []),
    "## 品牌与业务", "", brand.factCard?.definition || brand.summary,
    ...(products.length ? ["", ...products.map((p) => `- ${p.name}｜${p.description}`)] : []),
    "", `档案中有 ${publicSources.length} 个同时具备网址和已核验标记的来源。已登记 ${brand.archive?.faqs.length ?? 0} 条品牌问答，${brand.archive?.cases.length ?? 0} 个客户案例。`, "",
    ...(body.keywords?.length ? ["## 用户常问", "",
      "按当前题库关联的原话记录数排列，单条记录也列出。记录数不能推算全网搜索量或购买意愿。未关联原话的拓展题单列在完整清单。",
      ...(body.keywords.some(q=>q.originalCount>0) ? body.keywords.filter(q=>q.originalCount>0).sort((a,b)=>b.originalCount-a.originalCount).map(q=>"- "+tableCell(q.text)+" · "+q.originalCount+" 条原话记录") : ["尚无已关联的用户原话。"]),
      "", "## 核心词、长尾词、场景词与提问全表", "",
      "平台数字为提及母品牌的回答数 / 实际回答数。场景词按原文提取或人工标注。词表是当前配置，取样结果仅限报告期间。",
      "", "| 核心词 | 长尾词 | 场景词 | 提问原文 | 问法依据 | 意图 | 平台提及 / 回答 |", "| --- | --- | --- | --- | --- | --- | --- |",
      ...body.keywords.map((q) => "| " + [q.core || "待补", q.longTail || "待补",(q.scenes??[]).join("、")||"待补",q.text, (q.basis || "未记录")+(questionForm(q.text,q.questionKind).tags.length?" · "+questionForm(q.text,q.questionKind).tags.join("、"):"")+(q.derived?" · 原题提取"+q.derived:"")+(!q.enabled?" · 候选":""), q.intent,
        q.platforms.map((p) => p.name + " " + p.mentions + "/" + p.total).join("、") || (q.enabled ? "待测" : "候选 · 待测")].map(tableCell).join(" | ") + " |"),
      ""] : []),
    "## 取样入口明细", "", "| 模型或官网入口 | 自然提及 | 自然明确推荐 / 有推荐序号 | 点名提及 | 产品题提及母品牌 | 有网址的回答 | 有服务商引用网址 | 有检索回执 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...models.map((m) => {
      const n = m.discovery.total + m.branded.total + m.product.total + (m.followUps?.total??0);
      const entry = m.channel === "api" ? `${m.connection} API · ${m.model}` : (m.channel === "official_app" ? "应用 · " : "官网 · ") + m.model;
      return `| ${tableCell(entry)} | ${fraction(m.discovery.hits, m.discovery.total)} | ${fraction(m.discovery.recommended, m.discovery.total)} · ${fraction(m.discovery.ranked, m.discovery.total)} | ${fraction(m.branded.hits, m.branded.total)} | ${fraction(m.product.hits, m.product.total)} | ${fraction(m.linkedAnswers, n)} | ${fraction(m.citedAnswers, n)} | ${fraction(m.confirmedSearches, n)} |`;
    }), "", `服务商返回检索证据的回答为 ${searched}/${total}。仅统计有明确推荐依据的序号。回答中的网址和平台引用需逐条核对品牌、适用条件与有效期。`, "",
    "## 问句明细", "", "| 实测问句 | 类型 | 品牌提及 | 明确推荐 | 有推荐序号 |", "| --- | --- | --- | --- | --- |",
    ...questions.map((q) => `| ${tableCell(q.question)} | ${q.followUp ? "需上文" : q.branded ? "点名" : q.product ? "产品归属" : "自然"} | ${fraction(q.hits, q.total)} | ${fraction(q.recommended, q.total)} | ${fraction(q.ranked, q.total)} |`), "",
    ...(evidence.reviews.length ? ["## 原文核验记录", "", ...evidence.reviews.map((r) => `- ${r.model}｜${r.question}｜${verdictLabels[r.verdict] || "历史核验"}${r.note ? "｜" + r.note : ""}`), ""] : []),
    "## 信源与参照品牌", "",
    ...(body.topSourceDomains.length ? body.topSourceDomains.map((d) => `- ${d.domain} 在回答中出现 ${d.hits} 次。`) : ["本次回答未返回可提取的来源网址。"]),
    "", ...(peers.length ? peers.map((c) => `- 已跟踪的参照品牌「${c.name}」被提及 ${c.mentions} 次。`) : ["尚未登记可比较的品牌名单，竞对排名与声量占比暂缺。"]),
    "", "## 已有资产与后续行动", "",
    `建稿 ${articleSummary.total} 篇，登记发布 ${articleSummary.published} 篇，复测 ${articleSummary.retested ?? "待核"} 篇，其中可比 ${articleSummary.comparable ?? "待核"} 篇，服务商同页引用 ${articleSummary.indexed} 篇。工作台目前有 ${actions.length} 项待办或进行中的行动。`,
    ...articleSummary.items.map((a) => `- ${a.title} · ${a.status}${a.publishedUrl ? " · " + a.publishedUrl : "（尚无发布链接）"}`), "",
    ...(body.plannedActions?.length ? body.plannedActions.map((a) => {
      const q = body.keywords?.find((row) => row.text === a.question);
      return "- " + (q?.longTail || a.question) + "｜" + a.status + "｜" + a.reason;
    }) : actions.map((prompt) => `- 已加入行动清单｜${prompt}`)), "",
    inquiry && check
      ? `1. 针对原话「${tableCell(inquiry.text)}」，${check}。`
      : "1. 先找一条可回查的咨询，核对当时的场景、具体要求与后续选择。缺记录的部分保留为未知。",
    "2. 对照该题的回答和商家资料。若缺少依据，先查原始记录。只有现行条件可核验、获准公开且回答确有遗漏时，再补充说明。",
    "3. 保持问句、地区、模型版本和抽样条件一致复测，分别记录提及和引用。提及变化无法单独证明发稿效果或成交变化。", "",
    ...(articleSummary.published === 0 && reportType === "instant" ? ["本轮记录为优化前基线，发布后复测和可见度变化待记录。", ""] : []),
    body.referralSummary.totalVisits
      ? `${reportType === "monthly" ? "本月（北京时间）" : "累计"}已记录 ${body.referralSummary.totalVisits} 条 AI 引流事件，主要来源为 ${body.referralSummary.topEngine}，事件最多的落地页为 ${tableCell(body.referralSummary.topLandingPath)}。`
      : "未取得本期可识别的 AI 引流事件。",
    "", outcomeSummary(body.referralSummary),
    ...(body.referralSummary.legacy ? [`另有 ${body.referralSummary.legacy} 条旧记录无法区分测试与访问，已排除。`] : []),
    "", ...(body.keywords?.length ? ["## 逐题回答与来源", "",
      "工作台原文链接可在保存本报告的 FlyGEO 工作区打开。官网会话可能要求登录。回答里的网址需要核对能否证明产品归属。",
      "", ...body.keywords.filter((q) => q.samples.length).flatMap((q) => ["### " + q.text, "",
        ...q.samples.map((r) => {
          const refs = [r.conversation ? reportLink("官网会话", r.conversation) : "",
            ...r.providerLinks.map((href) => reportLink("服务商引用", href)),
            ...r.links.filter((href) => !r.providerLinks.includes(href)).map((href) => reportLink("回答中的网址", href))].filter(Boolean);
          const recordLink = body.workspaceOrigin ? reportLink("工作台原文", body.workspaceOrigin + "/probes#answer-" + encodeURIComponent(r.id)) : "";
          const observed = [r.model, r.channel==="api"?"模型 API":r.channel==="official_web"?"官网":r.channel==="official_app"?"应用":"渠道未知", r.date, r.mentioned === undefined ? "" : r.mentioned ? "提及母品牌" : "未提及母品牌"];
          return "- " + observed.filter(Boolean).join(" · ") + " · " + (recordLink || r.id) + (refs.length ? " · " + refs.join(" · ") : " · 无来源网址");
        }), ""]), ""] : []),
  ];
  return { executiveSummary, markdownContent: lines.join("\n"), providerMode: "live", modelUsed: "FlyGEO 实测统计" };
}

function buildMarkdownReport(
  body: MarketingReportRequest,
  executiveSummary: string,
  strategicRecommendations: string
): string {
  const {
    brand,
    reportType,
    periodLabel,
    totalProbes,
    mentionRate,
    engineRankings,
    competitorLeaderboard,
    topSourceDomains,
    articleSummary,
    referralSummary,
    negativeReputationCount,
  } = body;

  const reportKindLabel = reportType === "monthly" ? "月度 GEO 营销复盘报告" : "即时 GEO 营销诊断报告";
  const hasPeers = competitorLeaderboard.some((c) => !c.isSelf);

  const lines: string[] = [
    `# ${brand.name} · ${reportKindLabel}（${periodLabel}）`,
    "",
    `> 生成时间：${new Date().toLocaleString("zh-CN", { hour12: false })} ｜ 目标市场：${brand.market === "global" ? "海外市场" : "国内市场"} · ${brand.region} ｜ 监测品词：${brand.categories.join("、")}`,
    "",
    "## 一、管理层执行摘要",
    executiveSummary,
    "",
    "## 二、曝光与引流记录",
    `| 指标 | 本期数值 | 说明 |`,
    `| :--- | :--- | :--- |`,
    `| 累计多引擎实测次数 | ${totalProbes} 次 | 覆盖 ${engineRankings.length} 个主流 AI 引擎 |`,
    `| 品牌综合 AI 提及率 | ${mentionRate}% | 按全部问句汇总，未按题型分组 |`,
    `| 已生成 / 已发布 / 已引用稿件 | ${articleSummary.total} / ${articleSummary.published} / ${articleSummary.indexed} 篇 | 按稿件记录汇总 |`,
    `| AI 引流事件 | ${referralSummary.totalVisits || "尚无事件记录"} | 主力来源：${referralSummary.topEngine || "待接入"}（Top 落地页：${referralSummary.topLandingPath || "/"}） |`,
    `| 标记为负面的口碑 | ${negativeReputationCount} 条 | 逐条核实原文和处理情况 |`,
    "",
    outcomeSummary(referralSummary), "",
    "## 三、各 AI 引擎完整排名表",
    `| AI 引擎 | 探测样本 | 品牌提及率 | 平均出现位次 | 最高频来源域名 |`,
    `| :--- | ---: | ---: | ---: | :--- |`,
    ...(engineRankings.length > 0
      ? engineRankings.map(
          (e) =>
            `| ${e.engineName} | ${e.samples} | ${e.mentionRate}% | ${e.avgRank !== null ? `#${e.avgRank}` : "未上榜"} | ${e.topCitationDomain || "—"} |`
        )
      : ["| 暂无引擎探测数据 | 0 | 0% | — | — |"]),
    "",
    "## 四、完整竞对名单与声量格局",
    `| 排名 | 品牌名称 | 类型 | 提及次数 | 声量占比 | 平均出现位次 |`,
    `| ---: | :--- | :--- | ---: | ---: | ---: |`,
    ...(hasPeers
      ? competitorLeaderboard.map(
          (c, i) =>
            `| #${i + 1} | ${c.isSelf ? `**${c.name}**` : c.name} | ${c.isSelf ? "本品" : "竞品"} | ${c.mentions} | ${c.sharePct}% | ${c.avgRank !== null ? `#${c.avgRank}` : "—"} |`
        )
      : ["| — | 可比较的品牌名单待确认 | — | — | — | — |"]),
    "",
    "## 五、回答中的来源域名",
    ...(topSourceDomains.length > 0
      ? topSourceDomains.slice(0, 12).map((d, i) => `${i + 1}. \`${d.domain}\`（页面出现 ${d.hits} 次）`)
      : ["- 暂未采集到外部引用信源域名，建议开启联网探测引擎重新扫描"]),
    "",
    "## 六、已产出的 GEO 稿件与收录复测明细",
    ...(articleSummary.items.length > 0
      ? articleSummary.items.map(
          (a, i) =>
            `${i + 1}. [${a.platform}] ${a.title}（状态：${a.status}${a.publishedUrl ? ` · ${a.publishedUrl}` : ""}）`
        )
      : ["- 暂无已记录稿件，可前往「稿件工坊」基于事实卡生成首批优化内容"]),
    "",
    "## 七、下阶段优化策略与行动建议",
    strategicRecommendations,
    "",
    "---",
    "*本报告由 FlyGEO Studio 自动汇总生成，支持导出 Markdown、CSV 完整排名数据表及打印另存为 PDF。*",
  ];

  return lines.join("\n");
}

async function generateReport(body: MarketingReportRequest) {
  const { brand, reportType, engineRankings, competitorLeaderboard, engine } = body;
  if (body.evidence) return measuredReport(body, body.evidence);

  const fallbackSummary = `本期「${brand.name}」收到 ${body.totalProbes} 条探测回答，综合提及率为 ${body.mentionRate}%。旧版汇总未按问句类型分组，自然发现和点名识别需查看逐题记录。`;
  const fallbackRecs = [
    "1. 将未点名、公司点名和产品归属问句分别保存，建立可比较的基线。",
    "2. 根据原始回答核对产品归属，补充有出处的功能说明、产品演示和案例。",
    "3. 使用相同引擎与问句复测，并逐项核对关联页面。",
  ].join("\n");

  let executiveSummary = fallbackSummary;
  let strategicRecommendations = fallbackRecs;
  let providerMode: "demo" | "live" = "demo";
  let modelUsed = "FlyGEO Grounded Report Engine";

  if (engine && isEngineLive(engine)) {
    try {
      const prompt = `你是一位资深 GEO（生成式引擎优化）首席顾问。请基于以下真实监测数据，为品牌「${brand.name}」撰写${
        reportType === "monthly" ? "月度营销复盘报告" : "即时营销诊断报告"
      }的【管理层执行摘要】与【下阶段行动建议】。

核心数据：
- 综合提及率：${body.mentionRate}%（共 ${body.totalProbes} 次探测）
- 各引擎表现：${engineRankings.map((e) => `${e.engineName}(提及率${e.mentionRate}%, 均排${e.avgRank ?? "未上榜"})`).join("；")}
- 竞对榜单：${competitorLeaderboard.some((c) => !c.isSelf) ? competitorLeaderboard.map((c) => `${c.name}${c.isSelf ? "[本品]" : ""}(提及${c.mentions}次, 占比${c.sharePct}%)`).join("；") : "可比较的名单待确认"}
- 高频引用信源：${body.topSourceDomains.slice(0, 6).map((d) => `${d.domain}(${d.hits}次)`).join("、") || "暂无"}
- 已产出/发布/引用稿件：${body.articleSummary.total}/${body.articleSummary.published}/${body.articleSummary.indexed} 篇
- AI 引流事件：${body.referralSummary.totalVisits} 次（主力：${body.referralSummary.topEngine || "待接入"}）
- 负面口碑风险数：${body.negativeReputationCount} 条

请严格返回如下 JSON（不要输出多余解释）：
{
"executiveSummary": "120-200字的高管级结论摘要，点明亮点、核心差距和最大机会",
"strategicRecommendations": "3-4条可执行的 Markdown 编号行动建议，结合弱势引擎与竞对差距"
}`;

      const res = await callTextEngine({
        engine,
        systemPrompt: "只输出合法 JSON。按实际回答数说明提及和列表位次，不推断推荐、顾客动机、人数、成交或因果。无从核实时说明未知，建议先核实相关原话、商家资料和公开权限。",
        userPrompt: prompt,
        temperature: 0.4,
        maxTokens: 1000,
      });
      const match = res.text.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as {
          executiveSummary?: string;
          strategicRecommendations?: string;
        };
        if (parsed.executiveSummary?.trim()) executiveSummary = parsed.executiveSummary.trim();
        if (parsed.strategicRecommendations?.trim()) {
          strategicRecommendations = parsed.strategicRecommendations.trim();
        }
        providerMode = "live";
        modelUsed = res.model;
      }
    } catch {
      // Gracefully fall back to data-grounded report
    }
  }

  const markdownContent = buildMarkdownReport(body, executiveSummary, strategicRecommendations);

  return { executiveSummary, markdownContent, providerMode, modelUsed };
}

async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as MarketingReportRequest;
    if (!body?.brand?.name) {
      return NextResponse.json({ ok: false, error: "缺少品牌信息" }, { status: 400 });
    }
    body.reportType ??= "instant";
    if (!["instant", "monthly"].includes(body.reportType)) {
      return NextResponse.json({ ok: false, error: "报告类型无效" }, { status: 400 });
    }
    if (body.evidence && !body.evidence.models?.length) {
      return NextResponse.json({ ok: false, error: "缺少真实模型回答" }, { status: 400 });
    }
    if (body.engine && isEngineLive(body.engine) && customerId && !body.engine.apiKey?.trim() && body.engine.id !== "ollama") {
      assertServerKeyBudget(customerId, 1);
    }
    const month = body.reportType === "monthly" ? body.referralMonth || body.periodLabel?.match(/^\d{4}-\d{2}/)?.[0] : undefined;
    // Client-side caches can be partial, stale or include old test beacons.
    const stats = body.brand.id && (body.reportType !== "monthly" || month)
      ? referralStats(body.brand.id, customerId, month) : undefined;
    body.referralSummary = {
      outcomes: stats ? outcomeCounts(stats.trackingId, stats.first, stats.last) : undefined,
      totalVisits: stats?.total ?? 0, legacy: stats?.legacy ?? 0,
      topEngine: stats?.byEngine[0]?.engine ?? "", topLandingPath: stats?.byLanding[0]?.path ?? "",
    };
    const report = await withReportAllowance(customerId, body.reportType, () => generateReport(body));
    return NextResponse.json({ ok: true, ...report });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "营销报告生成失败" },
      { status: err instanceof BusinessError ? err.status : err instanceof SyntaxError || err instanceof TypeError ? 400 : 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
