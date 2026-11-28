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
  kind: "数据或价格" | "比较结论" | "研究归因";
  excerpt: string;
  hasSourceUrl: boolean;
}

export type EditorialDimensionKey = "industry" | "brand" | "legal" | "ethics" | "channel";

export interface EditorialCheck {
  key: EditorialDimensionKey;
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

export interface ArticleVerification {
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
  status: "pass" | "warn" | "fail";
  detail: string;
  fixSuggestion: string;
}

export interface SiteAuditReport {
  brandId: string;
  url: string;
  auditedAt: string;
  mode: "live" | "demo";
  score: number;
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
  baseUrl: string;
  model: string;
  availableModels: string[];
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
  verified: boolean;
  summary: string;
}

export interface BrandArchive {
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

export interface MonitorPrompt {
  id: string;
  brandId: string;
  text: string;
  intent: PromptIntent;
  tier?: PromptTier;
  heatScore?: number;
  enabled: boolean;
  createdAt: string;
}

export interface ProbeResult {
  id: string;
  brandId: string;
  promptId: string;
  promptText: string;
  engineId: string;
  engineName: string;
  model: string;
  retrievalMode?: RetrievalMode;
  roundId?: string;
  protocolHash?: string;
  sampleIndex?: number;
  providerMode: "demo" | "live";
  mentioned: boolean;
  rank: number | null; // 1, 2, 3... or null if unmentioned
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
  | "官网 FAQ + JSON-LD Schema"
  | "Reddit / Medium 出海评测";

export interface GeoArticle {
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
