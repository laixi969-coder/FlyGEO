import type {
  DistributionGateway,
  GatewayAuthMode,
  GatewayPresetType,
  GatewayScope,
  MediaChannel,
} from "@/types/geo";

export interface GatewayPresetMeta {
  preset: GatewayPresetType;
  label: string;
  shortLabel: string;
  category: "国内发稿平台 API" | "海外 PR 联发 API" | "自有站点直发" | "履约派单 / 达人 Webhook";
  defaultScope: GatewayScope;
  defaultAuthMode: GatewayAuthMode;
  defaultChannelTypes: Array<MediaChannel["channelType"]>;
  defaultEndpointUrl: string;
  officialPortalUrl?: string;
  endpointLabel: string;
  endpointPlaceholder: string;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
  apiSecretLabel?: string;
  apiSecretPlaceholder?: string;
  description: string;
  docHint: string;
}

export const GATEWAY_PRESETS: GatewayPresetMeta[] = [
  // --- 一、国内发稿平台 API（6 家独立预填提交地址，只需填密钥启用，便于比价择优）---
  {
    preset: "cn_meijiehezi",
    label: "媒介盒子（媒体盒子）发稿 API",
    shortLabel: "媒介盒子",
    category: "国内发稿平台 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    defaultEndpointUrl: "https://api.meijiehezi.com/v1/order/submit",
    officialPortalUrl: "https://www.meijiehezi.com/",
    endpointLabel: "媒介盒子发稿提交 API 地址（POST，已预填可按商务文档微调）",
    endpointPlaceholder: "https://api.meijiehezi.com/v1/order/submit",
    apiKeyLabel: "媒介盒子 AppKey / Token",
    apiKeyPlaceholder: "填入媒介盒子开放接口分配的 AppKey 或 Bearer Token",
    apiSecretLabel: "AppSecret（签名鉴权时填写，可选）",
    apiSecretPlaceholder: "用于 HMAC-SHA256 签名校验（可选）",
    description:
      "独立对接媒介盒子（meijiehezi.com）一手媒体与自媒体发稿资源，已预填提交网关地址，填入密钥并启用即可",
    docHint: "若媒介盒子商务分配了专属租户域名或路径，可直接在此框修改覆盖",
  },
  {
    preset: "cn_ruanwenjie",
    label: "软文街（kol.cn）发稿 API",
    shortLabel: "软文街",
    category: "国内发稿平台 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    defaultEndpointUrl: "https://api.kol.cn/v1/order/submit",
    officialPortalUrl: "https://www.kol.cn/",
    endpointLabel: "软文街发稿提交 API 地址（POST，已预填可按商务文档微调）",
    endpointPlaceholder: "https://api.kol.cn/v1/order/submit",
    apiKeyLabel: "软文街 AppKey / Token",
    apiKeyPlaceholder: "填入软文街（kol.cn）分配的 API Key 或 Token",
    apiSecretLabel: "AppSecret（可选）",
    apiSecretPlaceholder: "用于接口签名校验（可选）",
    description:
      "独立对接软文街（kol.cn）新闻媒体与 GEO 信源发布资源，已预填提交地址，填密钥即可比价切换",
    docHint: "在 kol.cn 开通企业/代理 API 后填入密钥，如有专属回调路径可直接修改",
  },
  {
    preset: "cn_meijiejishi",
    label: "媒介集市发稿 API",
    shortLabel: "媒介集市",
    category: "国内发稿平台 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    defaultEndpointUrl: "https://api.meijiejishi.com/v1/order/submit",
    officialPortalUrl: "https://www.meijiejishi.com/",
    endpointLabel: "媒介集市发稿提交 API 地址（POST，已预填可按商务文档微调）",
    endpointPlaceholder: "https://api.meijiejishi.com/v1/order/submit",
    apiKeyLabel: "媒介集市 AppKey / Token",
    apiKeyPlaceholder: "填入媒介集市分配的 API Key 或 Bearer Token",
    apiSecretLabel: "AppSecret（可选）",
    apiSecretPlaceholder: "用于签名校验（可选）",
    description:
      "独立对接媒介集市（meijiejishi.com）直采新闻源与行业垂直媒体发稿通道，支持记录参考均价便于比价",
    docHint: "开通媒介集市 API 后填入密钥即可单独启用或设为默认",
  },
  {
    preset: "cn_178rw",
    label: "178软文网发稿 API",
    shortLabel: "178软文网",
    category: "国内发稿平台 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    defaultEndpointUrl: "https://api.178rw.com/v1/order/submit",
    officialPortalUrl: "https://www.178rw.com/",
    endpointLabel: "178软文网发稿提交 API 地址（POST，已预填可按商务文档微调）",
    endpointPlaceholder: "https://api.178rw.com/v1/order/submit",
    apiKeyLabel: "178软文网 AppKey / Token",
    apiKeyPlaceholder: "填入 178软文网分配的 API Key 或 Token",
    apiSecretLabel: "AppSecret（可选）",
    apiSecretPlaceholder: "用于签名校验（可选）",
    description:
      "独立对接 178软文网（178rw.com）高性价比长尾自媒体与门户发稿通道，适合低成本铺量比价",
    docHint: "前往 178rw.com 企业级 API 专区获取密钥后填入即可启用",
  },
  {
    preset: "cn_jumei",
    label: "聚媒发稿 API",
    shortLabel: "聚媒",
    category: "国内发稿平台 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    defaultEndpointUrl: "https://api.jumeinet.com/v1/order/submit",
    officialPortalUrl: "https://www.jumeinet.com/",
    endpointLabel: "聚媒网发稿提交 API 地址（POST，已预填可按商务文档微调）",
    endpointPlaceholder: "https://api.jumeinet.com/v1/order/submit",
    apiKeyLabel: "聚媒 AppKey / Token",
    apiKeyPlaceholder: "填入聚媒网（jumeinet.com）分配的 API Key 或 Token",
    apiSecretLabel: "AppSecret（可选）",
    apiSecretPlaceholder: "用于签名校验（可选）",
    description:
      "独立对接聚媒网（jumeinet.com）新闻源与自媒体分发通道，已预填接口地址，可按价格择一使用",
    docHint: "开通聚媒 API 后填入鉴权密钥即可切换启用",
  },
  {
    preset: "cn_meitiguanjia",
    label: "媒体管家发稿 API",
    shortLabel: "媒体管家",
    category: "国内发稿平台 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    defaultEndpointUrl: "https://api.prfabu.com/v1/order/submit",
    officialPortalUrl: "https://www.prfabu.com/",
    endpointLabel: "媒体管家发稿提交 API 地址（POST，已预填可按商务文档微调）",
    endpointPlaceholder: "https://api.prfabu.com/v1/order/submit",
    apiKeyLabel: "媒体管家 AppKey / Token",
    apiKeyPlaceholder: "填入媒体管家（prfabu.com）分配的 API Key 或 Token",
    apiSecretLabel: "AppSecret（可选）",
    apiSecretPlaceholder: "用于签名校验（可选）",
    description:
      "独立对接媒体管家（prfabu.com）新闻媒体与全案媒介分发接口，支持单独测连通、记均价与设为默认通道",
    docHint: "开通媒体管家 API / OEM 接口后填入密钥，如有专属域名可直接覆盖",
  },
  {
    preset: "cn_pr_api",
    label: "其他国内聚合发稿 API（通用）",
    shortLabel: "其他国内发稿",
    category: "国内发稿平台 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    defaultEndpointUrl: "",
    endpointLabel: "发稿提交 API 地址（POST）",
    endpointPlaceholder: "https://api.your-pr-vendor.com/v1/order/submit",
    apiKeyLabel: "API Key / AppKey / Bearer Token",
    apiKeyPlaceholder: "填入发稿平台分配的 AppKey 或 Token",
    apiSecretLabel: "AppSecret（签名鉴权时填写，可选）",
    apiSecretPlaceholder: "用于 HMAC-SHA256 签名校验（可选）",
    description:
      "对接任意其他国内第三方软文/新闻源发稿供应商 API，支持自定义 Header 与签名鉴权",
    docHint: "可无限新增多个国内备用渠道商进行比价与分流",
  },

  // --- 二、海外 PR 联发 API ---
  {
    preset: "global_pr_api",
    label: "海外 PR 联发 API（ACCESSWIRE / EIN / ABNewswire）",
    shortLabel: "海外 PR API",
    category: "海外 PR 联发 API",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["海外媒体"],
    defaultEndpointUrl: "https://api.accessnewswire.com/v1/releases",
    officialPortalUrl: "https://www.accessnewswire.com/",
    endpointLabel: "海外 PR 提交接口（POST，已预填可按商务文档微调）",
    endpointPlaceholder: "https://api.accessnewswire.com/v1/releases",
    apiKeyLabel: "API Key / Bearer Token",
    apiKeyPlaceholder: "填入海外 PR 平台的 API Key",
    apiSecretLabel: "Secret Key（可选）",
    apiSecretPlaceholder: "部分海外 PR 网关需要 Secret",
    description:
      "面向出海品牌，自动分发英文/多语种新闻稿至 Yahoo / AP / Google News 等海外站点，覆盖 ChatGPT 与 Perplexity",
    docHint: "默认预填 Access Newswire 接口地址，亦可修改为 EIN / ABNewswire 或出海代理商网关",
  },

  // --- 三、自有站点直发 ---
  {
    preset: "wordpress",
    label: "WordPress REST API（官网 / 独立站直发）",
    shortLabel: "WordPress",
    category: "自有站点直发",
    defaultScope: "media",
    defaultAuthMode: "basic",
    defaultChannelTypes: ["自媒体", "新闻媒体"],
    defaultEndpointUrl: "https://your-site.com/wp-json/wp/v2/posts",
    officialPortalUrl: "https://developer.wordpress.org/rest-api/reference/posts/",
    endpointLabel: "WordPress REST 发稿端点（把 your-site.com 换为你的官网域名即可）",
    endpointPlaceholder: "https://blog.yourbrand.com/wp-json/wp/v2/posts",
    apiKeyLabel: "WordPress 用户名",
    apiKeyPlaceholder: "例：geo_editor",
    apiSecretLabel: "应用程序密码（Application Password）",
    apiSecretPlaceholder: "在 WP 后台「用户 → 个人资料」生成的 24 位应用密码",
    description:
      "零媒介费直发品牌官网博客/行业独立站，自动回填真实文章链接并同步进入效果复测",
    docHint: "只需把域名替换为你的 WordPress 站点地址（保留 /wp-json/wp/v2/posts 即可）",
  },
  {
    preset: "ghost",
    label: "Ghost Admin API（自有内容站 / 出海博客）",
    shortLabel: "Ghost CMS",
    category: "自有站点直发",
    defaultScope: "media",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["海外媒体", "自媒体"],
    defaultEndpointUrl: "https://your-ghost-site.com/ghost/api/admin/posts/?source=html",
    officialPortalUrl: "https://ghost.org/docs/admin-api/",
    endpointLabel: "Ghost Admin API 发稿端点（把 your-ghost-site.com 换为你的站点域名）",
    endpointPlaceholder: "https://insights.yourbrand.com/ghost/api/admin/posts/?source=html",
    apiKeyLabel: "Ghost Admin API Key（id:secret 格式）",
    apiKeyPlaceholder: "64位ID:64位Hex密钥（在 Ghost Integrations 获取）",
    description:
      "原生签发 Ghost HS256 JWT 直发文章，自动返回正式出稿链接，适合出海独立站与技术博客",
    docHint: "直接粘贴 Ghost 后台 Custom Integration 生成的 Admin API Key（含冒号）即可",
  },

  // --- 四、履约派单 / 达人 Webhook ---
  {
    preset: "feishu_webhook",
    label: "飞书群机器人 / 多维表格 Webhook",
    shortLabel: "飞书 Webhook",
    category: "履约派单 / 达人 Webhook",
    defaultScope: "both",
    defaultAuthMode: "none",
    defaultChannelTypes: ["新闻媒体", "自媒体", "海外媒体"],
    defaultEndpointUrl: "",
    officialPortalUrl: "https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot",
    endpointLabel: "飞书自定义机器人 / 自动化 Webhook URL",
    endpointPlaceholder: "https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx",
    apiKeyLabel: "附加认证 Token（多维表格自动化可选）",
    apiKeyPlaceholder: "普通群机器人留空即可",
    apiSecretLabel: "签名校验密钥（群机器人开启签名时填写）",
    apiSecretPlaceholder: "飞书机器人安全设置中的签名密钥（可选）",
    description:
      "将达人合作建联需求或人工发稿单实时推送卡片到飞书履约群/多维表格，零门槛承接代理商与内部媒介交付",
    docHint: "可配置多个飞书群（如「达人寻访群」「媒介发稿群」分流派单）",
  },
  {
    preset: "wecom_webhook",
    label: "企业微信群机器人 Webhook",
    shortLabel: "企微 Webhook",
    category: "履约派单 / 达人 Webhook",
    defaultScope: "both",
    defaultAuthMode: "none",
    defaultChannelTypes: ["新闻媒体", "自媒体", "海外媒体"],
    defaultEndpointUrl: "",
    officialPortalUrl: "https://developer.work.weixin.qq.com/document/path/91770",
    endpointLabel: "企业微信机器人 Webhook URL",
    endpointPlaceholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxxxxxx",
    apiKeyLabel: "备注标识（企微无需额外 Key）",
    apiKeyPlaceholder: "留空即可（key 已包含在 URL 中）",
    description:
      "以 Markdown 卡片自动将发稿单或达人建联需求同步至企业微信媒介/商务群",
    docHint: "在企业微信群「添加群机器人」复制 Webhook 地址填入即可生效",
  },
  {
    preset: "dingtalk_webhook",
    label: "钉钉群机器人 Webhook",
    shortLabel: "钉钉 Webhook",
    category: "履约派单 / 达人 Webhook",
    defaultScope: "both",
    defaultAuthMode: "none",
    defaultChannelTypes: ["新闻媒体", "自媒体", "海外媒体"],
    defaultEndpointUrl: "",
    officialPortalUrl: "https://open.dingtalk.com/document/robots/custom-robot-access",
    endpointLabel: "钉钉自定义机器人 Webhook URL",
    endpointPlaceholder: "https://oapi.dingtalk.com/robot/send?access_token=xxxxxxxx",
    apiKeyLabel: "关键词前缀（若启用关键词安全设置，可选）",
    apiKeyPlaceholder: "例：FlyGEO",
    apiSecretLabel: "加签密钥 SEC...（推荐开启加签）",
    apiSecretPlaceholder: "SECxxxxxxxxxxxxxxxx（可选）",
    description:
      "自动计算钉钉 HMAC-SHA256 加签并发送 Markdown 派单消息，适配达人建联与人工发稿",
    docHint: "支持加签（SEC）或自定义关键词两种安全模式",
  },
  {
    preset: "custom_webhook",
    label: "自定义 REST API / Webhook（n8n / Dify / 代理商网关）",
    shortLabel: "自定义 API",
    category: "履约派单 / 达人 Webhook",
    defaultScope: "both",
    defaultAuthMode: "bearer",
    defaultChannelTypes: ["新闻媒体", "自媒体", "海外媒体"],
    defaultEndpointUrl: "",
    endpointLabel: "自定义 HTTP POST 接收地址",
    endpointPlaceholder: "https://your-gateway.example.com/api/flygeo/dispatch",
    apiKeyLabel: "Bearer Token / API Key（可选）",
    apiKeyPlaceholder: "填入鉴权密钥",
    apiSecretLabel: "HMAC Secret（选 hmac_sign 时填写）",
    apiSecretPlaceholder: "可选签名密钥",
    description:
      "对接自研中转服务、n8n / Make 自动化工作流或任意代理商发稿/达人采买系统（如微播易/MCN内部工单接口）",
    docHint: "支持自定义鉴权 Header 与额外 JSON 请求头，并自动解析返回的 publishedUrl / orderId",
  },
];

export function getGatewayPresetMeta(preset: GatewayPresetType): GatewayPresetMeta {
  return GATEWAY_PRESETS.find((p) => p.preset === preset) || GATEWAY_PRESETS[GATEWAY_PRESETS.length - 1];
}

/**
 * 6 individually listed domestic PR platforms + global PR + WordPress + Feishu fulfillment.
 * Submission API URLs are pre-filled so admins only need to paste keys and enable.
 */
export const DEFAULT_DISTRIBUTION_GATEWAYS: DistributionGateway[] = [
  {
    id: "gw-cn-meijiehezi",
    name: "媒介盒子（媒体盒子）",
    preset: "cn_meijiehezi",
    scope: "media",
    enabled: false,
    isDefault: true,
    endpointUrl: "https://api.meijiehezi.com/v1/order/submit",
    authMode: "bearer",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    note: "meijiehezi.com · 已预填默认发稿提交地址，填入 AppKey/Token 并启用即可（如有专属域名可直接修改）",
    createdAt: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "gw-cn-ruanwenjie",
    name: "软文街（kol.cn）",
    preset: "cn_ruanwenjie",
    scope: "media",
    enabled: false,
    isDefault: false,
    endpointUrl: "https://api.kol.cn/v1/order/submit",
    authMode: "bearer",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    note: "kol.cn · 已预填默认发稿提交地址，填入密钥即可与其它发稿平台比价切换",
    createdAt: "2026-11-01T00:00:01.000Z",
  },
  {
    id: "gw-cn-meijiejishi",
    name: "媒介集市",
    preset: "cn_meijiejishi",
    scope: "media",
    enabled: false,
    isDefault: false,
    endpointUrl: "https://api.meijiejishi.com/v1/order/submit",
    authMode: "bearer",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    note: "meijiejishi.com · 已预填默认发稿提交地址，填入密钥即可进行价格对比与切换",
    createdAt: "2026-11-01T00:00:02.000Z",
  },
  {
    id: "gw-cn-178rw",
    name: "178软文网",
    preset: "cn_178rw",
    scope: "media",
    enabled: false,
    isDefault: false,
    endpointUrl: "https://api.178rw.com/v1/order/submit",
    authMode: "bearer",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    note: "178rw.com · 已预填默认发稿提交地址，长尾自媒体与门户发稿性价比高",
    createdAt: "2026-11-01T00:00:03.000Z",
  },
  {
    id: "gw-cn-jumei",
    name: "聚媒",
    preset: "cn_jumei",
    scope: "media",
    enabled: false,
    isDefault: false,
    endpointUrl: "https://api.jumeinet.com/v1/order/submit",
    authMode: "bearer",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    note: "jumeinet.com · 已预填默认发稿提交地址，填入密钥即可随时切换启用",
    createdAt: "2026-11-01T00:00:04.000Z",
  },
  {
    id: "gw-cn-meitiguanjia",
    name: "媒体管家",
    preset: "cn_meitiguanjia",
    scope: "media",
    enabled: false,
    isDefault: false,
    endpointUrl: "https://api.prfabu.com/v1/order/submit",
    authMode: "bearer",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["新闻媒体", "自媒体"],
    note: "prfabu.com · 已预填默认发稿提交地址，填入密钥即可比价选定",
    createdAt: "2026-11-01T00:00:05.000Z",
  },
  {
    id: "gw-global-pr",
    name: "海外 PR 联发通道（ACCESSWIRE / EIN）",
    preset: "global_pr_api",
    scope: "media",
    enabled: false,
    isDefault: false,
    endpointUrl: "https://api.accessnewswire.com/v1/releases",
    authMode: "bearer",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["海外媒体"],
    note: "已预填 Access Newswire 默认接口地址（也可替换为 EIN / ABNewswire 代理接口），自动匹配「海外媒体」",
    createdAt: "2026-11-01T00:00:06.000Z",
  },
  {
    id: "gw-wordpress-own",
    name: "自有官网 WordPress 直发通道",
    preset: "wordpress",
    scope: "media",
    enabled: false,
    isDefault: false,
    endpointUrl: "https://your-site.com/wp-json/wp/v2/posts",
    authMode: "basic",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["自媒体"],
    publishStatus: "publish",
    note: "将 your-site.com 换为你的官网域名，填入 WordPress 用户名 + 应用程序密码并启用即可直发回填 URL",
    createdAt: "2026-11-01T00:00:07.000Z",
  },
  {
    id: "gw-feishu-fulfill",
    name: "飞书群履约派单（达人建联 / 人工发稿）",
    preset: "feishu_webhook",
    scope: "creator",
    enabled: false,
    isDefault: true,
    endpointUrl: "",
    authMode: "none",
    apiKey: "",
    apiSecret: "",
    defaultChannelTypes: ["新闻媒体", "自媒体", "海外媒体"],
    note: "客户提交达人建联或定制寻访后，实时推送飞书卡片到媒介履约群跟进交付",
    createdAt: "2026-11-01T00:00:08.000Z",
  },
];

/**
 * Helper to select active gateways for media publishing or creator inquiry dispatch.
 */
export function getActiveMediaGateways(gateways: DistributionGateway[]): DistributionGateway[] {
  return gateways.filter(
    (g) => g.enabled && (g.serverManaged || Boolean(g.endpointUrl?.trim())) && (g.scope === "media" || g.scope === "both")
  );
}

export function getActiveCreatorGateways(gateways: DistributionGateway[]): DistributionGateway[] {
  return gateways.filter(
    (g) => g.enabled && (g.serverManaged || Boolean(g.endpointUrl?.trim())) && (g.scope === "creator" || g.scope === "both")
  );
}

/**
 * Resolve the best default gateway for a given media channel:
 * 1. Explicitly pinned `channel.gatewayId` (if active)
 * 2. Active gateway matching `channel.channelType` (preferring isDefault, then lowest referenceUnitPrice)
 * 3. Default active media gateway
 * 4. First active media gateway
 */
export function resolveGatewayForChannel(
  channel: MediaChannel | null,
  gateways: DistributionGateway[]
): DistributionGateway | null {
  const active = getActiveMediaGateways(gateways);
  if (active.length === 0) return null;
  if (channel?.gatewayId) {
    const pinned = active.find((g) => g.id === channel.gatewayId);
    if (pinned) return pinned;
  }
  if (channel) {
    const matched = active.filter((g) => g.defaultChannelTypes?.includes(channel.channelType));
    if (matched.length > 0) {
      const def = matched.find((g) => g.isDefault);
      if (def) return def;
      const priced = matched
        .filter((g) => typeof g.referenceUnitPrice === "number" && g.referenceUnitPrice > 0)
        .sort((a, b) => (a.referenceUnitPrice || 0) - (b.referenceUnitPrice || 0));
      return priced[0] || matched[0];
    }
  }
  return active.find((g) => g.isDefault) || active[0];
}
