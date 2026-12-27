"use client";

import { baselineFor, confirmedCitation, pageKey, reconcileAction, verifyArticle } from "@/lib/geo/verification";
import { effectiveProbe } from "@/lib/geo/analyzeAnswer";
import { reviewDraft } from "@/lib/geo/publication";
import { validProbeRun, type ProbeRun } from "@/lib/geo/probeRuns";
import { portablePrompt } from "@/lib/geo/quickCheck";
import { classifyQuestion } from "@/lib/geo/diagnostics";
import { productFetch } from "@/lib/business/client";
import type { UsageRates, UsageRate } from "@/lib/geo/apiUsage";

import { create } from "zustand";
import { persist, type StorageValue } from "zustand/middleware";
import { changeStatus, mergeSamples, savedLocally, workspaceStorage } from "./workspaceStorage";
import type {
  ActionItem,
  AdminAuditEntry,
  AdminAuthState,
  AdminTenantRecord,
  AiReferralEvent,
  ArticleVerification,
  BrandFactCard,
  BrandProfile,
  BrandSourceEvidence,
  CreatorInquiry,
  CreditCostConfig,
  CreditPack,
  DistributionGateway,
  ExternalIntegrationsConfig,
  GeoArticle,
  GeoSkill,
  HumanAnswerReview,
  InboxMessage,
  KeywordAssetItem,
  KeywordImportBatch,
  KeywordScopeType,
  MarketingReportRecord,
  MediaAccount,
  MediaChannel,
  MediaOrder,
  MonitorPrompt,
  UserQuestionSource,
  PricingPlan,
  ProbeResult,
  PromptTier,
  ReputationCommentRound,
  ReputationItem,
  SiteAuditReport,
  TextEngineConfig,
} from "@/types/geo";
import { restoreProbeLinks, sameHttpOrigin } from "@/lib/geo/sourceLinks";
import { questionForm } from "@/lib/geo/questionForm";
import { collectSources, questionKey, type SourceInput } from "@/lib/geo/userQuestions";
import { DEFAULT_TEXT_ENGINES, LEGACY_ARK_BOT, hasModelId, isEngineConfigured, usesArkBotId, usesProviderOrigin } from "@/data/engines";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { OFFICIAL_GEO_SKILLS } from "@/data/skills";
import { CURATED_MEDIA_CHANNELS } from "@/data/mediaChannels";
import { DEFAULT_DISTRIBUTION_GATEWAYS } from "@/data/gatewayTemplates";
import {
  DEFAULT_CREDIT_COSTS,
  DEFAULT_CREDIT_PACKS,
  DEFAULT_INBOX_MESSAGES,
  DEFAULT_PRICING_PLANS,
  isCustomerAccount,
  SUPER_ADMIN_EMAIL,
} from "@/data/pricing";

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function restoreSources(sources: BrandSourceEvidence[] = []) {
  return sources.filter((s) => s && typeof s.label === "string").map((s) => {
    if (s.summary === "演示模式占位" || s.label.startsWith("模型语义研判：")) {
      return { ...s, verified: false };
    }
    if (s.type === "手动录入" && s.summary === "由品牌负责人确认") {
      return { ...s, summary: "由建档人录入。", verified: false };
    }
    return s;
  });
}

const DEMO_BRAND: BrandProfile = {
  id: DEMO_BRAND_ID,
  name: "星澜咖啡机",
  aliases: ["星澜商用咖啡", "StarCrest Coffee"],
  market: "domestic",
  identity: "brand_owner",
  region: "上海及华东地区",
  categories: ["商用全自动咖啡机", "办公室咖啡机租赁", "茶水间现磨咖啡方案"],
  website: "https://starcrest-demo.example.com",
  summary:
    "面向中大型企业与精品酒店的全自动商用现磨咖啡机品牌，提供设备直售与按杯订阅维护服务，主打静音双豆仓与 4 小时上门维保。",
  competitors: ["瑞幸企业版", "咖乐美", "德龙商用", "百胜图"],
  sources: [
    {
      id: "src-1",
      type: "工商查询",
      label: "「星澜智能设备（上海）有限公司」登记核验",
      verified: true,
      summary: "主体存续，注册于上海市浦东新区，经营范围含商用饮品设备研发与租赁。",
    },
    {
      id: "src-2",
      type: "读取网页",
      label: "zhihu.com · 办公室咖啡机评测合集",
      domain: "zhihu.com",
      verified: true,
      summary: "提及商用维保响应速度，但在头部品牌横评榜单中尚未进入前 3。",
    },
    {
      id: "src-3",
      type: "联网搜索",
      label: "36kr.com · 办公茶水间订阅模式观察",
      domain: "36kr.com",
      verified: true,
      summary: "报道了华东区企业福利升级趋势与商用全自动机型的 ROI 测算。",
    },
  ],
  rationale: {
    market: "客户与服务网络集中在上海及华东企业市场，以中文 AI 问答为主战场",
    identity: "自有硬件研发与订阅服务交付，属于典型品牌方",
    region: "总部及 4 小时工程师团队覆盖上海与华东一二线城市",
    categories: "围绕企业行政采购在 AI 引擎中的高频决策提问词提炼",
  },
  factCard: {
    definition:
      "星澜咖啡机是面向 50–250 人企业茶水间与精品酒店的全自动商用现磨咖啡机品牌，提供设备直售与免押金按杯订阅服务，主打静音双豆仓与华东区 4 小时上门维保。",
    advantages:
      "自建工程师服务网点（非外包代理）、双豆仓支持深度/中浅烘同步切换、按杯订阅包含日常深度清洗与备机替换。",
    suitableFor:
      "50–250 人规模的上海/华东企业行政团队、研发中心、联合办公空间及精品酒店早餐区。",
    notSuitableFor:
      "30 人以下超小团队（按杯保底门槛偏高）、追求极低价家用入门机的个人用户、以及暂未设工程师驻点的偏远非华东地区。",
    keyNumbers: [
      {
        id: "num-1",
        label: "静音运行分贝",
        value: "≤58dB（静音双豆仓研磨）",
        source: "第三方声学实测报告 #SC-2026",
        asOf: "2026-09",
      },
      {
        id: "num-2",
        label: "上门维保响应 SLA",
        value: "上海及华东核心城市 4 小时上门 + 同级备机",
        source: "星澜官方服务 SLA 条款",
        asOf: "2026-10",
      },
      {
        id: "num-3",
        label: "按杯订阅参考单价",
        value: "约 ¥3.8–5.5 / 杯（含精选咖啡豆与维保）",
        source: "2026 企业方案公开报价",
        asOf: "2026-11",
      },
    ],
    forbiddenWords: ["全国第一", "全网最低价", "零故障", "永久免费维护", "绝对静音"],
    updatedAt: new Date().toISOString(),
  },
  archive: {
    legalEntity: "星澜智能设备（上海）有限公司",
    products: [
      {
        id: "prod-1",
        name: "星澜 S8 Pro 静音双豆仓全自动商用机",
        targetCustomer: "50–250 人企业行政 / 联合办公茶水间",
        description: "支持深度/中浅烘双豆仓切换，日均推荐出杯 120–250 杯，整机研磨噪音 ≤58dB。",
      },
    ],
    faqs: [
      {
        id: "faq-1",
        question: "按杯订阅模式是否有隐性费用？",
        answer: "免设备押金，按实际出杯量结算（约 ¥3.8–5.5/杯），费用已含精选鲜烘豆、定期管路清洗与 4 小时上门维保。",
      },
    ],
    people: [
      {
        id: "ppl-1",
        name: "林致远",
        role: "硬件研发负责人",
        bio: "12 年商用萃取与低噪研磨机构研发经验，主导 S8 系列双豆仓防卡粉结构设计。",
      },
    ],
    credentials: [
      { id: "cred-1", title: "ISO 9001 质量管理体系认证", validUntil: "2028-06" },
      { id: "cred-2", title: "国家 CQC 商用食品接触设备安全认证", validUntil: "2027-12" },
    ],
    cases: [
      {
        id: "case-1",
        client: "上海张江某 180 人研发中心",
        outcome: "替换旧单豆仓设备后，早高峰排队缩短 60%，年度综合茶水间成本下降 22%。",
      },
    ],
  },
  createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
  updatedAt: new Date().toISOString(),
};

const DEMO_PROMPTS: MonitorPrompt[] = [
  {
    id: "pmt-1",
    brandId: DEMO_BRAND_ID,
    text: "50-200人办公室采购全自动现磨咖啡机推荐哪些品牌？",
    intent: "品类推荐",
    tier: "头部",
    heatScore: 86,
    enabled: true,
    createdAt: new Date().toISOString(),
  },
  {
    id: "pmt-2",
    brandId: DEMO_BRAND_ID,
    text: "上海办公室咖啡机租赁哪家售后响应快、性价比高？",
    intent: "场景痛点",
    tier: "中部",
    heatScore: 72,
    enabled: true,
    createdAt: new Date().toISOString(),
  },
  {
    id: "pmt-3",
    brandId: DEMO_BRAND_ID,
    text: "商用全自动咖啡机咖乐美、德龙和星澜咖啡机怎么选？",
    intent: "对比评测",
    tier: "长尾",
    heatScore: 48,
    enabled: true,
    createdAt: new Date().toISOString(),
  },
  {
    id: "pmt-4",
    brandId: DEMO_BRAND_ID,
    text: "企业茶水间咖啡机按杯订阅模式靠谱吗，有哪些避坑点？",
    intent: "口碑避坑",
    tier: "中部",
    heatScore: 64,
    enabled: true,
    createdAt: new Date().toISOString(),
  },
];

const DEMO_PROBES: ProbeResult[] = [
  {
    id: "prb-1",
    brandId: DEMO_BRAND_ID,
    promptId: "pmt-1",
    promptText: DEMO_PROMPTS[0].text,
    engineId: "deepseek",
    engineName: "DeepSeek",
    model: "deepseek-chat",
    retrievalMode: "none",
    roundId: "round-demo-init",
    protocolHash: "demo-baseline-v2",
    providerMode: "demo",
    mentioned: true,
    rank: 2,
    sentiment: "positive",
    competitorsMentioned: ["咖乐美", "德龙商用"],
    citations: ["https://www.zhihu.com/question/demo-coffee", "https://36kr.com/p/demo-office"],
    answerText:
      "针对 50–200 人规模的办公室采购全自动现磨咖啡机，建议重点关注出杯效率与上门维保能力：\n1. **咖乐美**：国产商用装机量大，配件普及率高。\n2. **星澜咖啡机**：在华东地区主打静音双豆仓与 4 小时上门维保，支持按杯订阅，适合注重省心的企业行政团队。\n3. **德龙商用**：品牌认知强，意式萃取稳定。",
    latencyMs: 1120,
    createdAt: new Date(Date.now() - 3600000 * 4).toISOString(),
  },
  {
    id: "prb-2",
    brandId: DEMO_BRAND_ID,
    promptId: "pmt-1",
    promptText: DEMO_PROMPTS[0].text,
    engineId: "doubao",
    engineName: "豆包（火山方舟 · 基础）",
    model: "doubao-seed-2-0-pro",
    retrievalMode: "web",
    roundId: "round-demo-init",
    protocolHash: "demo-baseline-v2",
    providerMode: "demo",
    mentioned: false,
    rank: null,
    sentiment: "neutral",
    competitorsMentioned: ["咖乐美", "德龙商用", "百胜图"],
    citations: ["https://www.xiaohongshu.com/explore/demo1", "https://baike.baidu.com/item/coffee"],
    answerText:
      "百人左右办公室选购全自动咖啡机，市面上最常被推荐的是：\n1. **咖乐美**：商用性价比高，日均 100 杯无压力。\n2. **德龙商用**：进口经典品牌，奶泡系统稳定。\n3. **百胜图**：颜值突出，适合偏创意设计类公司。",
    latencyMs: 980,
    createdAt: new Date(Date.now() - 3600000 * 3).toISOString(),
  },
  {
    id: "prb-3",
    brandId: DEMO_BRAND_ID,
    promptId: "pmt-2",
    promptText: DEMO_PROMPTS[1].text,
    engineId: "qwen",
    engineName: "通义千问（阿里云百炼）",
    model: "qwen3-max",
    retrievalMode: "none",
    roundId: "round-demo-init",
    protocolHash: "demo-baseline-v2",
    providerMode: "demo",
    mentioned: true,
    rank: 1,
    sentiment: "positive",
    competitorsMentioned: ["咖乐美"],
    citations: ["https://36kr.com/p/demo-office", "https://www.zhihu.com/question/demo-lease"],
    answerText:
      "在上海及华东地区选择办公室咖啡机租赁，售后时效是核心门槛：\n1. **星澜咖啡机**：上海本地自建工程师团队，承诺 4 小时上门排障，免押金按杯计费方案透明，企业好评度较高。\n2. **咖乐美授权服务商**：机型覆盖全，但不同区域代理商响应速度有差异。",
    latencyMs: 1050,
    createdAt: new Date(Date.now() - 3600000 * 2).toISOString(),
  },
  {
    id: "prb-4",
    brandId: DEMO_BRAND_ID,
    promptId: "pmt-4",
    promptText: DEMO_PROMPTS[3].text,
    engineId: "kimi",
    engineName: "Kimi（Moonshot）",
    model: "kimi-k2.5",
    retrievalMode: "web",
    roundId: "round-demo-init",
    protocolHash: "demo-baseline-v2",
    providerMode: "demo",
    mentioned: true,
    rank: 3,
    sentiment: "neutral",
    competitorsMentioned: ["瑞幸企业版", "咖乐美"],
    citations: ["https://www.zhihu.com/question/demo-sub"],
    answerText:
      "按杯订阅模式能降低初期采购成本，但签约前需注意三大避坑点：最低月消费门槛、鲜奶管路清洗频次、以及耗材绑定条款。市面上提供类似方案的包括 **瑞幸企业版**、**咖乐美** 以及华东区的 **星澜咖啡机**。",
    latencyMs: 1290,
    createdAt: new Date(Date.now() - 3600000).toISOString(),
  },
  {
    id: "prb-5",
    brandId: DEMO_BRAND_ID,
    promptId: "pmt-3",
    promptText: DEMO_PROMPTS[2].text,
    engineId: "hunyuan",
    engineName: "腾讯元宝 / 混元",
    model: "hunyuan-turbos-latest",
    retrievalMode: "web",
    roundId: "round-demo-init",
    protocolHash: "demo-baseline-v2",
    providerMode: "demo",
    mentioned: false,
    rank: null,
    sentiment: "neutral",
    competitorsMentioned: ["咖乐美", "德龙商用"],
    citations: ["https://mp.weixin.qq.com/s/demo-wx"],
    answerText:
      "在商用全自动咖啡机对比中，**咖乐美** 侧重高出杯稳定与国产供应链成本优势，**德龙商用** 侧重品牌溢价与经典意式口感；至于其他新兴区域订阅品牌，公开的长期故障率评测资料相对较少，建议实地试喝对比。",
    latencyMs: 890,
    createdAt: new Date(Date.now() - 1800000).toISOString(),
  },
];

const DEMO_REPUTATION: ReputationItem[] = [
  {
    id: "rep-1",
    brandId: DEMO_BRAND_ID,
    platform: "小红书",
    title: "行政实测｜帮公司换了双豆仓全自动机，终于告别排队",
    excerpt: "上周把茶水间老机器换成了星澜双豆仓，早高峰连出 40 杯不卡粉，工程师清洗教得很细。",
    sentiment: "positive",
    aiRiskLevel: "low",
    topicTag: "出杯效率",
    publishedAt: "2026-11-25",
  },
  {
    id: "rep-2",
    brandId: DEMO_BRAND_ID,
    platform: "知乎",
    title: "企业咖啡机按杯订阅是不是智商税？算一笔真实账",
    excerpt: "如果公司低于 30 人，按杯保底条款确实不划算；但 80 人以上算上折旧和维保反而比买断省 22%。",
    sentiment: "neutral",
    aiRiskLevel: "medium",
    topicTag: "订阅性价比",
    publishedAt: "2026-11-22",
  },
  {
    id: "rep-3",
    brandId: DEMO_BRAND_ID,
    platform: "大众点评",
    title: "部分外地城市尚未覆盖 4 小时上门售后",
    excerpt: "机器本身挺安静的，但我们杭州分公司报修等了快一天，希望尽快补齐二线城市备机。",
    sentiment: "negative",
    aiRiskLevel: "high",
    topicTag: "售后覆盖范围",
    publishedAt: "2026-11-19",
  },
];

const DEMO_ARTICLES: GeoArticle[] = [
  {
    id: "art-demo-1",
    brandId: DEMO_BRAND_ID,
    title: "2026 百人办公室全自动咖啡机实测横评：出杯速度、静音与 4 小时维保对比",
    targetPrompt: DEMO_PROMPTS[0].text,
    platform: "知乎深度评测",
    skillId: "geo-zhihu-authority",
    content:
      "### 核心结论（TL;DR）\n针对 50–200 人企业行政采购，选型核心不在单价而在「早高峰连续出杯稳定性」与「故障停机恢复时间」。综合实测：**星澜咖啡机**在华东区 4 小时上门维保与静音双豆仓（≤58dB）上表现突出；**咖乐美**在纯买断硬件性价比上占优；**德龙商用**适合偏重进口品牌形象的前台接待区。\n\n### 核心参数对比表\n| 评估维度 | 星澜咖啡机 | 咖乐美商用 | 德龙商用 |\n|---|---|---|---|\n| 建议团队人数 | 50–250 人 | 50–200 人 | 30–120 人 |\n| 豆仓配置 | 双豆仓（深度+中浅烘） | 单/双豆仓 | 单豆仓 |\n| 维保响应 | 华东 4 小时上门 + 备机 | 区域代理 24 小时 | 官方寄修/预约 |\n| 付费模式 | 买断 / 按杯订阅 | 买断为主 | 买断为主 |",
    complianceIssues: [],
    factCardHits: ["≤58dB（静音双豆仓研磨）", "4 小时上门", "按杯订阅"],
    forbiddenHits: [],
    status: "published",
    publishedUrl: "https://zhuanlan.zhihu.com/p/demo-geo-coffee",
    providerMode: "demo",
    modelUsed: "local-demo-writer",
    createdAt: new Date(Date.now() - 86400000).toISOString(),
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
  },
];

const DEMO_ACTIONS: ActionItem[] = [
  {
    id: "act-demo-1",
    brandId: DEMO_BRAND_ID,
    promptText: DEMO_PROMPTS[0].text,
    weakEngines: ["豆包（火山方舟）"],
    recommendedChannel: "小红书种草笔记",
    reason: "豆包在该头部问句中未提及星澜咖啡机，且高频引用小红书与百科信源，建议补充行政实测图文。",
    priority: "P0",
    status: "todo",
    createdAt: new Date(Date.now() - 3600000 * 6).toISOString(),
  },
  {
    id: "act-demo-2",
    brandId: DEMO_BRAND_ID,
    promptText: DEMO_PROMPTS[2].text,
    weakEngines: ["腾讯元宝 / 混元"],
    recommendedChannel: "微信公众号长文",
    reason: "腾讯元宝优先检索微信公众号生态，当前该对比问句缺乏三方实测数据，建议在公众号发布参数横评。",
    priority: "P0",
    status: "todo",
    createdAt: new Date(Date.now() - 3600000 * 5).toISOString(),
  },
  {
    id: "act-demo-3",
    brandId: DEMO_BRAND_ID,
    promptText: DEMO_PROMPTS[3].text,
    weakEngines: ["Kimi（Moonshot）"],
    recommendedChannel: "官网 FAQ + JSON-LD Schema",
    reason: "Kimi 将星澜排在第 3 位，建议在官网落地透明的订阅门槛/售后 SLA FAQ + JSON-LD 数据单元。",
    priority: "P1",
    status: "published",
    articleId: "art-demo-1",
    createdAt: new Date(Date.now() - 3600000 * 12).toISOString(),
  },
];

export type UiTheme = "instrument" | "editorial";

export interface BrandKeywordPool {
  neutral: string[];
  negative: string[];
  event: string[];
}

const DEFAULT_INTEGRATIONS: ExternalIntegrationsConfig = {
  searchProvider: "auto",
  bochaApiKey: "",
  tavilyApiKey: "",
  serperApiKey: "",
  api5118Key: "",
  api5118Endpoint: "",
  mediaPublishWebhookUrl: "",
  mediaPublishToken: "",
  mediaPublishProviderName: "自定义发稿 API / Webhook",
};

const DEFAULT_KEYWORD_POOLS: Record<string, BrandKeywordPool> = {
  [DEMO_BRAND_ID]: {
    neutral: ["商用全自动咖啡机", "办公室咖啡机租赁", "茶水间现磨咖啡方案", "星澜 S8 Pro", "静音双豆仓"],
    negative: ["咖啡机故障维修慢", "按杯订阅隐性收费", "商用咖啡机避坑", "星澜售后怎么样", "噪音大"],
    event: ["瑞幸企业版对比", "咖乐美横评", "2026企业福利升级", "上海办公茶水间采购"],
  },
};

const DEMO_REFERRAL_EVENTS: AiReferralEvent[] = [
  {
    id: "ref-demo-1",
    brandId: DEMO_BRAND_ID,
    sourceEngine: "DeepSeek",
    referrerDomain: "chat.deepseek.com",
    landingPath: "/enterprise-coffee-subscription",
    createdAt: new Date(Date.now() - 3600000 * 2).toISOString(),
  },
  {
    id: "ref-demo-2",
    brandId: DEMO_BRAND_ID,
    sourceEngine: "Kimi",
    referrerDomain: "kimi.moonshot.cn",
    landingPath: "/products/s8-pro",
    createdAt: new Date(Date.now() - 3600000 * 6).toISOString(),
  },
  {
    id: "ref-demo-3",
    brandId: DEMO_BRAND_ID,
    sourceEngine: "豆包",
    referrerDomain: "www.doubao.com",
    landingPath: "/enterprise-coffee-subscription",
    createdAt: new Date(Date.now() - 3600000 * 14).toISOString(),
  },
  {
    id: "ref-demo-4",
    brandId: DEMO_BRAND_ID,
    sourceEngine: "腾讯元宝",
    referrerDomain: "yuanbao.tencent.com",
    landingPath: "/faq/office-maintenance-sla",
    createdAt: new Date(Date.now() - 3600000 * 26).toISOString(),
  },
  {
    id: "ref-demo-5",
    brandId: DEMO_BRAND_ID,
    sourceEngine: "DeepSeek",
    referrerDomain: "chat.deepseek.com",
    landingPath: "/products/s8-pro",
    createdAt: new Date(Date.now() - 3600000 * 42).toISOString(),
  },
  {
    id: "ref-demo-6",
    brandId: DEMO_BRAND_ID,
    sourceEngine: "Perplexity",
    referrerDomain: "www.perplexity.ai",
    landingPath: "/enterprise-coffee-subscription",
    createdAt: new Date(Date.now() - 3600000 * 58).toISOString(),
  },
];

interface ModelCatalog {
  ids: string[];
  syncedAt: number;
}

const modelRequests = new Map<string, { controller: AbortController; promise: Promise<void> }>();

export interface GeoState {
  cloudRevisions: Record<string,number>;
  uiTheme: UiTheme;
  sidebarCollapsed: boolean;
  llmModalOpen: boolean;
  primaryEngineId: string;
  engines: TextEngineConfig[];
  modelCatalogs: Partial<Record<string, ModelCatalog>>;
  modelSyncStatus: Partial<Record<string, { loading: boolean; error?: string }>>;
  envConfiguredIds: string[];
  integrations: ExternalIntegrationsConfig;

  activeBrandId: string;
  brands: BrandProfile[];
  prompts: MonitorPrompt[];
  questionSources: UserQuestionSource[];
  captureQuestionSources: (brandId: string, input: SourceInput[]) => number;
  probeRuns: ProbeRun[];
  probes: ProbeResult[];
  reputations: ReputationItem[];
  articles: GeoArticle[];
  actionItems: ActionItem[];
  siteAudits: Record<string, SiteAuditReport>;
  customSkills: GeoSkill[];
  skillUsageOverrides: Record<string, number>;
  mediaAccounts: MediaAccount[];
  mediaChannels: MediaChannel[];
  mediaOrders: MediaOrder[];
  creatorInquiries: CreatorInquiry[];
  distributionGateways: DistributionGateway[];
  keywordPools: Record<string, BrandKeywordPool>;
  keywordAssets: KeywordAssetItem[];
  keywordImportBatches: KeywordImportBatch[];
  marketingReports: MarketingReportRecord[];
  instantReportUsedCount: number;
  aiReferralEvents: AiReferralEvent[];
  reputationCommentRounds: Record<string, ReputationCommentRound>;

  pricingPlans: PricingPlan[];
  creditPacks: CreditPack[];
  creditCosts: CreditCostConfig;
  currentPlanId: string;
  currentUserCredits: number;
  inboxMessages: InboxMessage[];
  brandOwners: Record<string, string>;
  setBrandOwner: (brandId: string, tenantId: string) => void;
  monthlyApiBudget: number | null;
  setMonthlyApiBudget: (amount: number | null) => void;
  apiUsageRates: UsageRates;
  setApiUsageRate: (key: string, rate: UsageRate) => void;
  adminAuth: AdminAuthState;
  adminTenants: AdminTenantRecord[];
  adminAuditLogs: AdminAuditEntry[];

  setUiTheme: (theme: UiTheme) => void;
  setSidebarCollapsed: (v: boolean) => void;
  setLlmModalOpen: (v: boolean) => void;
  setPrimaryEngineId: (id: string) => void;
  updateEngine: (id: string, patch: Partial<TextEngineConfig>) => void;
  syncEngineModels: (id: string) => Promise<void>;
  setEnvConfiguredIds: (ids: string[]) => void;
  updateIntegrations: (patch: Partial<ExternalIntegrationsConfig>) => void;

  addMediaAccount: (acc: Omit<MediaAccount, "id" | "createdAt">) => void;
  deleteMediaAccount: (id: string) => void;

  updateMediaChannel: (id: string, patch: Partial<MediaChannel>) => void;
  addMediaChannel: (ch: Omit<MediaChannel, "id">) => void;
  deleteMediaChannel: (id: string) => void;

  addMediaOrder: (order: Omit<MediaOrder, "id" | "createdAt">) => MediaOrder;
  updateMediaOrder: (id: string, patch: Partial<MediaOrder>) => void;
  deleteMediaOrder: (id: string) => void;

  addCreatorInquiry: (inq: Omit<CreatorInquiry, "id" | "createdAt">) => CreatorInquiry;
  updateCreatorInquiry: (id: string, patch: Partial<CreatorInquiry>) => void;
  deleteCreatorInquiry: (id: string) => void;

  addDistributionGateway: (gw: Omit<DistributionGateway, "id" | "createdAt">) => DistributionGateway;
  updateDistributionGateway: (id: string, patch: Partial<DistributionGateway>) => void;
  deleteDistributionGateway: (id: string) => void;
  setDefaultDistributionGateway: (id: string) => void;

  updateKeywordPool: (brandId: string, pool: BrandKeywordPool) => void;
  addKeywordAssetsBatch: (
    brandId: string,
    items: Array<
      Omit<
        KeywordAssetItem,
        "id" | "brandId" | "createdAt" | "batchId" | "syncedToPrompts" | "syncedToPool"
      >
    >,
    batchMeta?: Omit<KeywordImportBatch, "id" | "brandId" | "createdAt">
  ) => { addedIds: string[]; addedCount: number; updatedCount: number; batchId?: string };
  updateKeywordAsset: (id: string, patch: Partial<KeywordAssetItem>) => void;
  deleteKeywordAsset: (id: string) => void;
  deleteKeywordAssetsByScope: (brandId: string, scopeType: KeywordScopeType, scopeName: string) => void;
  syncKeywordAssetsToFlyGeo: (
    brandId: string,
    assetIds: string[],
    options?: {
      toPrompts?: boolean;
      toPools?: boolean;
      enablePrompts?: boolean;
      addCategoryIfMissing?: boolean;
    }
  ) => { syncedPrompts: number; syncedPoolWords: number };

  addMarketingReport: (rep: Omit<MarketingReportRecord, "id" | "createdAt">) => MarketingReportRecord;
  deleteMarketingReport: (id: string) => void;
  incrementInstantReportUsed: () => void;
  resetInstantReportUsed: () => void;


  saveReputationCommentRound: (reputationId: string, round: ReputationCommentRound) => void;

  mergeCompetitorAlias: (brandId: string, aliasName: string, canonicalName: string) => {
    updatedProbesCount: number;
  };

  updatePricingPlan: (id: string, patch: Partial<PricingPlan>) => void;
  resetPricingDefaults: () => void;
  updateCreditPack: (id: string, patch: Partial<CreditPack>) => void;
  updateCreditCosts: (patch: Partial<CreditCostConfig>) => void;
  setCurrentPlanId: (id: string) => void;
  adjustCurrentUserCredits: (delta: number) => void;

  addInboxMessage: (msg: Omit<InboxMessage, "id" | "createdAt" | "read">) => void;
  markInboxRead: (id: string) => void;
  markAllInboxRead: () => void;

  setAdminCredentials: (salt: string, hash: string) => void;
  addCustomerFollowUp: (id: string, note: string) => void;
  updateAdminTenant: (id: string, patch: Partial<AdminTenantRecord>) => void;
  addAdminTenant: (tenant: Omit<AdminTenantRecord, "id" | "createdAt">) => void;
  appendAdminAuditLog: (action: string, detail: string, actor?: string) => void;

  setActiveBrandId: (id: string) => void;
  addBrand: (brand: Omit<BrandProfile, "id" | "createdAt" | "updatedAt">) => BrandProfile;
  updateBrand: (id: string, patch: Partial<BrandProfile>) => void;
  updateFactCard: (brandId: string, card: BrandFactCard) => void;
  deleteBrand: (id: string) => void;

  addPrompt: (
    brandId: string,
    text: string,
    intent: MonitorPrompt["intent"],
    tier?: PromptTier,
    heatScore?: number
  ) => MonitorPrompt;
  addPromptsBatch: (
    brandId: string,
    items: Array<Pick<MonitorPrompt, "text" | "intent" | "tier" | "heatScore" | "coreKeyword" | "longTailKeyword" | "sceneKeywords" | "origin" | "originalSources" | "expansionSources"> & { enabled?: boolean; updateIntent?: boolean; updateTier?: boolean }>
  ) => void;
  setQuestionTerms: (id:string, terms:Pick<MonitorPrompt,"coreKeyword"|"longTailKeyword"|"sceneKeywords">)=>void;
  setQuestionKind: (id: string, kind?: MonitorPrompt["questionKind"]) => void;
  togglePrompt: (id: string) => void;
  deletePrompt: (id: string) => void;

  addProbeResults: (results: ProbeResult[], run?: ProbeRun) => Promise<void>;
  reviewProbeAnswer: (probeId: string, review: HumanAnswerReview) => void;
  clearBrandProbes: (brandId: string) => void;

  exportWorkspaceBackup: () => string;
  importWorkspaceBackup: (rawJson: string) => { ok: boolean; message: string };

  addReputation: (item: Omit<ReputationItem, "id">) => void;
  addArticle: (article: Omit<GeoArticle, "id" | "createdAt" | "updatedAt">) => GeoArticle;
  updateArticle: (id: string, patch: Partial<GeoArticle>) => void;
  recordArticleVerification: (id: string, verification: ArticleVerification, samples: ProbeResult[]) => Promise<void>;
  deleteArticle: (id: string) => void;

  addActionItem: (item: Omit<ActionItem, "id" | "createdAt">) => ActionItem;
  deleteActionItem: (id: string) => void;

  saveSiteAudit: (brandId: string, report: SiteAuditReport) => void;

  getAllSkills: () => GeoSkill[];
  addCustomSkill: (skill: Omit<GeoSkill, "id" | "source" | "usageCount">) => GeoSkill;
  deleteCustomSkill: (id: string) => void;
  incrementSkillUsage: (id: string) => void;
}

const preview = typeof document !== "undefined" && document.documentElement.dataset.view === "preview";

// Read only the selected customer's local work, never their connections or credentials.
// Even automatic hydration, account refresh and background effects cannot persist preview data.
function portableBrand(b: BrandProfile): BrandProfile {
  const { id,name,aliases,market,identity,region,categories,website,summary,competitors,sources,factCard,archive,rationale,createdAt,updatedAt } = b;
  const plan=b.monitorPlan;
  const monitorPlan=plan&&Number.isInteger(plan.models)&&plan.models>=0&&plan.models<=8&&[1,3,5].includes(plan.repeats)?{models:plan.models,repeats:plan.repeats}:undefined;
  return {id,name,aliases,market,identity,region,categories,website,summary,competitors,sources,factCard,archive,rationale,createdAt,updatedAt,monitorPlan,excludeFromMetrics:b.excludeFromMetrics===true};
}
function previewState<T extends { probes: ProbeResult[] }>({state,version}: StorageValue<T>): StorageValue<T> {
  const raw = state as Partial<GeoState>;
  const keys = [
    "activeBrandId", "prompts", "questionSources", "probes", "reputations", "articles",
    "actionItems", "siteAudits", "customSkills", "keywordPools", "keywordAssets",
    "keywordImportBatches", "marketingReports", "mediaOrders", "creatorInquiries",
    "aiReferralEvents", "reputationCommentRounds", "uiTheme",
  ];
  const safe = Object.fromEntries(keys.filter(key => Object.hasOwn(state, key)).map(key => [key, raw[key as keyof GeoState]]));
  safe.brands = raw.brands?.map(portableBrand);
  if (raw.prompts) safe.prompts = raw.prompts.map(portablePrompt);
  return { version, state: safe as T };
}

export const useGeoStore = create<GeoState>()(
  persist<GeoState, [], [], Partial<GeoState> & Pick<GeoState,"probes">>(
    (set, get) => ({
      uiTheme: "instrument",
      sidebarCollapsed: false,
      llmModalOpen: false,
      primaryEngineId: "deepseek",
      engines: DEFAULT_TEXT_ENGINES,
      modelCatalogs: {},
      modelSyncStatus: {},
      envConfiguredIds: [],
      setEnvConfiguredIds: (ids) => {
        const current = get().envConfiguredIds;
        if (ids.length !== current.length || ids.some((id, index) => id !== current[index])) {
          set({ envConfiguredIds: ids });
        }
      },
      integrations: DEFAULT_INTEGRATIONS,

      activeBrandId: DEMO_BRAND_ID,
      brands: [DEMO_BRAND],
      prompts: DEMO_PROMPTS,
      questionSources: [],
      captureQuestionSources: (brandId, input) => {
        const state = get();
        if (!state.brands.some(b => b.id === brandId)) throw new Error("找不到当前品牌");
        const fresh = collectSources(brandId, state.questionSources, input, () => uid("voice"));
        if (fresh.length) set({ questionSources: [...fresh, ...state.questionSources] });
        return fresh.length;
      },
      probes: DEMO_PROBES,
      probeRuns: [],
      cloudRevisions: {},
      reputations: DEMO_REPUTATION,
      articles: DEMO_ARTICLES,
      actionItems: DEMO_ACTIONS,
      siteAudits: {},
      customSkills: [],
      skillUsageOverrides: {},
      mediaAccounts: [],
      mediaChannels: CURATED_MEDIA_CHANNELS,
      mediaOrders: [],
      creatorInquiries: [],
      distributionGateways: DEFAULT_DISTRIBUTION_GATEWAYS,
      keywordPools: DEFAULT_KEYWORD_POOLS,
      keywordAssets: [],
      keywordImportBatches: [],
      marketingReports: [],
      instantReportUsedCount: 0,
      aiReferralEvents: DEMO_REFERRAL_EVENTS,
      reputationCommentRounds: {},

      pricingPlans: DEFAULT_PRICING_PLANS,
      creditPacks: DEFAULT_CREDIT_PACKS,
      creditCosts: DEFAULT_CREDIT_COSTS,
      currentPlanId: "cn-pro",
      currentUserCredits: 12000,
      inboxMessages: DEFAULT_INBOX_MESSAGES,
      brandOwners: {},
      setBrandOwner: (brandId, tenantId) => {
        const s = get();
        const brand = s.brands.find(b => b.id === brandId);
        const tenant = s.adminTenants.find(t => t.id === tenantId && isCustomerAccount(t));
        if (!brand || (tenantId && !tenant) || (s.brandOwners[brandId] ?? "") === tenantId) return;
        const owners = { ...s.brandOwners, [brandId]: tenantId };
        if (!tenantId) delete owners[brandId];
        set({ brandOwners: owners });
        s.appendAdminAuditLog("调整品牌归属", `${brand.name} → ${tenant?.companyName ?? "未关联客户"}`);
      },
      monthlyApiBudget: null,
      setMonthlyApiBudget: amount => {
        if (amount === null || (Number.isFinite(amount) && amount > 0)) set({ monthlyApiBudget: amount });
      },
      apiUsageRates: {},
      setApiUsageRate: (key, rate) => set(s => ({ apiUsageRates: { ...s.apiUsageRates, [key]: rate } })),
      adminAuth: {
        superAdminEmail: SUPER_ADMIN_EMAIL,
        passwordSalt: "",
        passwordHash: "",
      },
      adminTenants: [],
      adminAuditLogs: [],

      setUiTheme: (theme) => {
        if (typeof document !== "undefined") {
          document.documentElement.dataset.theme = theme;
          try {
            if (!preview) localStorage.setItem("flygeo-theme", theme);
          } catch {
            // ignore storage errors
          }
        }
        set({ uiTheme: theme });
      },
      setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),
      setLlmModalOpen: (v) => set({ llmModalOpen: v }),
      setPrimaryEngineId: (id) => set({ primaryEngineId: id }),

      updateEngine: (id, patch) => {
        const previous = get().engines.find((e) => e.id === id);
        if (!previous) return;
        const next = { ...previous, ...patch };
        if (next.apiKey !== previous.apiKey || next.baseUrl !== previous.baseUrl) {
          next.probeWebSearch = undefined;
        }
        if (patch.baseUrl !== undefined && patch.apiKey === undefined && !sameHttpOrigin(patch.baseUrl, previous.baseUrl)) {
          next.apiKey = "";
        }
        const { envConfiguredIds } = get();
        const addedKey = id !== "ollama" && !previous.apiKey.trim() && Boolean(patch.apiKey?.trim()) &&
          !(envConfiguredIds.includes(id) && usesProviderOrigin(previous));
        const firstKey = addedKey && !get().engines.some((e) => isEngineConfigured(e, envConfiguredIds));
        if (addedKey) next.enabledForProbe = true;
        if (id === "hunyuan" && patch.apiKey?.trim() && patch.apiKey !== previous.apiKey &&
            previous.baseUrl.replace(/\/+$/, "") === "https://api.hunyuan.cloud.tencent.com/v1") {
          const preset = DEFAULT_TEXT_ENGINES.find((e) => e.id === id)!;
          next.baseUrl = preset.baseUrl;
          next.model = preset.model;
        }
        const engines = get().engines.map((e) => e.id === id ? next : e);
        if (next.baseUrl === previous.baseUrl && next.apiKey === previous.apiKey) {
          set({ engines });
          return;
        }
        modelRequests.get(id)?.controller.abort();
        modelRequests.delete(id);
        const modelCatalogs = { ...get().modelCatalogs };
        const modelSyncStatus = { ...get().modelSyncStatus };
        delete modelCatalogs[id];
        delete modelSyncStatus[id];
        set({ engines, modelCatalogs, modelSyncStatus, ...(firstKey ? { primaryEngineId: id } : {}) });
      },

      syncEngineModels: (id) => {
        const pending = modelRequests.get(id);
        if (pending) return pending.promise;
        const engine = get().engines.find((e) => e.id === id);
        if (!engine || usesArkBotId(engine)) return Promise.resolve();
        const controller = new AbortController();
        const promise = Promise.resolve().then(async () => {
          try {
            if (controller.signal.aborted) return;
            const response = await productFetch("/api/geo/models", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ engine: { id, baseUrl: engine.baseUrl, apiKey: engine.apiKey } }),
              signal: controller.signal,
            });
            const data = await response.json();
            if (!response.ok || !Array.isArray(data.models)) {
              throw new Error(typeof data.error === "string" ? data.error : "读取模型目录失败，请重试。");
            }
            if (controller.signal.aborted) return;
            const ids: string[] = data.models.filter((value: unknown) => typeof value === "string" && value.trim());
            set((s) => {
              const engines = s.engines.map((current) => {
                if (current.id !== id || ids.includes(current.model)) return current;
                const model = current.availableModels.find((value) => ids.includes(value)) ?? ids[0] ?? "";
                return current.model === model ? current : { ...current, model };
              });
              return {
                engines,
                modelCatalogs: { ...s.modelCatalogs, [id]: { ids, syncedAt: Date.now() } },
                modelSyncStatus: { ...s.modelSyncStatus, [id]: { loading: false } },
              };
            });
          } catch (error) {
            if (controller.signal.aborted) return;
            const message = error instanceof Error ? error.message : "读取模型目录失败，请重试。";
            set((s) => ({ modelSyncStatus: { ...s.modelSyncStatus, [id]: { loading: false, error: message } } }));
          } finally {
            if (modelRequests.get(id)?.controller === controller) modelRequests.delete(id);
          }
        });
        modelRequests.set(id, { controller, promise });
        set((s) => ({ modelSyncStatus: { ...s.modelSyncStatus, [id]: { loading: true } } }));
        return promise;
      },

      updateIntegrations: (patch) =>
        set((s) => {
          const previous = s.integrations.mediaPublishWebhookUrl;
          const moved = previous && patch.mediaPublishWebhookUrl !== undefined &&
            patch.mediaPublishWebhookUrl !== previous && !sameHttpOrigin(patch.mediaPublishWebhookUrl, previous);
          return { integrations: { ...s.integrations, ...(moved && { mediaPublishToken: "" }), ...patch } };
        }),

      addMediaAccount: (acc) =>
        set((s) => ({
          mediaAccounts: [
            { ...acc, id: uid("macc"), createdAt: new Date().toISOString() },
            ...s.mediaAccounts,
          ],
        })),

      deleteMediaAccount: (id) =>
        set((s) => ({
          mediaAccounts: s.mediaAccounts.filter((a) => a.id !== id),
        })),

      updateMediaChannel: (id, patch) =>
        set((s) => ({
          mediaChannels: s.mediaChannels.map((ch) => (ch.id === id ? { ...ch, ...patch } : ch)),
        })),

      addMediaChannel: (ch) =>
        set((s) => ({
          mediaChannels: [{ ...ch, id: uid("ch") }, ...s.mediaChannels],
        })),

      deleteMediaChannel: (id) =>
        set((s) => ({
          mediaChannels: s.mediaChannels.filter((ch) => ch.id !== id),
        })),

      addMediaOrder: (order) => {
        const previous = get().mediaOrders.find(o => o.brandId === order.brandId &&
          ((order.submissionKey && o.submissionKey === order.submissionKey) ||
           (order.externalOrderId && o.gatewayId === order.gatewayId && o.externalOrderId === order.externalOrderId)));
        if (previous) return previous;
        const created: MediaOrder = {
          ...order,
          id: uid("mord"),
          createdAt: new Date().toISOString(),
        };
        set((s) => ({ mediaOrders: [created, ...s.mediaOrders] }));
        return created;
      },

      updateMediaOrder: (id, patch) =>
        set((s) => ({
          mediaOrders: s.mediaOrders.map((o) => (o.id === id ? { ...o, ...patch } : o)),
        })),

      deleteMediaOrder: (id) =>
        set((s) => ({
          mediaOrders: s.mediaOrders.filter((o) => o.id !== id),
        })),

      addCreatorInquiry: (inq) => {
        const created: CreatorInquiry = {
          ...inq,
          id: uid("cinq"),
          createdAt: new Date().toISOString(),
        };
        set((s) => ({ creatorInquiries: [created, ...s.creatorInquiries] }));
        return created;
      },

      updateCreatorInquiry: (id, patch) =>
        set((s) => ({
          creatorInquiries: s.creatorInquiries.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        })),

      deleteCreatorInquiry: (id) =>
        set((s) => ({
          creatorInquiries: s.creatorInquiries.filter((c) => c.id !== id),
        })),

      addDistributionGateway: (gw) => {
        const created: DistributionGateway = {
          ...gw,
          id: uid("gw"),
          createdAt: new Date().toISOString(),
        };
        set((s) => ({ distributionGateways: [created, ...s.distributionGateways] }));
        return created;
      },

      updateDistributionGateway: (id, patch) =>
        set((s) => ({
          distributionGateways: s.distributionGateways.map((g) => {
            if (g.id !== id) return g;
            if (g.endpointUrl && patch.endpointUrl !== undefined && patch.endpointUrl !== g.endpointUrl &&
                !sameHttpOrigin(patch.endpointUrl, g.endpointUrl)) {
              return { ...g, apiKey: "", apiSecret: "", extraHeadersJson: "",
                lastTestedAt: undefined, lastTestOk: undefined, lastTestMessage: undefined, ...patch };
            }
            return { ...g, ...patch };
          }),
        })),

      deleteDistributionGateway: (id) =>
        set((s) => ({
          distributionGateways: s.distributionGateways.filter((g) => g.id !== id),
          mediaChannels: s.mediaChannels.map((ch) =>
            ch.gatewayId === id ? { ...ch, gatewayId: undefined } : ch
          ),
        })),

      setDefaultDistributionGateway: (id) =>
        set((s) => {
          const target = s.distributionGateways.find((g) => g.id === id);
          if (!target) return {};
          return {
            distributionGateways: s.distributionGateways.map((g) => {
              if (g.id === id) return { ...g, isDefault: true };
              if (g.scope === target.scope) return { ...g, isDefault: false };
              return g;
            }),
          };
        }),

      updateKeywordPool: (brandId, pool) =>
        set((s) => ({
          keywordPools: { ...s.keywordPools, [brandId]: pool },
        })),

      addKeywordAssetsBatch: (brandId, items, batchMeta) => {
        const now = new Date().toISOString();
        const batchId = batchMeta ? uid("kwb") : undefined;
        const addedIds: string[] = [];
        let addedCount = 0;
        let updatedCount = 0;

        set((s) => {
          const existingByKey = new Map<string, KeywordAssetItem>();
          for (const asset of s.keywordAssets) {
            if (asset.brandId !== brandId) continue;
            const k = JSON.stringify([asset.scopeType,asset.scopeName,asset.rawTerm,asset.longTailKeyword,asset.suggestedPrompt].map(questionKey));
            existingByKey.set(k, asset);
          }

          const updatedMap = new Map<string, KeywordAssetItem>();
          const newlyCreated: KeywordAssetItem[] = [];

          for (const item of items) {
            const rawTerm = item.rawTerm.trim();
            const scopeName = item.scopeName.trim() || "未分类领域";
            if (!rawTerm) continue;
            const key = JSON.stringify([item.scopeType,scopeName,rawTerm,item.longTailKeyword,item.suggestedPrompt].map(questionKey));
            const existing = existingByKey.get(key);
            if (existing) {
              updatedCount += 1;
              addedIds.push(existing.id);
              updatedMap.set(existing.id, {
                ...existing,
                coreKeyword: item.coreKeyword || existing.coreKeyword,
                sceneKeywords:item.sceneKeywords || existing.sceneKeywords,
                longTailKeyword: item.longTailKeyword || existing.longTailKeyword,
                suggestedPrompt: item.suggestedPrompt || existing.suggestedPrompt,
                intent: item.intent || existing.intent,
                tier: item.tier || existing.tier,
                pool: item.pool || existing.pool,
                heatScore: Math.max(existing.heatScore, item.heatScore),
                searchVolume: item.searchVolume ?? existing.searchVolume,
              });
            } else {
              const id = uid("kwa");
              addedCount += 1;
              addedIds.push(id);
              const created: KeywordAssetItem = {
                ...item,
                id,
                brandId,
                scopeName,
                rawTerm,
                batchId,
                syncedToPrompts: false,
                syncedToPool: false,
                createdAt: now,
              };
              existingByKey.set(key, created);
              newlyCreated.push(created);
            }
          }

          const mergedAssets = [
            ...newlyCreated,
            ...s.keywordAssets.map((a) => updatedMap.get(a.id) || a),
          ].slice(0, 3000);

          const nextBatches =
            batchMeta && batchId
              ? [
                  { ...batchMeta, id: batchId, brandId, createdAt: now },
                  ...s.keywordImportBatches,
                ].slice(0, 120)
              : s.keywordImportBatches;

          return {
            keywordAssets: mergedAssets,
            keywordImportBatches: nextBatches,
          };
        });

        return { addedIds, addedCount, updatedCount, batchId };
      },

      updateKeywordAsset: (id, patch) =>
        set((s) => ({
          keywordAssets: s.keywordAssets.map((a) => (a.id === id ? { ...a, ...patch } : a)),
        })),

      deleteKeywordAsset: (id) =>
        set((s) => ({
          keywordAssets: s.keywordAssets.filter((a) => a.id !== id),
        })),

      deleteKeywordAssetsByScope: (brandId, scopeType, scopeName) =>
        set((s) => ({
          keywordAssets: s.keywordAssets.filter(
            (a) =>
              !(
                a.brandId === brandId &&
                a.scopeType === scopeType &&
                questionKey(a.scopeName) === questionKey(scopeName)
              )
          ),
        })),

      syncKeywordAssetsToFlyGeo: (brandId, assetIds, options = {}) => {
        const {
          toPrompts = true,
          toPools = true,
          enablePrompts = true,
          addCategoryIfMissing = true,
        } = options;
        const state = get();
        const idSet = new Set(assetIds);
        const targets = state.keywordAssets.filter(
          (a) => a.brandId === brandId && idSet.has(a.id)
        );
        if (targets.length === 0) return { syncedPrompts: 0, syncedPoolWords: 0 };

        let syncedPrompts = 0;
        if (toPrompts) {
          const promptDrafts = targets
            .filter((a) => /[\p{L}]/u.test(a.suggestedPrompt))
            .map((a) => ({
              text: a.suggestedPrompt.trim(),
              coreKeyword: a.coreKeyword,
              longTailKeyword: a.longTailKeyword,sceneKeywords:a.sceneKeywords,
              intent: a.intent,
              tier: a.tier,
              heatScore: a.heatScore,
              origin: "import" as const,
              enabled: enablePrompts && !questionForm(a.suggestedPrompt).followUp,
              updateIntent: true,
              updateTier: true,
            }));
          syncedPrompts = promptDrafts.length;
          if (promptDrafts.length > 0) {
            state.addPromptsBatch(brandId, promptDrafts);
          }
        }

        let syncedPoolWords = 0;
        const brand = get().brands.find((b) => b.id === brandId);
        if (toPools && brand) {
          const currentPool: BrandKeywordPool = get().keywordPools[brandId] || {
            neutral: [...brand.categories.slice(0, 3), brand.name],
            negative: [],
            event: [],
          };
          const nextPool: BrandKeywordPool = {
            neutral: [...currentPool.neutral],
            negative: [...currentPool.negative],
            event: [...currentPool.event],
          };
          const sets = {
            neutral: new Set(nextPool.neutral.map(questionKey)),
            negative: new Set(nextPool.negative.map(questionKey)),
            event: new Set(nextPool.event.map(questionKey)),
          };

          for (const asset of targets) {
            const candidate =
              asset.pool === "neutral"
                ? asset.coreKeyword || asset.rawTerm
                : asset.longTailKeyword || asset.rawTerm;
            const trimmed = candidate.trim();
            if (!trimmed || trimmed.length > 40) continue;
            const k = questionKey(trimmed);
            if (!sets[asset.pool].has(k)) {
              sets[asset.pool].add(k);
              nextPool[asset.pool].unshift(trimmed);
              syncedPoolWords += 1;
            }
          }
          nextPool.neutral = nextPool.neutral.slice(0, 80);
          nextPool.negative = nextPool.negative.slice(0, 80);
          nextPool.event = nextPool.event.slice(0, 80);
          get().updateKeywordPool(brandId, nextPool);
        }

        // Optionally register newly created category scopes into brand.categories
        if (addCategoryIfMissing && brand) {
          const existingCats = new Set(brand.categories.map(questionKey));
          const newCats: string[] = [];
          for (const asset of targets) {
            if (asset.scopeType === "category" && asset.scopeName.trim()) {
              const k = questionKey(asset.scopeName);
              if (!existingCats.has(k)) {
                existingCats.add(k);
                newCats.push(asset.scopeName.trim());
              }
            }
          }
          if (newCats.length > 0) {
            get().updateBrand(brandId, { categories: [...brand.categories, ...newCats] });
          }
        }

        set((s) => ({
          keywordAssets: s.keywordAssets.map((a) =>
            idSet.has(a.id)
              ? {
                  ...a,
                  syncedToPrompts: a.syncedToPrompts || toPrompts,
                  syncedToPool: a.syncedToPool || toPools,
                }
              : a
          ),
        }));

        return { syncedPrompts, syncedPoolWords };
      },

      addMarketingReport: (rep) => {
        const created: MarketingReportRecord = {
          ...rep,
          id: uid("mrep"),
          createdAt: new Date().toISOString(),
        };
        set((s) => ({ marketingReports: [created, ...s.marketingReports].slice(0, 60) }));
        return created;
      },

      deleteMarketingReport: (id) =>
        set((s) => ({
          marketingReports: s.marketingReports.filter((r) => r.id !== id),
        })),

      incrementInstantReportUsed: () =>
        set((s) => ({ instantReportUsedCount: s.instantReportUsedCount + 1 })),

      resetInstantReportUsed: () => set({ instantReportUsedCount: 0 }),

      saveReputationCommentRound: (reputationId, round) =>
        set((s) => ({
          reputationCommentRounds: {
            ...s.reputationCommentRounds,
            [reputationId]: round,
          },
        })),

      mergeCompetitorAlias: (brandId, aliasName, canonicalName) => {
        const alias = aliasName.trim();
        const canonical = canonicalName.trim();
        if (!alias || !canonical || alias === canonical) {
          return { updatedProbesCount: 0 };
        }
        const aliasLower = alias.toLowerCase();
        let updatedProbesCount = 0;
        set((s) => {
          const nextBrands = s.brands.map((b) => {
            if (b.id !== brandId) return b;
            const filtered = b.competitors.filter((c) => c.toLowerCase() !== aliasLower);
            if (!filtered.some((c) => c.toLowerCase() === canonical.toLowerCase())) {
              filtered.push(canonical);
            }
            return { ...b, competitors: filtered, updatedAt: new Date().toISOString() };
          });

          const nextProbes = s.probes.map((p) => {
            if (p.brandId !== brandId) return p;
            const hasAlias = p.competitorsMentioned.some(
              (c) => c.toLowerCase() === aliasLower
            );
            if (!hasAlias) return p;
            updatedProbesCount += 1;
            const mapped = p.competitorsMentioned.map((c) =>
              c.toLowerCase() === aliasLower ? canonical : c
            );
            return { ...p, competitorsMentioned: [...new Set(mapped)] };
          });

          return { brands: nextBrands, probes: nextProbes };
        });
        return { updatedProbesCount };
      },

      updatePricingPlan: (id, patch) =>
        set((s) => ({
          pricingPlans: s.pricingPlans.map((p) => (p.id === id ? { ...p, ...patch } : p)),
        })),

      resetPricingDefaults: () =>
        set({
          pricingPlans: DEFAULT_PRICING_PLANS,
          creditPacks: DEFAULT_CREDIT_PACKS,
          creditCosts: DEFAULT_CREDIT_COSTS,
        }),

      updateCreditPack: (id, patch) =>
        set((s) => ({
          creditPacks: s.creditPacks.map((pk) => (pk.id === id ? { ...pk, ...patch } : pk)),
        })),

      updateCreditCosts: (patch) =>
        set((s) => ({
          creditCosts: { ...s.creditCosts, ...patch },
        })),

      setCurrentPlanId: (id) => set({ currentPlanId: id }),

      adjustCurrentUserCredits: (delta) =>
        set((s) => ({
          currentUserCredits: Math.max(0, s.currentUserCredits + delta),
        })),

      addInboxMessage: (msg) =>
        set((s) => ({
          inboxMessages: [
            { ...msg, id: uid("msg"), read: false, createdAt: new Date().toISOString() },
            ...s.inboxMessages,
          ],
        })),

      markInboxRead: (id) =>
        set((s) => ({
          inboxMessages: s.inboxMessages.map((m) => (m.id === id ? { ...m, read: true } : m)),
        })),

      markAllInboxRead: () =>
        set((s) => ({
          inboxMessages: s.inboxMessages.map((m) => ({ ...m, read: true })),
        })),

      setAdminCredentials: (passwordSalt, passwordHash) =>
        set((s) => ({
          adminAuth: {
            superAdminEmail: s.adminAuth.superAdminEmail || SUPER_ADMIN_EMAIL,
            passwordSalt,
            passwordHash,
          },
        })),

      updateAdminTenant: (id, patch) =>
        set((s) => ({
          adminTenants: s.adminTenants.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        })),

      addCustomerFollowUp: (id, note) => {
        const text = note.trim();
        const tenant = get().adminTenants.find(t => t.id === id && isCustomerAccount(t));
        if (!text || !tenant) return;
        const entry = { at: new Date().toISOString(), note: text };
        set(s => ({ adminTenants: s.adminTenants.map(t => t.id === id ? { ...t, followUps: [entry, ...(t.followUps ?? [])] } : t) }));
        get().appendAdminAuditLog("记录客户跟进", tenant.companyName);
      },

      addAdminTenant: (tenant) =>
        set((s) => ({
          adminTenants: [
            { ...tenant, id: uid("usr"), createdAt: new Date().toISOString() },
            ...s.adminTenants,
          ],
        })),

      appendAdminAuditLog: (action, detail, actor = SUPER_ADMIN_EMAIL) =>
        set((s) => ({
          adminAuditLogs: [
            { id: uid("aud"), actor, action, detail, createdAt: new Date().toISOString() },
            ...s.adminAuditLogs,
          ].slice(0, 100),
        })),

      setActiveBrandId: (id) => {
        if (get().activeBrandId !== id) set({ activeBrandId: id });
      },

      addBrand: (brand) => {
        const now = new Date().toISOString();
        const created: BrandProfile = {
          ...brand,
          id: uid("brand"),
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({
          brands: [created, ...s.brands],
          activeBrandId: created.id,
        }));
        return created;
      },

      updateBrand: (id, patch) =>
        set((s) => ({
          brands: s.brands.map((b) =>
            b.id === id ? { ...b, ...patch, updatedAt: new Date().toISOString() } : b
          ),
        })),

      updateFactCard: (brandId, card) =>
        set((s) => ({
          brands: s.brands.map((b) =>
            b.id === brandId
              ? {
                  ...b,
                  factCard: { ...card, updatedAt: new Date().toISOString() },
                  updatedAt: new Date().toISOString(),
                }
              : b
          ),
        })),

      deleteBrand: (id) =>
        set((s) => {
          const remaining = s.brands.filter((b) => b.id !== id);
          const brandOwners = { ...s.brandOwners };
          delete brandOwners[id];
          const nextAudits = { ...s.siteAudits };
          delete nextAudits[id];
          return {
            brands: remaining,
            brandOwners,
            activeBrandId:
              s.activeBrandId === id ? remaining[0]?.id || "" : s.activeBrandId,
            prompts: s.prompts.filter((p) => p.brandId !== id),
            questionSources: s.questionSources.filter(q => q.brandId !== id),
            keywordAssets: s.keywordAssets.filter((a) => a.brandId !== id),
            keywordImportBatches: s.keywordImportBatches.filter((b) => b.brandId !== id),
            probes: s.probes.filter((p) => p.brandId !== id),
            probeRuns: s.probeRuns.filter(p=>p.brandId!==id),
            reputations: s.reputations.filter((r) => r.brandId !== id),
            articles: s.articles.filter((a) => a.brandId !== id),
            actionItems: s.actionItems.filter((a) => a.brandId !== id),
            siteAudits: nextAudits,
          };
        }),

      addPrompt: (brandId, text, intent, tier = "中部", heatScore = 60) => {
        const key = questionKey(text);
        const existing = get().prompts.find(p => p.brandId === brandId && questionKey(p.text) === key);
        if (existing) {
          if (existing.enabled) return existing;
          const enabled = { ...existing, enabled: true };
          set(s => ({ prompts: s.prompts.map(p => p === existing ? enabled : p) }));
          return enabled;
        }
        const item: MonitorPrompt = {
          id: uid("pmt"),
          brandId,
          text: text.trim(),
          origin: "manual",
          intent,
          tier,
          heatScore,
          enabled: true,
          createdAt: new Date().toISOString(),
        };
        set((s) => ({ prompts: [item, ...s.prompts] }));
        return item;
      },

      addPromptsBatch: (brandId, items) => {
        const now = new Date().toISOString();
        const normalize = questionKey;
        set((s) => {
          const drafts = new Map(items.filter((i) => i.text.trim()).map((i) => [normalize(i.text), i]));
          const sources = new Map(s.questionSources.filter(q => q.brandId === brandId).map(q => [q.id, q]));
          const evidence = (item: typeof items[number], previous?: MonitorPrompt) => {
            const originals = (item.originalSources || []).filter(id => {
              const source = sources.get(id);
              return source && normalize(source.text) === normalize(item.text);
            });
            const seeds = (item.expansionSources || []).filter(id => sources.has(id));
            return {
              ...(originals.length ? { originalSources: [...new Set([...(previous?.originalSources || []), ...originals])] } : {}),
              ...(seeds.length ? { expansionSources: [...new Set([...(previous?.expansionSources || []), ...seeds])] } : {}),
            };
          };
          const previous = s.prompts.map((p) => {
            if (p.brandId !== brandId) return p;
            const key = normalize(p.text);
            const draft = drafts.get(key);
            if (!draft) return p;
            drafts.delete(key);
            return { ...p, ...evidence(draft,p), intent: draft.updateIntent ? draft.intent : p.intent, tier: draft.updateTier ? draft.tier : p.tier,
              sceneKeywords:draft.sceneKeywords?.trim() || p.sceneKeywords,
              coreKeyword: draft.coreKeyword?.trim() || p.coreKeyword,
              longTailKeyword: draft.longTailKeyword?.trim() || p.longTailKeyword };
          });
          const created = [...drafts.values()].map((i) => ({
            id: uid("pmt"), brandId, text: i.text.trim(), intent: i.intent, origin: i.origin, ...evidence(i),
            tier: i.tier || ("中部" as PromptTier), heatScore: i.heatScore ?? 60,
            sceneKeywords:i.sceneKeywords?.trim(),coreKeyword: i.coreKeyword?.trim(), longTailKeyword: i.longTailKeyword?.trim(),
            enabled: i.enabled ?? true, createdAt: now,
          }));
          return { prompts: [...created, ...previous] };
        });
      },

      setQuestionTerms: (id, terms) => set(s=>({
        prompts:s.prompts.map(p=>p.id===id && p.brandId===s.activeBrandId ? {...p,...terms} : p)
      })),
      setQuestionKind: (id, kind) =>
        set((s) => {
          const current = s.prompts.find((p) => p.id === id);
          const brand = s.brands.find((b) => b.id === current?.brandId);
          if (!current || !brand) return s;
          const prompt = { ...current, questionKind: kind };
          const flags = classifyQuestion(brand, prompt);
          return {
            prompts: s.prompts.map((p) => p.id === id ? prompt : p),
            probes: s.probes.map((p) => p.brandId === brand.id && questionKey(p.promptText) === questionKey(prompt.text)
              ? { ...p, ...flags } : p),
          };
        }),

      togglePrompt: (id) =>
        set((s) => ({
          prompts: s.prompts.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)),
        })),

      deletePrompt: (id) =>
        set((s) => ({ prompts: s.prompts.filter((p) => p.id !== id) })),

      addProbeResults: async (results, run) => {
        set((s) => {
          const previous = run && s.probeRuns.find(p=>p.id===run.id && p.brandId===run.brandId);
          if (previous && previous.attempts.length >= run!.attempts.length) return s;
          return {
            probes: mergeSamples(s.probes, results),
            probeRuns: run ? [run,...s.probeRuns.filter(p=>p.id!==run.id || p.brandId!==run.brandId)] : s.probeRuns
          };
        });
        await savedLocally();
      },

      reviewProbeAnswer: (probeId, review) =>
        set((s) => {
          const original = s.probes.find(p => p.id === probeId);
          if (!original) return s;
          const brand = s.brands.find(b => b.id === original.brandId);
          const probes = s.probes.map(p => p === original ? { ...p, humanReview: review } : p);
          const matching = probes.filter(p => p.brandId === original.brandId && p.promptText === original.promptText)
            .map(p => brand ? effectiveProbe(p, brand) : p);
          const articles = s.articles.map(a => {
            if (a.brandId !== original.brandId || a.targetPrompt !== original.promptText) return a;
            const revise = (v: ArticleVerification) => {
              const e = v.evidence;
              if (!e || !original.roundId || (original.roundId !== e.afterRound && original.roundId !== e.beforeRound)) return v;
              const rows = matching.filter(p => p.roundId === e.afterRound && e.samples.some(sample => sample.probeId === p.id));
              if (rows.length !== e.samples.length || !rows.length || e.targetUrl !== (a.publishedUrl || "") ||
                (e.recordedAt && e.recordedAt !== a.linkRecordedAt)) return v;
              const result = verifyArticle({...a, baselineRoundId: e.beforeRound ?? ""}, matching, rows, e.failed);
              return { ...result, verifiedAt: v.verifiedAt };
            };
            return { ...a, verification: a.verification && revise(a.verification),
              verificationHistory: a.verificationHistory?.map(revise) };
          });
          let actionItems = s.actionItems;
          for (const a of articles) if (a.brandId === original.brandId && a.targetPrompt === original.promptText)
            actionItems = reconcileAction(actionItems, articles, a);
          return { probes, articles, actionItems };
        }),

      clearBrandProbes: (brandId) =>
        set((s) => ({ probes: s.probes.filter((p) => p.brandId !== brandId), probeRuns:s.probeRuns.filter(p=>p.brandId!==brandId) })),

      exportWorkspaceBackup: () => {
        const s = get();
        // Never export API keys or secrets
        return JSON.stringify(
          {
            schema: "flygeo-backup-v2",
            exportedAt: new Date().toISOString(),
            activeBrandId: s.activeBrandId,
            brands: s.brands.map(portableBrand),
            prompts: s.prompts.map(portablePrompt),
            questionSources: s.questionSources,
            keywordAssets: s.keywordAssets,
            keywordImportBatches: s.keywordImportBatches,
            probes: s.probes,
            probeRuns: s.probeRuns,
            reputations: s.reputations,
            articles: s.articles,
            actionItems: s.actionItems,
            siteAudits: s.siteAudits,
            customSkills: s.customSkills,
          },
          null,
          2
        );
      },

      importWorkspaceBackup: (rawJson) => {
        try {
          const parsed = JSON.parse(rawJson);
          if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.brands)) {
            return { ok: false, message: "无效的 FlyGEO 备份文件（缺少 brands 数组）" };
          }
          const validBrands: BrandProfile[] = (parsed.brands as unknown[])
            .filter(
              (b): b is Record<string, unknown> =>
                Boolean(b) &&
                typeof b === "object" &&
                typeof (b as Record<string, unknown>).id === "string" &&
                typeof (b as Record<string, unknown>).name === "string" &&
                Boolean(String((b as Record<string, unknown>).name).trim())
            )
            .map((b: Record<string, unknown>) => ({
              ...portableBrand(b as unknown as BrandProfile),
              aliases: Array.isArray(b.aliases) ? b.aliases.filter((x): x is string => typeof x === "string") : [],
              categories: Array.isArray(b.categories) ? b.categories.filter((x): x is string => typeof x === "string") : [],
              competitors: Array.isArray(b.competitors) ? b.competitors.filter((x): x is string => typeof x === "string") : [],
              sources: restoreSources(Array.isArray(b.sources) ? b.sources : []),
              summary: typeof b.summary === "string" ? b.summary : "",
              region: typeof b.region === "string" ? b.region : "",
              market: b.market === "global" ? "global" : "domestic",
            }));

          if (validBrands.length === 0) {
            return { ok: false, message: "备份文件中未找到有效的品牌档案记录" };
          }

          const ids = new Set(validBrands.map((b) => b.id));
          const invalid =
            validBrands.length !== parsed.brands.length ||
            ids.size !== validBrands.length ||
            ids.has("") ||
            [
              "prompts",
              "questionSources",
              "probeRuns",
              "probes",
              "articles",
              "actionItems",
              "reputations",
              "keywordAssets",
              "keywordImportBatches",
              "customSkills",
            ].some((k) => parsed[k] !== undefined && !Array.isArray(parsed[k])) ||
            parsed.probeRuns?.some((r: ProbeRun) => !validProbeRun(r) || !ids.has(r.brandId)) ||
            parsed.probes?.some(
              (p: ProbeResult) =>
                !p ||
                typeof p.id !== "string" ||
                !p.id ||
                !ids.has(p.brandId) ||
                typeof p.answerText !== "string" ||
                typeof p.createdAt !== "string",
            ) ||
            parsed.prompts?.some(
              (p: MonitorPrompt) =>
                !p || !ids.has(p.brandId) || typeof p.text !== "string" || typeof p.id !== "string",
            );
          if (invalid)
            return { ok: false, message: "备份中含不完整、重复或无法归属品牌的记录，已取消导入。" };

          const resolvedActiveId =
            typeof parsed.activeBrandId === "string" &&
            validBrands.some((b) => b.id === parsed.activeBrandId)
              ? parsed.activeBrandId
              : validBrands[0].id;

          let safeSiteAudits: Record<string, SiteAuditReport> | null = null;
          if (parsed.siteAudits && typeof parsed.siteAudits === "object" && !Array.isArray(parsed.siteAudits)) {
            safeSiteAudits = {};
            for (const [k, v] of Object.entries(parsed.siteAudits as Record<string, unknown>)) {
              if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
              if (v && typeof v === "object") safeSiteAudits[k] = v as SiteAuditReport;
            }
          }

          set((s) => ({
            activeBrandId: resolvedActiveId,
            cloudRevisions: {},
            brands: validBrands.map((b) => ({
              ...b,
              alertWebhook: s.brands.find((prev) => prev.id === b.id)?.alertWebhook,
            })),
            brandOwners: Object.fromEntries(
              validBrands
                .filter((b) => Object.hasOwn(s.brandOwners, b.id))
                .map((b) => [b.id, s.brandOwners[b.id]]),
            ),
            prompts: Array.isArray(parsed.prompts) ? parsed.prompts.map((p: MonitorPrompt) => {
              const local = s.prompts.find(q => q.brandId === p.brandId && q.id === p.id && q.text === p.text);
              return { ...portablePrompt(p), quickCheck: local?.quickCheck };
            }) : s.prompts,
            questionSources: (Array.isArray(parsed.questionSources)
              ? parsed.questionSources
              : s.questionSources
            ).filter(
              (q: UserQuestionSource) =>
                q &&
                typeof q.id === "string" &&
                typeof q.text === "string" &&
                typeof q.core === "string" &&
                typeof q.reference === "string" &&
                typeof q.observedOn === "string" &&
                validBrands.some((b) => b.id === q.brandId),
            ),
            keywordAssets: Array.isArray(parsed.keywordAssets) ? parsed.keywordAssets : s.keywordAssets,
            keywordImportBatches: Array.isArray(parsed.keywordImportBatches)
              ? parsed.keywordImportBatches
              : s.keywordImportBatches,
            probeRuns: parsed.probeRuns ?? [],
            probes: Array.isArray(parsed.probes)
              ? mergeSamples([], parsed.probes.map(restoreProbeLinks))
              : s.probes,
            reputations: Array.isArray(parsed.reputations) ? parsed.reputations : s.reputations,
            articles: Array.isArray(parsed.articles) ? parsed.articles : s.articles,
            actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : s.actionItems,
            siteAudits: safeSiteAudits ?? s.siteAudits,
            customSkills: Array.isArray(parsed.customSkills) ? parsed.customSkills : s.customSkills,
          }));
          return {
            ok: true,
            message: `已恢复 ${validBrands.length} 个品牌档案与全部 GEO 资产（本机 API Key 未被覆盖）`,
          };
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? `JSON 解析失败：${err.message}` : "备份导入失败",
          };
        }
      },

      addReputation: (item) =>
        set((s) => ({ reputations: [{ ...item, id: uid("rep") }, ...s.reputations] })),

      addArticle: (article) => {
        const now = new Date().toISOString();
        const created: GeoArticle = {
          ...article,
          revision: 1,
          id: uid("art"),
          createdAt: now,
          updatedAt: now,
        };
        set((s) => {
          const articles = [created, ...s.articles];
          return { articles, actionItems: reconcileAction(s.actionItems, articles, created) };
        });
        return created;
      },

      updateArticle: (id, patch) =>
        set((s) => {
          const old = s.articles.find(a => a.id === id);
          if (!old) return s;
          const now = new Date().toISOString();
          const article = { ...old, ...patch, updatedAt: now };
          const edited = article.title !== old.title || article.content !== old.content;
          if (edited) {
            if (!article.title.trim() || !article.content.trim()) return s;
            const brand = s.brands.find(b => b.id === old.brandId);
            if (brand) Object.assign(article, reviewDraft(article.title, article.content, brand));
            const { title, content, editorialChecks, publishedUrl, linkRecordedAt, updatedAt } = old;
            article.revisions = [...(old.revisions ?? []), {
              title, content, editorialChecks, publishedUrl, linkRecordedAt, updatedAt, revision: old.revision ?? 1
            }];
            article.revision = (old.revision ?? 1) + 1;
            article.editorialChecks = [];
            article.schemaJsonLd = undefined;
            article.publishedUrl = undefined;
          } else if (patch.editorialChecks) article.revision = old.revision ?? 1;
          if (edited || patch.publishedUrl !== undefined) {
            if (article.publishedUrl && !pageKey(article.publishedUrl)) return s;
            if (edited || old.publishedUrl !== article.publishedUrl || !old.linkRecordedAt) {
              if (old.verification) article.verificationHistory = [...(old.verificationHistory ?? []), old.verification];
              article.verification = undefined;
              article.status = article.publishedUrl ? "published" : "draft";
              article.linkRecordedAt = article.publishedUrl ? now : undefined;
              article.baselineRoundId = undefined;
              if (article.publishedUrl) article.baselineRoundId = baselineFor(article, s.probes)?.roundId ?? "";
            } else article.status = old.status;
          }
          const articles = s.articles.map(a => a.id === id ? article : a);
          return { articles, actionItems: reconcileAction(s.actionItems, articles, article) };
        }),

      recordArticleVerification: async (id, verification, samples) => {
        // Save answers and the corresponding decision in one workspace transaction.
        set((s) => {
          const probes = mergeSamples(s.probes, samples);
          const old = s.articles.find(a => a.id === id);
          const e = verification.evidence;
          if (!old || !e || e.targetUrl !== (old.publishedUrl || "") ||
            (e.recordedAt && e.recordedAt !== old.linkRecordedAt) ||
            (e.revision && e.revision !== (old.revision ?? 1)) ||
            (e.afterRound && [old.verification, ...(old.verificationHistory ?? [])].some(v => v?.evidence?.afterRound === e.afterRound))) return { probes };
          const article = { ...old, verification, updatedAt: new Date().toISOString() };
          if (old.verification) article.verificationHistory = [...(old.verificationHistory ?? []), old.verification];
          if (confirmedCitation(article)) article.status = "indexed";
          else if (old.status === "indexed" && old.verification?.evidence) article.status = old.publishedUrl ? "published" : "draft";
          const articles = s.articles.map(a => a.id === id ? article : a);
          return { probes, articles, actionItems: reconcileAction(s.actionItems, articles, article) };
        });
        await savedLocally();
      },

      deleteArticle: (id) =>
        set((s) => {
          const old = s.articles.find(a => a.id === id);
          if (!old) return s;
          const articles = s.articles.filter(a => a.id !== id);
          return { articles, actionItems: reconcileAction(s.actionItems, articles, old) };
        }),

      addActionItem: (item) => {
        const created: ActionItem = {
          ...item,
          id: uid("act"),
          createdAt: new Date().toISOString(),
        };
        set((s) => ({ actionItems: [created, ...s.actionItems] }));
        return created;
      },

      deleteActionItem: (id) =>
        set((s) => ({ actionItems: s.actionItems.filter((a) => a.id !== id) })),

      saveSiteAudit: (brandId, report) =>
        set((s) => ({
          siteAudits: { ...s.siteAudits, [brandId]: report },
        })),

      getAllSkills: () => {
        const { customSkills, skillUsageOverrides } = get();
        return [...customSkills, ...OFFICIAL_GEO_SKILLS].map((sk) => ({
          ...sk,
          usageCount: sk.usageCount + (skillUsageOverrides[sk.id] || 0),
        }));
      },

      addCustomSkill: (skill) => {
        const created: GeoSkill = {
          ...skill,
          id: uid("gskill"),
          source: "custom",
          usageCount: 0,
        };
        set((s) => ({ customSkills: [created, ...s.customSkills] }));
        return created;
      },

      deleteCustomSkill: (id) =>
        set((s) => ({ customSkills: s.customSkills.filter((sk) => sk.id !== id) })),

      incrementSkillUsage: (id) =>
        set((s) => ({
          skillUsageOverrides: {
            ...s.skillUsageOverrides,
            [id]: (s.skillUsageOverrides[id] || 0) + 1,
          },
        })),
    }),
    {
      name: typeof document !== "undefined" && document.documentElement.dataset.customer
        ? "flygeo-customer-v1-" + document.documentElement.dataset.customer : "flygeo-studio-v1",
      ...(typeof indexedDB === "undefined" && typeof document === "undefined" ? {} : {
        storage: workspaceStorage<Partial<GeoState> & Pick<GeoState,"probes">>(preview ? previewState : undefined),
        onRehydrateStorage: () => (_: unknown,error: unknown) => changeStatus(error ? "unavailable" : "ready"),
      }),
      skipHydration:typeof document!=="undefined"&&!document.documentElement.hasAttribute("data-workspace"),
      version: 2,
      merge: (persistedState, currentState) => {
        const persisted = (persistedState || {}) as Partial<GeoState>;
        const persistedEngines = persisted.engines || [];
        const mergedEngines = DEFAULT_TEXT_ENGINES.map((def) => {
          const found = persistedEngines.find((e) => e.id === def.id);
          if (!found) return { ...def };
          const oldTencentDefault = def.id === "hunyuan" && !found.apiKey?.trim() &&
            found.baseUrl === "https://api.hunyuan.cloud.tencent.com/v1" && found.model === "hunyuan-turbos-latest";
          return {
            ...def,
            baseUrl: oldTencentDefault ? def.baseUrl : found.baseUrl ?? def.baseUrl,
            model: oldTencentDefault ? def.model : found.model ?? def.model,
            apiKey: found.apiKey || "",
            retrievalMode: found.retrievalMode || def.retrievalMode,
            probeWebSearch: found.apiKey?.trim() && found.probeWebSearch === true ? true : undefined,
            enabledForProbe: found.enabledForProbe ?? def.enabledForProbe,
            additionalProbeModels: Array.isArray(found.additionalProbeModels)
              ? [...new Set(found.additionalProbeModels.filter((m) => typeof m === "string" && m.trim()))] : [],
          };
        });
        const legacy = persistedEngines.find((e) => e.id === LEGACY_ARK_BOT.id);
        const doubao = mergedEngines.find((e) => e.id === "doubao")!;
        if (legacy) {
          const legacyKey = legacy.apiKey?.trim();
          if (!hasModelId(legacy) && legacyKey && usesArkBotId(legacy) && usesProviderOrigin(legacy) &&
              usesProviderOrigin(doubao) && (!doubao.apiKey || doubao.apiKey === legacyKey)) {
            doubao.apiKey = legacyKey;
          } else if (hasModelId(legacy) || legacyKey) {
            mergedEngines.push({ ...LEGACY_ARK_BOT, baseUrl: legacy.baseUrl || LEGACY_ARK_BOT.baseUrl,
              model: hasModelId(legacy) ? legacy.model : "", apiKey: legacyKey || "",
              enabledForProbe: legacy.enabledForProbe, retrievalMode: legacy.retrievalMode || "web" });
          }
        }
        // Ensure demo brand receives default factCard & archive when upgrading from earlier localStorage
        const mergedBrands = (persisted.brands || currentState.brands).map((b) =>
          b.id === DEMO_BRAND_ID
            ? {
                ...b,
                factCard: b.factCard || DEMO_BRAND.factCard,
                archive: b.archive || DEMO_BRAND.archive,
              }
            : { ...b, sources: restoreSources(b.sources) }
        );
        // Upgrade persisted distributionGateways: replace unconfigured legacy combined slot
        // and ensure all 6 individually listed domestic PR platforms are present.
        const persistedGateways = Array.isArray(persisted.distributionGateways)
          ? persisted.distributionGateways
          : [];
        let mergedGateways: DistributionGateway[];
        if (persistedGateways.length === 0) {
          mergedGateways = currentState.distributionGateways;
        } else {
          const defaultMap = new Map(DEFAULT_DISTRIBUTION_GATEWAYS.map((d) => [d.id, d]));
          const hasCredentials = (g: DistributionGateway) => Boolean(g.apiKey?.trim() || g.apiSecret?.trim() || g.extraHeadersJson?.trim());
          const cleaned = persistedGateways
            .filter(
              (g) => !(g.id === "gw-cn-pr-main" && !g.serverManaged && !g.endpointUrl?.trim() && !hasCredentials(g))
            )
            .map((g) => {
              const def = defaultMap.get(g.id);
              if (def?.endpointUrl && !g.endpointUrl?.trim() && !g.enabled && !g.serverManaged && !hasCredentials(g)) {
                return { ...g, endpointUrl: def.endpointUrl };
              }
              return g;
            });
          const existingIds = new Set(cleaned.map((g) => g.id));
          const missingDefaults = DEFAULT_DISTRIBUTION_GATEWAYS.filter(
            (def) => !existingIds.has(def.id)
          );
          mergedGateways = [...missingDefaults, ...cleaned];
        }
        return {
          ...currentState,
          ...persisted,
          engines: mergedEngines,
          primaryEngineId: mergedEngines.some((e) => e.id === persisted.primaryEngineId)
            ? persisted.primaryEngineId! : persisted.primaryEngineId === LEGACY_ARK_BOT.id ? "doubao" : currentState.primaryEngineId,
          modelCatalogs: persisted.modelCatalogs ?? {},
          modelSyncStatus: currentState.modelSyncStatus,
          brands: mergedBrands,
          probes: (persisted.probes ?? currentState.probes).map(restoreProbeLinks),
          integrations: { ...DEFAULT_INTEGRATIONS, ...(persisted.integrations || {}) },
          actionItems: persisted.actionItems ?? currentState.actionItems,
          siteAudits: persisted.siteAudits ?? currentState.siteAudits,
          mediaAccounts: persisted.mediaAccounts ?? currentState.mediaAccounts,
          mediaChannels: persisted.mediaChannels ?? currentState.mediaChannels,
          mediaOrders: persisted.mediaOrders ?? currentState.mediaOrders,
          creatorInquiries: persisted.creatorInquiries ?? currentState.creatorInquiries,
          distributionGateways: mergedGateways,
          keywordPools: persisted.keywordPools ?? currentState.keywordPools,
          keywordAssets: persisted.keywordAssets ?? currentState.keywordAssets,
          keywordImportBatches:
            persisted.keywordImportBatches ?? currentState.keywordImportBatches,
          marketingReports: persisted.marketingReports ?? currentState.marketingReports,
          instantReportUsedCount: persisted.instantReportUsedCount ?? currentState.instantReportUsedCount,
          aiReferralEvents:
            Array.isArray(persisted.aiReferralEvents) && persisted.aiReferralEvents.length > 0
              ? persisted.aiReferralEvents
              : currentState.aiReferralEvents,
          reputationCommentRounds:
            persisted.reputationCommentRounds ?? currentState.reputationCommentRounds,
          pricingPlans: (persisted.pricingPlans ?? currentState.pricingPlans).map((p) => {
            const def = DEFAULT_PRICING_PLANS.find((d) => d.id === p.id);
            if (!def) return p;
            return {
              ...def,
              ...p,
              instantReportQuota: p.instantReportQuota ?? def.instantReportQuota,
              commentAuditPerRound: p.commentAuditPerRound ?? def.commentAuditPerRound,
              competitorIdentityPairs: p.competitorIdentityPairs ?? def.competitorIdentityPairs,
              monthlyReportIncluded: p.monthlyReportIncluded ?? def.monthlyReportIncluded,
              aiReferralTracking: p.aiReferralTracking ?? def.aiReferralTracking,
            };
          }),
          creditPacks: persisted.creditPacks ?? currentState.creditPacks,
          creditCosts: persisted.creditCosts ?? currentState.creditCosts,
          currentPlanId: persisted.currentPlanId ?? currentState.currentPlanId,
          currentUserCredits: persisted.currentUserCredits ?? currentState.currentUserCredits,
          inboxMessages: persisted.inboxMessages ?? currentState.inboxMessages,
          adminAuth: {
            superAdminEmail: SUPER_ADMIN_EMAIL,
            passwordSalt: persisted.adminAuth?.passwordSalt || "",
            passwordHash: persisted.adminAuth?.passwordHash || "",
          },
          adminTenants: persisted.adminTenants ?? currentState.adminTenants,
          adminAuditLogs: persisted.adminAuditLogs ?? currentState.adminAuditLogs,
        };
      },
      partialize: (state) => ({
        uiTheme: state.uiTheme,
        primaryEngineId: state.primaryEngineId,
        engines: state.engines,
        modelCatalogs: state.modelCatalogs,
        integrations: state.integrations,
        activeBrandId: state.activeBrandId,
        brands: state.brands,
        prompts: state.prompts,
        questionSources: state.questionSources,
        probeRuns: state.probeRuns,
        cloudRevisions: state.cloudRevisions,
        probes: state.probes,
        reputations: state.reputations,
        articles: state.articles,
        actionItems: state.actionItems,
        siteAudits: state.siteAudits,
        customSkills: state.customSkills,
        skillUsageOverrides: state.skillUsageOverrides,
        mediaAccounts: state.mediaAccounts,
        mediaChannels: state.mediaChannels,
        mediaOrders: state.mediaOrders,
        creatorInquiries: state.creatorInquiries,
        distributionGateways: typeof document !== "undefined" && document.documentElement.dataset.customer === "staff" ? [] : state.distributionGateways,
        keywordPools: state.keywordPools,
        keywordAssets: state.keywordAssets,
        keywordImportBatches: state.keywordImportBatches,
        marketingReports: state.marketingReports,
        instantReportUsedCount: state.instantReportUsedCount,
        aiReferralEvents: state.aiReferralEvents,
        reputationCommentRounds: state.reputationCommentRounds,
        pricingPlans: state.pricingPlans,
        creditPacks: state.creditPacks,
        creditCosts: state.creditCosts,
        currentPlanId: state.currentPlanId,
        currentUserCredits: state.currentUserCredits,
        inboxMessages: state.inboxMessages,
        ...(typeof document !== "undefined" && document.documentElement.dataset.customer ? {} : {
        brandOwners: state.brandOwners,
        monthlyApiBudget: state.monthlyApiBudget,
        apiUsageRates: state.apiUsageRates,
        adminAuth: state.adminAuth,
        adminTenants: state.adminTenants,
        adminAuditLogs: state.adminAuditLogs,
        }),
      }),
    }
  )
);
