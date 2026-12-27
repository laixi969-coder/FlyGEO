export type DomesticPlatformId = "doubao" | "glm" | "hunyuan" | "qwen" | "ernie" | "kimi" | "deepseek";
export type MarketScope = "domestic" | "global";
export type BrandIdentity = "brand_owner" | "dealer" | "service_provider";
export type PromptIntent = "品类推荐" | "场景痛点" | "对比评测" | "口碑避坑";
export type PromptTier = "头部" | "中部" | "长尾" | "品牌词";
export type SentimentType = "positive" | "neutral" | "negative";
export type RetrievalMode = "web" | "none";

export type HumanVerdict =
  | "correct_recommend"
  | "mentioned_not_recommended"
  | "incorrect_info"
  | "not_recommended"
  | "absent";

export interface HumanAnswerReview {
  verdict: HumanVerdict;
  note: string;
  reviewedAt: string;
}

export interface ClaimSignal {
  blockIndex: number;
  kind: "数据或价格" | "比较结论" | "研究归因" | "消费动机" | "服务承诺" | "限时限量";
  excerpt: string;
  hasSourceUrl: boolean;
}

export type EditorialDimensionKey = "industry" | "brand" | "legal" | "ethics" | "channel";

export interface EditorialCheck {
  key: EditorialDimensionKey;
  checkedAt?: string;
  revision?: number;
  status: "checked" | "revise" | "na";
  note: string;
}

export interface CrawlerPolicyRow {
  agent: string;
  purpose: "搜索" | "训练";
  status: "allowed" | "blocked" | "unknown";
  line: number | null;
  detail: string;
}

export type LlmProtocol = "openai-compat" | "anthropic" | "perplexity";

export interface FactCardNumber {
  id: string;
  label: string;
  value: string;
  source: string;
  asOf: string; // e.g. "2026-11"
}

export interface BrandFactCard {
  definition: string; // AI 介绍品牌时直接引用的一句
  advantages: string; // 品牌差异化优势
  suitableFor: string; // 适合的人群与场景
  notSuitableFor: string; // 不适合的人群与边界（提升 AI 信任度）
  keyNumbers: FactCardNumber[]; // 带出处与口径时间的关键数字
  forbiddenWords: string[]; // 禁用表达：核对台自动拦截
  updatedAt: string;
}

export interface ActionItem {
  id: string;
  promptId?: string;
  brandId: string;
  promptText: string;
  weakEngines: string[];
  recommendedChannel: GeoContentPlatform;
  reason: string;
  priority: "P0" | "P1" | "P2";
  status: "todo" | "writing" | "published" | "verified";
  articleId?: string;
  createdAt: string;
}

export type CitationMatch = "provider" | "link" | "domain" | "none" | "preview";

export interface ArticleVerification {
  evidence?: {
    version: 2;
    // Only runs evaluated with the recommendation and review guard may enter strategy learning.
    strategyVersion?: 2;
    recordedAt?: string;
    revision?: number;
    targetUrl: string;
    kind: CitationMatch;
    samples: Array<{
      probeId: string; model: string; engine: string; kind: CitationMatch; url?: string;
      mentioned: boolean; rank: number | null; adverse?: boolean;
    }>;
    beforeRound?: string;
    afterRound?: string;
    beforeRate?: number;
    afterRate: number;
    reason: string;
    failed: number;
  };
  verifiedAt: string;
  engineName: string;
  beforeRank: number | null;
  afterRank: number | null;
  urlCited: boolean;
  verdict: "cited" | "rank_up" | "not_yet";
  note: string;
}

export interface SiteAuditCheck {
  id: string;
  name: string;
  status: "pass" | "warn" | "fail" | "unknown" | "optional";
  detail: string;
  fixSuggestion: string;
}

export interface SiteAuditReport {
  brandId: string;
  url: string;
  auditedAt: string;
  mode: "live" | "demo";
  score: number | null;
  scoreVersion?: 2;
  checks: SiteAuditCheck[];
  crawlerPolicies?: CrawlerPolicyRow[];
  jsonLdSummary?: { validBlocks: number; invalidBlocks: number; types: string[] };
  directives?: { noindex: boolean; nosnippet: boolean; canonical: string };
  claimSignals?: ClaimSignal[];
  previousDiff?: Array<{ label: string; before: string; after: string }>;
  generatedLlmsTxt: string;
  generatedJsonLd: string;
}

export interface TextEngineConfig {
  id: string;
  name: string;
  shortName: string;
  market: MarketScope;
  protocol: LlmProtocol;
  retrievalMode?: RetrievalMode;
  /** Explicit consent for potentially billable native search with the user's own key. */
  probeWebSearch?: boolean;
  baseUrl: string;
  model: string;
  availableModels: string[];
  additionalProbeModels?: string[];
  apiKey: string;
  enabledForProbe: boolean;
  supportsCitations?: boolean;
  note: string;
}

export interface BrandSourceEvidence {
  id: string;
  type: "工商查询" | "联网搜索" | "读取网页" | "手动录入";
  label: string;
  domain?: string;
  url?: string;
  verified: boolean;
  summary: string;
}

export const factTopics = ["品牌历史", "工艺与标准", "品牌文化", "产品档案", "场景方案", "口碑背书"] as const;
export type EditorialFact = {
  topic: (typeof factTopics)[number];
  statement: string;
  source: string;
  reviewedAt: string;
  approved: boolean;
};

export interface BrandArchive {
  editorial?: EditorialFact[];
  legalEntity?: string;
  products: Array<{ id: string; name: string; targetCustomer: string; description: string }>;
  faqs: Array<{ id: string; question: string; answer: string }>;
  people: Array<{ id: string; name: string; role: string; bio: string }>;
  credentials: Array<{ id: string; title: string; validUntil: string }>;
  cases: Array<{ id: string; client: string; outcome: string }>;
}

export interface AlertWebhookConfig {
  provider: "wecom" | "dingtalk" | "feishu";
  url: string;
  enabled: boolean;
}

export interface BrandProfile {
  excludeFromMetrics?: boolean;
  monitorPlan?: {models:number; repeats:1|3|5};
  id: string;
  name: string;
  aliases: string[];
  market: MarketScope;
  identity: BrandIdentity;
  region: string;
  categories: string[];
  website: string;
  summary: string;
  competitors: string[];
  sources: BrandSourceEvidence[];
  factCard?: BrandFactCard;
  archive?: BrandArchive;
  alertWebhook?: AlertWebhookConfig;
  rationale?: {
    market?: string;
    identity?: string;
    region?: string;
    categories?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export type VoiceChannel = "客服咨询" | "销售沟通" | "用户访谈" | "站内搜索" | "公开社区";
export interface UserQuestionSource {
  id: string;
  brandId: string;
  text: string;
  core: string;
  longTail?: string;
  channel: VoiceChannel;
  reference: string;
  observedOn: string;
}

export type QuestionKind = "natural" | "brand" | "product" | "follow_up";
export type RecommendationVerdict = "未提及" | "提及" | "明确推荐" | "明确不推荐" | "待判断" | "信息有误";

export interface MonitorPrompt {
  /** Explicit correction. An unset kind follows the brand and product register. */
  questionKind?: QuestionKind;
  origin?: "manual" | "import" | "ai" | "template" | "voice" | "quick-check";
  quickCheck?: Array<{ engine: string; model: string; at: number; text: string; verdict: string }>;
  originalSources?: string[];
  expansionSources?: string[];
  sceneKeywords?: string;
  coreKeyword?: string;
  longTailKeyword?: string;
  id: string;
  brandId: string;
  text: string;
  intent: PromptIntent;
  tier?: PromptTier;
  heatScore?: number;
  enabled: boolean;
  createdAt: string;
}

export type ConsumerPlatformId = DomesticPlatformId | "openai" | "gemini" | "claude" | "perplexity" | "grok";
export interface ConsumerContext {
  session: "guest" | "signed_in" | "unknown";
  region: string;
  mode: string;
  // The internal evidence reference is never included in shareable reports.
  proof?: string;
  /** Operator-declared collection point, never a raw IP. */
  station?: string;
}

export interface ProbeResult {
  references?: import("@/lib/geo/pressReferences").SourceCard[];
  publisherTitles?: string[];
  pressSeal?: string;
  retryRoundId?: string;
  id: string;
  brandId: string;
  promptId: string;
  promptText: string;
  engineId: string;
  connectionId?: string;
  apiOrigin?: "preset" | "custom";
  probeConfig?: { id: string; model: string; retrievalMode?: RetrievalMode; probeId?: string; probeWebSearch?: boolean };
  observationChannel?: "api" | "official_web" | "official_app";
  consumerPlatform?: ConsumerPlatformId;
  observationContext?: ConsumerContext;
  observationDevice?: "desktop" | "mobile";
  observationUrl?: string;
  domesticPlatform?: DomesticPlatformId;
  engineName: string;
  model: string;
  retrievalMode?: RetrievalMode;
  searchEvidence?: "confirmed" | "not_observed" | "unverified";
  providerCitations?: string[];
  questionKind?: QuestionKind;
  brandedPrompt?: boolean;
  productPrompt?: boolean;
  roundId?: string;
  protocolHash?: string;
  plannedSamples?: number;
  promptProtocol?: string;
  plannedPerPrompt?: number;
  sampleIndex?: number;
  providerMode: "demo" | "live";
  mentioned: boolean;
  recommendation?: RecommendationVerdict;
  listPosition?: number | null;
  rank: number | null; // Only a numbered, explicit recommendation has a rank.
  sentiment: SentimentType;
  competitorsMentioned: string[];
  citations: string[];
  answerText: string;
  humanReview?: HumanAnswerReview;
  latencyMs: number;
  createdAt: string;
}

export interface CitationDomainStat {
  domain: string;
  platformName: string;
  category: "权威媒体" | "百科知识" | "垂直社区" | "社媒种草" | "官网信源";
  citationCount: number;
  sharePercent: number;
  brandCovered: boolean;
  recommendedFormat: string;
}

export interface ReputationItem {
  id: string;
  brandId: string;
  platform: "小红书" | "抖音" | "知乎" | "微博" | "大众点评" | "快手";
  title: string;
  excerpt: string;
  sentiment: SentimentType;
  aiRiskLevel: "high" | "medium" | "low";
  topicTag: string;
  publishedAt: string;
}

export type GeoContentPlatform =
  | "知乎深度评测"
  | "小红书种草笔记"
  | "权威新闻稿 / 百家号"
  | "微信公众号长文"
  | "头条号行业解读"
  | "B站专栏深度评测"
  | "CSDN 技术实战"
  | "搜狐号商业观察"
  | "简书品牌长文"
  | "企鹅号资讯"
  | "网易号行业专栏"
  | "官网 FAQ + JSON-LD Schema"
  | "Reddit / Medium 出海评测"
  | "LinkedIn / Quora 专业问答";

export type WebSearchProvider = "auto" | "deepseek" | "bocha" | "tavily" | "serper";

export type GatewayPresetType =
  | "cn_meijiehezi"
  | "cn_ruanwenjie"
  | "cn_meijiejishi"
  | "cn_178rw"
  | "cn_jumei"
  | "cn_meitiguanjia"
  | "cn_pr_api"
  | "global_pr_api"
  | "wordpress"
  | "ghost"
  | "feishu_webhook"
  | "wecom_webhook"
  | "dingtalk_webhook"
  | "custom_webhook";

export type GatewayScope = "media" | "creator" | "both";

export type GatewayAuthMode = "bearer" | "api_key_header" | "basic" | "hmac_sign" | "none";

export interface DistributionGateway {
  serverManaged?: boolean;
  id: string;
  name: string;
  preset: GatewayPresetType;
  scope: GatewayScope;
  enabled: boolean;
  isDefault?: boolean;
  endpointUrl: string;
  authMode: GatewayAuthMode;
  apiKey?: string;
  apiSecret?: string;
  authHeaderName?: string;
  extraHeadersJson?: string;
  defaultChannelTypes?: Array<"新闻媒体" | "自媒体" | "海外媒体">;
  publishStatus?: "publish" | "draft";
  referenceUnitPrice?: number;
  note?: string;
  lastTestedAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  createdAt: string;
}

export interface ExternalIntegrationsConfig {
  searchProvider: WebSearchProvider;
  bochaApiKey: string;
  tavilyApiKey: string;
  serperApiKey: string;
  api5118Key?: string;
  api5118Endpoint?: string;
  mediaPublishWebhookUrl: string;
  mediaPublishToken: string;
  mediaPublishProviderName: string;
}

export type KeywordScopeType = "brand" | "category" | "product" | "industry";

export type KeywordSourceKind =
  | "import_spreadsheet"
  | "import_document"
  | "import_paste"
  | "5118_api"
  | "open_suggest";

export interface KeywordAssetItem {
  id: string;
  brandId: string;
  scopeType: KeywordScopeType;
  scopeName: string;
  rawTerm: string;
  sceneKeywords?: string;
  coreKeyword: string;
  longTailKeyword: string;
  suggestedPrompt: string;
  intent: PromptIntent;
  tier: PromptTier;
  pool: "neutral" | "negative" | "event";
  heatScore: number;
  searchVolume?: number;
  sourceKind: KeywordSourceKind;
  sourceLabel: string;
  batchId?: string;
  syncedToPrompts?: boolean;
  syncedToPool?: boolean;
  createdAt: string;
}

export interface KeywordImportBatch {
  id: string;
  brandId: string;
  scopeType: KeywordScopeType;
  scopeName: string;
  sourceKind: KeywordSourceKind;
  fileName: string;
  totalRawCount: number;
  decomposedCount: number;
  processorMode: "ai" | "rule";
  modelUsed?: string;
  createdAt: string;
}

export interface MediaAccount {
  id: string;
  platform: "知乎" | "微信公众号" | "百家号" | "头条号" | "搜狐号" | "小红书" | "B站专栏" | "CSDN" | "网易号" | "企鹅号";
  accountName: string;
  accountId: string;
  profileUrl?: string;
  createdAt: string;
}

export interface MediaChannel {
  id: string;
  name: string;
  channelType: "新闻媒体" | "自媒体" | "海外媒体";
  platform: string;
  region: string;
  priceYuan: number;
  coveredEngines: string[]; // e.g. ["DeepSeek", "Kimi", "豆包", "腾讯元宝", "通义千问", "文心一言", "ChatGPT", "Perplexity"]
  publishRate: number; // 0-100
  indexRate: number; // 0-100 AI citation/index probability
  allowsBacklink: boolean;
  turnaroundHours: number;
  note: string;
  gatewayId?: string; // Optional pinned DistributionGateway id; empty = auto-route by channelType/default
}

export interface MediaOrder {
  id: string;
  brandId: string;
  channelId: string;
  channelName: string;
  platform: string;
  priceYuan: number;
  articleId?: string;
  articleTitle: string;
  articleRevision?: number;
  articleSnapshot?: Pick<GeoArticle, "title" | "content" | "editorialChecks" | "targetPrompt">;
  submissionKey?: string;
  providerReceipt?: { recordedAt: string; links: string[] };
  status: "pending" | "submitted" | "published" | "cited";
  publishedUrl?: string;
  externalOrderId?: string;
  gatewayId?: string;
  gatewayName?: string;
  dispatchNote?: string;
  createdAt: string;
}

export interface CreatorProfile {
  id: string;
  name: string;
  platform: "抖音" | "小红书" | "B站" | "知乎";
  category: string;
  region: string;
  followers: string;
  engagementRate: string;
  avgViews: string;
  priceYuan: number;
  priceTier: "5千以下" | "5千-1万" | "1万-3万" | "3万以上";
  aiFriendlyTags: string[];
  note: string;
}

export interface CreatorInquiry {
  id: string;
  brandId: string;
  creatorId?: string;
  creatorName: string;
  platform: string;
  budgetYuan: number;
  brief: string;
  status: "scouting" | "contacted" | "scheduled" | "published";
  publishedUrl?: string;
  gatewayName?: string;
  dispatchNote?: string;
  externalOrderId?: string;
  createdAt: string;
}

export interface PricingPlan {
  id: string;
  name: string;
  market: MarketScope;
  badge?: string;
  monthlyPrice: number;
  quarterlyPrice: number;
  annualPrice: number;
  engineLimit: number;
  siteAuditPagesPerMonth: number;
  includedCredits: number;
  instantReportQuota?: number; // 即时营销报告赠送次数，如赠 3 次～
  commentAuditPerRound?: number; // 评论区舆情分析每轮条数，如 15 条～
  competitorIdentityPairs?: number; // 竞对同一性识别每次对数，如 8 对～
  monthlyReportIncluded?: boolean; // 是否包含月度营销报告
  aiReferralTracking?: boolean; // 是否包含 AI 引流访客统计
  highlighted?: boolean;
  enabled: boolean;
  features: string[];
}

export interface MarketingReportRecord {
  id: string;
  brandId: string;
  reportType: "instant" | "monthly";
  periodLabel: string;
  title: string;
  executiveSummary: string;
  markdownContent: string;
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
  providerMode: "demo" | "live";
  modelUsed?: string;
  createdAt: string;
}

export interface AiReferralEvent {
  id: string;
  brandId: string;
  sourceEngine: string;
  referrerDomain: string;
  landingPath: string;
  visitorHash?: string;
  createdAt: string;
}

export interface CommentAnalysisItem {
  id: string;
  author: string;
  content: string;
  likes?: number;
  sentiment: "positive" | "neutral" | "negative";
  riskLevel: "high" | "medium" | "low";
  aiPickupReason: string;
}

export interface ReputationCommentRound {
  source?: "provided";
  reputationId: string;
  analyzedAt: string;
  quotaLimit: number;
  providerMode: "demo" | "live";
  posPct: number;
  neuPct: number;
  negPct: number;
  summary: string;
  comments: CommentAnalysisItem[];
}

export interface CompetitorIdentityPair {
  id: string;
  aliasName: string;
  canonicalName: string;
  confidence: number;
  reason: string;
  status: "pending" | "merged" | "ignored";
}

export interface CreditPack {
  id: string;
  name: string;
  credits: number;
  priceYuan: number;
  bonusCredits: number;
  enabled: boolean;
}

export interface CreditCostConfig {
  probePerCall: number;
  articleGeneration: number;
  articleVerification: number;
  keywordLiveScan: number;
}

export interface InboxMessage {
  id: string;
  category: "风险预警" | "探测完成" | "发稿动态" | "系统公告";
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
  href?: string;
}

export interface AdminTenantRecord {
  followUps?: Array<{ at: string; note: string }>;
  id: string;
  email: string;
  companyName: string;
  planId: string;
  credits: number;
  status: "active" | "suspended";
  createdAt: string;
}

export interface AdminAuditEntry {
  id: string;
  actor: string;
  action: string;
  detail: string;
  createdAt: string;
}

export interface AdminAuthState {
  superAdminEmail: string;
  passwordSalt: string;
  passwordHash: string; // Salted SHA-256 hex; empty until first-time setup
}

export interface ArticleClaimEvidence {
  revision: number;
  position: number;
  sentence: string;
  source: string;
  location: string;
  quote: string;
  sourceDate: string;
  validUntil?: string;
  permission: "pending" | "internal" | "public";
  scopeChecked: boolean;
}

export interface GeoArticle {
  claimEvidence?: ArticleClaimEvidence[];
  revision?: number;
  baselineRoundId?: string;
  revisions?: Array<Pick<GeoArticle, "title" | "content" | "editorialChecks" | "publishedUrl" | "linkRecordedAt" | "updatedAt"> & { revision: number }>;
  id: string;
  brandId: string;
  title: string;
  targetPrompt: string;
  platform: GeoContentPlatform;
  skillId?: string;
  content: string;
  schemaJsonLd?: string;
  complianceIssues: string[];
  factCardHits?: string[];
  forbiddenHits?: string[];
  claimSignals?: ClaimSignal[];
  editorialChecks?: EditorialCheck[];
  status: "draft" | "published" | "rechecking" | "indexed";
  publishedUrl?: string;
  verification?: ArticleVerification;
  verificationHistory?: ArticleVerification[];
  actionId?: string;
  linkRecordedAt?: string;
  providerMode: "demo" | "live";
  modelUsed?: string;
  createdAt: string;
  updatedAt: string;
}

export type GeoSkillCategory =
  | "品牌建档"
  | "问句挖掘"
  | "曝光诊断"
  | "知乎/长文"
  | "小红书/社媒"
  | "权威PR/百科"
  | "官网Schema"
  | "口碑修复"
  | "出海GEO";

export interface GeoSkill {
  id: string;
  name: string;
  category: GeoSkillCategory;
  source: "official" | "custom";
  usageCount: number;
  description: string;
  positiveTrigger: string;
  negativeTrigger?: string;
  systemPrompt: string;
}
