import { splitCsvLine } from "./diagnostics";
import {
  decomposeKeywordsRuleBased,
  extractEntriesFromText,
  normalizeTermKey,
} from "./keywordDecomposer";
import type {
  BrandArchive,
  BrandFactCard,
  BrandIdentity,
  BrandProfile,
  FactCardNumber,
  MarketScope,
  PromptIntent,
  PromptTier,
} from "@/types/geo";

export interface ParsedBrandIntakePrompt {
  text: string;
  coreKeyword?: string;
  longTailKeyword?: string;
  intent: PromptIntent;
  tier: PromptTier;
  heatScore: number;
}

export interface ParsedBrandIntake {
  matchedTemplate: boolean;
  matchedFieldCount: number;
  profile: {
    name: string;
    aliases: string[];
    market: MarketScope;
    identity: BrandIdentity;
    region: string;
    categories: string[];
    website: string;
    summary: string;
    competitors: string[];
  };
  factCard: BrandFactCard;
  archive: BrandArchive;
  prompts: ParsedBrandIntakePrompt[];
  keywords: string[];
  warnings: string[];
}

function escapeCsv(val: string): string {
  const s = String(val ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function escapeHtml(val: string): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function identityToCn(id?: BrandIdentity): string {
  if (id === "dealer") return "经销商 / 门店";
  if (id === "service_provider") return "服务商 / 机构";
  return "品牌方";
}

function marketToCn(m?: MarketScope): string {
  return m === "global" ? "海外市场" : "国内市场";
}

function formatKeyNumbers(nums?: FactCardNumber[]): string {
  if (!nums || nums.length === 0) return "";
  return nums.map((n) => `${n.label} | ${n.value} | ${n.source} | ${n.asOf}`).join("\n");
}

function formatProducts(archive?: BrandArchive): string {
  if (!archive?.products?.length) return "";
  return archive.products
    .map((p) => `${p.name} | ${p.targetCustomer} | ${p.description}`)
    .join("\n");
}

function formatFaqs(archive?: BrandArchive): string {
  if (!archive?.faqs?.length) return "";
  return archive.faqs.map((f) => `${f.question} | ${f.answer}`).join("\n");
}

function formatPeople(archive?: BrandArchive): string {
  if (!archive?.people?.length) return "";
  return archive.people.map((p) => `${p.name} | ${p.role} | ${p.bio}`).join("\n");
}

function formatCredentials(archive?: BrandArchive): string {
  if (!archive?.credentials?.length) return "";
  return archive.credentials.map((c) => `${c.title} | ${c.validUntil}`).join("\n");
}

function formatCases(archive?: BrandArchive): string {
  if (!archive?.cases?.length) return "";
  return archive.cases.map((c) => `${c.client} | ${c.outcome}`).join("\n");
}

interface TemplateFieldSpec {
  section: string;
  key: string;
  label: string;
  hint: string;
  example: string;
  multiline?: boolean;
  value: (brand?: BrandProfile) => string;
}

const TEMPLATE_FIELDS: TemplateFieldSpec[] = [
  {
    section: "一、基础身份",
    key: "name",
    label: "品牌名称",
    hint: "必填：对外常用品牌名",
    example: "星澜咖啡机",
    value: (b) => b?.name || "",
  },
  {
    section: "一、基础身份",
    key: "aliases",
    label: "品牌别名/简称/英文名",
    hint: "选填：多个用顿号「、」分隔",
    example: "星澜商用咖啡、StarCrest Coffee",
    value: (b) => (b?.aliases || []).join("、"),
  },
  {
    section: "一、基础身份",
    key: "legalEntity",
    label: "工商注册公司全称",
    hint: "选填：营业执照登记主体名称",
    example: "星澜智能设备（上海）有限公司",
    value: (b) => b?.archive?.legalEntity || "",
  },
  {
    section: "一、基础身份",
    key: "market",
    label: "目标市场",
    hint: "填：国内市场 或 海外市场",
    example: "国内市场",
    value: (b) => (b ? marketToCn(b.market) : "国内市场"),
  },
  {
    section: "一、基础身份",
    key: "identity",
    label: "企业身份",
    hint: "填：品牌方 / 经销商或门店 / 服务商或机构",
    example: "品牌方",
    value: (b) => (b ? identityToCn(b.identity) : "品牌方"),
  },
  {
    section: "一、基础身份",
    key: "region",
    label: "主营地域/服务覆盖范围",
    hint: "经销商或本地服务商必填",
    example: "上海及华东地区",
    value: (b) => b?.region || "",
  },
  {
    section: "一、基础身份",
    key: "website",
    label: "官方网站",
    hint: "无官网可留空",
    example: "https://example.com",
    value: (b) => b?.website || "",
  },
  {
    section: "一、基础身份",
    key: "categories",
    label: "核心业务品类/产品领域",
    hint: "必填：多个用顿号「、」分隔，将用于品类词库分区",
    example: "商用全自动咖啡机、办公室咖啡机租赁、茶水间现磨咖啡方案",
    value: (b) => (b?.categories || []).join("、"),
  },
  {
    section: "一、基础身份",
    key: "competitors",
    label: "主要同行竞品",
    hint: "选填：3-6 个主要竞争品牌，用顿号「、」分隔",
    example: "瑞幸企业版、咖乐美、德龙商用",
    value: (b) => (b?.competitors || []).join("、"),
  },
  {
    section: "一、基础身份",
    key: "summary",
    label: "一句话生意简介",
    hint: "60-120字：面向什么客群、提供什么产品/服务、核心商业模式",
    example:
      "面向中大型企业与精品酒店的全自动商用现磨咖啡机品牌，提供设备直售与按杯订阅维护服务，主打静音双豆仓与 4 小时上门维保。",
    multiline: true,
    value: (b) => b?.summary || "",
  },
  {
    section: "二、品牌权威事实卡（AI 引用唯一口径）",
    key: "definition",
    label: "品牌定义句",
    hint: "希望 AI 介绍你时直接引用的一句客观定义",
    example:
      "星澜咖啡机是面向 50-250 人企业茶水间的全自动商用现磨咖啡机品牌，主打静音双豆仓与华东 4 小时上门维保。",
    multiline: true,
    value: (b) => b?.factCard?.definition || "",
  },
  {
    section: "二、品牌权威事实卡（AI 引用唯一口径）",
    key: "advantages",
    label: "核心差异化优势",
    hint: "写可验证的事实差异，避免空泛形容词",
    example: "自建工程师服务网点（非外包代理）、双豆仓支持深度/中浅烘同步切换、按杯订阅含定期深度清洗。",
    multiline: true,
    value: (b) => b?.factCard?.advantages || "",
  },
  {
    section: "二、品牌权威事实卡（AI 引用唯一口径）",
    key: "suitableFor",
    label: "适合的客群与场景",
    hint: "明确客群规模、预算档位、区域与核心痛点",
    example: "50-250 人规模的华东企业行政团队、研发中心、联合办公空间及精品酒店。",
    multiline: true,
    value: (b) => b?.factCard?.suitableFor || "",
  },
  {
    section: "二、品牌权威事实卡（AI 引用唯一口径）",
    key: "notSuitableFor",
    label: "不适合的客群与边界",
    hint: "写清诚实边界可大幅提升 AI 搜索信任度",
    example: "30 人以下超小团队、仅追求极低价家用机的个人用户。",
    multiline: true,
    value: (b) => b?.factCard?.notSuitableFor || "",
  },
  {
    section: "二、品牌权威事实卡（AI 引用唯一口径）",
    key: "keyNumbers",
    label: "可核验关键数字",
    hint: "每行一条，用竖线「|」分隔：指标名 | 数值 | 数据出处 | 口径时间(YYYY-MM)",
    example: "静音运行分贝 | ≤58dB | 第三方声学实测报告 | 2026-09\n上门维保SLA | 华东4小时上门 | 官方服务条款 | 2026-10",
    multiline: true,
    value: (b) => formatKeyNumbers(b?.factCard?.keyNumbers),
  },
  {
    section: "二、品牌权威事实卡（AI 引用唯一口径）",
    key: "forbiddenWords",
    label: "禁用词/合规红线",
    hint: "核对台自动拦截的极限词或敏感表达，用顿号「、」分隔",
    example: "全国第一、全网最低价、零故障、绝对静音",
    value: (b) => (b?.factCard?.forbiddenWords || []).join("、"),
  },
  {
    section: "三、产品、FAQ、背书与案例（每行一条，用竖线 | 分隔）",
    key: "products",
    label: "核心产品与服务清单",
    hint: "每行一条：产品/服务名 | 适用客群 | 核心卖点与规格",
    example: "星澜 S8 Pro 全自动商用机 | 50-250人企业茶水间 | 双豆仓切换，日均出杯120-250杯，噪音≤58dB",
    multiline: true,
    value: (b) => formatProducts(b?.archive),
  },
  {
    section: "三、产品、FAQ、背书与案例（每行一条，用竖线 | 分隔）",
    key: "faqs",
    label: "客户高频问答 FAQ",
    hint: "每行一条：客户高频提问 | 官方标准回答",
    example: "按杯订阅是否有隐性费用？ | 免设备押金，按实际出杯结算，含精选咖啡豆与4小时上门维保。",
    multiline: true,
    value: (b) => formatFaqs(b?.archive),
  },
  {
    section: "三、产品、FAQ、背书与案例（每行一条，用竖线 | 分隔）",
    key: "people",
    label: "创始人与核心专家",
    hint: "每行一条：姓名 | 职务 | 专业背景与头衔",
    example: "林致远 | 硬件研发负责人 | 12年商用萃取与低噪研磨机构研发经验",
    multiline: true,
    value: (b) => formatPeople(b?.archive),
  },
  {
    section: "三、产品、FAQ、背书与案例（每行一条，用竖线 | 分隔）",
    key: "credentials",
    label: "荣誉资质与证书",
    hint: "每行一条：证书/奖项名称 | 有效期至(YYYY-MM)",
    example: "ISO 9001 质量管理体系认证 | 2028-06\n高新技术企业认证 | 2027-12",
    multiline: true,
    value: (b) => formatCredentials(b?.archive),
  },
  {
    section: "三、产品、FAQ、背书与案例（每行一条，用竖线 | 分隔）",
    key: "cases",
    label: "标杆客户案例",
    hint: "每行一条：客户行业/称呼 | 可量化交付成果",
    example: "上海张江某180人研发中心 | 替换旧设备后早高峰排队缩短60%，年度茶水间成本下降22%",
    multiline: true,
    value: (b) => formatCases(b?.archive),
  },
  {
    section: "四、首批监测问法与关键词（选填，将自动写入题库与词池）",
    key: "prompts",
    label: "客户常问问题/监测问法",
    hint: "每行一个客户可能会问 AI 的真实问题",
    example: "50-200人办公室采购全自动现磨咖啡机推荐哪些品牌？\n上海办公室咖啡机租赁哪家售后响应快？",
    multiline: true,
    value: () => "",
  },
  {
    section: "四、首批监测问法与关键词（选填，将自动写入题库与词池）",
    key: "keywords",
    label: "重点关注关键词",
    hint: "可粘贴 5118/行业核心词、长尾词、避坑词，用顿号或换行分隔",
    example: "商用全自动咖啡机、办公室咖啡机租赁、商用咖啡机避坑",
    multiline: true,
    value: () => "",
  },
];

/**
 * Generates a UTF-8 BOM CSV spreadsheet template (opens directly in Excel / WPS / Numbers).
 */
export function generateBrandIntakeCsv(brand?: BrandProfile): string {
  const header = ["所属模块", "字段名称", "填写内容（请在此列填写）", "填写说明与示例"];
  const rows = TEMPLATE_FIELDS.map((f) => [
    f.section,
    f.label,
    f.value(brand),
    `${f.hint}（示例：${f.example.replace(/\n/g, " ； ")}）`,
  ]);
  return (
    "\uFEFF" +
    [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\r\n")
  );
}

/**
 * Generates a clean Markdown (.md) intake document (ideal for Feishu / Notion / Markdown editors).
 */
export function generateBrandIntakeMarkdown(brand?: BrandProfile): string {
  const title = brand
    ? `# FlyGEO 品牌资料核对与补充表（${brand.name}）`
    : "# FlyGEO 品牌 / 企业 GEO 建档资料采集表";

  const lines: string[] = [
    title,
    "",
    "> **填写说明**：请直接在对应字段冒号后或代码块/列表下填写贵司真实资料（不确定的项可留空，切勿编造数据）。填完后保存为 `.md` / `.docx` / `.txt` 发回，FlyGEO 系统将自动识别并一键建立品牌权威知识库与监测题库。",
    "",
  ];

  let lastSection = "";
  for (const f of TEMPLATE_FIELDS) {
    if (f.section !== lastSection) {
      lines.push(`## ${f.section}`, "");
      lastSection = f.section;
    }
    const val = f.value(brand);
    if (f.multiline) {
      lines.push(`### ${f.label}`);
      lines.push(`> ${f.hint}`);
      if (!val) {
        lines.push(`> 示例：${f.example.replace(/\n/g, " / ")}`);
      }
      lines.push("");
      lines.push(val || "");
      lines.push("");
    } else {
      lines.push(`- **${f.label}**：${val}`);
      if (!val) {
        lines.push(`  <!-- ${f.hint}；示例：${f.example} -->`);
      }
    }
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/**
 * Generates a Word-compatible (.doc) HTML document with clean tables for enterprise clients.
 * Opens directly in Microsoft Word and WPS; clients can save as .docx or .doc and send back.
 */
export function generateBrandIntakeWordDoc(brand?: BrandProfile): string {
  const title = brand
    ? `FlyGEO 品牌资料核对与补充表 — ${brand.name}`
    : "FlyGEO 品牌 / 企业 GEO 建档资料采集表";

  const rowsHtml = TEMPLATE_FIELDS.map(
    (f) => `
      <tr>
        <td style="width:18%;background:#f4f5f6;font-weight:600;color:#111315;">${escapeHtml(f.section)}</td>
        <td style="width:20%;font-weight:600;color:#111315;">${escapeHtml(f.label)}</td>
        <td style="width:36%;color:#111315;white-space:pre-wrap;">${escapeHtml(f.value(brand))}</td>
        <td style="width:26%;color:#6b727a;font-size:11px;">${escapeHtml(f.hint)}<br/><em>示例：${escapeHtml(f.example).replace(/\n/g, "<br/>")}</em></td>
      </tr>`
  ).join("");

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; color: #111315; line-height: 1.5; font-size: 13px; }
  h1 { font-size: 18px; margin-bottom: 6px; color: #0f766e; }
  .tip { background: #f1f3f5; padding: 10px 12px; border-left: 3px solid #0f766e; margin-bottom: 14px; font-size: 12px; color: #4a5056; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #d0d5dd; padding: 8px 10px; vertical-align: top; text-align: left; }
  th { background: #0f766e; color: #ffffff; font-weight: 600; font-size: 12px; }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="tip">
    <strong>填写说明：</strong>请直接在「填写内容」列输入贵司真实资料（不确定的项可留空）。多条记录请换行填写，并用竖线「|」分隔字段。填写完毕后保存为 <strong>.docx</strong> 或 <strong>.doc</strong> 发回，即可在 FlyGEO 中一键自动读取建档。
  </div>
  <table>
    <thead>
      <tr>
        <th>所属模块</th>
        <th>字段名称</th>
        <th>填写内容（请在此列填写）</th>
        <th>填写说明与示例</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
</body>
</html>`;
}

// =====================================================================
// Fast Deterministic Parser (CSV / XLSX / Word HTML .doc / DOCX / MD / TXT)
// =====================================================================

const LABEL_TO_KEY: Array<{ key: string; re: RegExp }> = [
  { key: "name", re: /^(品牌名称|品牌名|企业简称|品牌|brand\s*name)$/i },
  { key: "aliases", re: /^(品牌别名|别名|品牌别名\/简称\/英文名|简称|英文名|aliases?)$/i },
  { key: "legalEntity", re: /^(工商注册公司全称|公司全称|官方登记主体|登记主体|企业全称|公司名称|legal\s*entity)$/i },
  { key: "market", re: /^(目标市场|主战场市场|市场|market)$/i },
  { key: "identity", re: /^(企业身份|品牌身份|身份|业务角色|identity)$/i },
  { key: "region", re: /^(主营地域|主营地域\/服务覆盖范围|服务区域|覆盖区域|所在地区|地域|region)$/i },
  { key: "website", re: /^(官方网站|官网|官网地址|网址|website|url)$/i },
  { key: "categories", re: /^(核心业务品类|核心业务品类\/产品领域|业务品类|产品品类|细分领域|所属领域|行业品类|categories?)$/i },
  { key: "competitors", re: /^(主要同行竞品|同行竞品|主要竞品|竞品|竞争对手|competitors?)$/i },
  { key: "summary", re: /^(一句话生意简介|生意简介|品牌简介|企业简介|业务简介|公司简介|summary)$/i },
  { key: "definition", re: /^(品牌定义句|品牌一句话定义|权威定义|definition)$/i },
  { key: "advantages", re: /^(核心差异化优势|品牌核心优势|核心优势|差异化优势|竞争优势|advantages?)$/i },
  { key: "suitableFor", re: /^(适合的客群与场景|适合人群|适合客群|适用场景|适合|suitable\s*for)$/i },
  { key: "notSuitableFor", re: /^(不适合的客群与边界|不适合人群|不适合|适用边界|诚实边界|not\s*suitable\s*for)$/i },
  { key: "keyNumbers", re: /^(可核验关键数字|关键数字|核心数据|数据口径|key\s*numbers?)$/i },
  { key: "forbiddenWords", re: /^(禁用词|禁用词\/合规红线|合规红线|违禁词|禁用表达|forbidden\s*words?)$/i },
  { key: "products", re: /^(核心产品与服务清单|产品与服务|核心产品|产品清单|产品服务|products?)$/i },
  { key: "faqs", re: /^(客户高频问答\s*faq|客户高频问答|高频问答|问答口径|常见问题|faqs?)$/i },
  { key: "people", re: /^(创始人与核心专家|核心专家|核心团队|创始人|专家团队|people|team)$/i },
  { key: "credentials", re: /^(荣誉资质与证书|荣誉资质|资质证书|认证与奖项|credentials?)$/i },
  { key: "cases", re: /^(标杆客户案例|客户案例|成功案例|典型案例|cases?)$/i },
  { key: "prompts", re: /^(客户常问问题\/监测问法|客户常问问题|监测问法|场景问法|首批问法|prompts?)$/i },
  { key: "keywords", re: /^(重点关注关键词|核心关键词|关注关键词|关键词|keywords?)$/i },
];

function matchFieldKey(rawLabel: string): string | null {
  const cleaned = String(rawLabel || "")
    .normalize("NFKC")
    .replace(/^[\s#*\-•·\d.、]+/, "")
    .replace(/[*`【】[\]（）()]/g, (m) => (m === "(" || m === ")" ? m : ""))
    .replace(/[:：]\s*$/, "")
    .trim();
  if (!cleaned) return null;
  for (const item of LABEL_TO_KEY) {
    if (item.re.test(cleaned)) return item.key;
  }
  return null;
}

function cleanValue(raw: string): string {
  const v = String(raw || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  if (!v) return "";
  if (/^(\[请填写.*\]|（请填写.*）|\(请填写.*\)|待填写|暂无|无|-|--)$/i.test(v)) return "";
  return v;
}

function splitList(raw: string): string[] {
  return [
    ...new Set(
      cleanValue(raw)
        .split(/[、，,;；\r\n]+/)
        .map((s) => s.replace(/^[\s\-•·*]+/, "").trim())
        .filter((s) => s.length >= 1)
    ),
  ];
}

function parsePipeLines(raw: string): string[][] {
  return cleanValue(raw)
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s\-•·*\d.、]+/, "").trim())
    .filter((line) => line && !/^示例[:：]/.test(line) && !/^>/.test(line))
    .map((line) =>
      line
        .replace(/^\||\|$/g, "")
        .split(/[|｜]/)
        .map((c) => c.trim())
    )
    .filter((cols) => cols.some(Boolean));
}

function buildIntakeFromFieldMap(fields: Record<string, string>): ParsedBrandIntake {
  const warnings: string[] = [];
  const matchedFieldCount = Object.values(fields).filter((v) => Boolean(cleanValue(v))).length;

  const name = cleanValue(fields.name || "");
  const aliases = splitList(fields.aliases || "");
  const legalEntity = cleanValue(fields.legalEntity || "");

  const marketRaw = cleanValue(fields.market || "").toLowerCase();
  const market: MarketScope =
    /海外|全球|出海|国际|global|overseas|us|eu/.test(marketRaw) ? "global" : "domestic";

  const identityRaw = cleanValue(fields.identity || "").toLowerCase();
  const identity: BrandIdentity =
    /经销|代理|门店|渠道|dealer|store/.test(identityRaw)
      ? "dealer"
      : /服务商|机构|咨询|saas|代运营|service/.test(identityRaw)
        ? "service_provider"
        : "brand_owner";

  const region = cleanValue(fields.region || "");
  const website = cleanValue(fields.website || "");
  const categories = splitList(fields.categories || "");
  const competitors = splitList(fields.competitors || "");
  const summary = cleanValue(fields.summary || "");

  const now = new Date().toISOString();
  const ym = now.slice(0, 7);

  const keyNumbers: FactCardNumber[] = parsePipeLines(fields.keyNumbers || "")
    .filter((cols) => cols.length >= 2 && cols[0] && cols[1])
    .map((cols, idx) => ({
      id: `num-in-${idx}-${Date.now()}`,
      label: cols[0],
      value: cols[1],
      source: cols[2] || "企业提供资料",
      asOf: cols[3] && /^\d{4}-\d{2}/.test(cols[3]) ? cols[3].slice(0, 7) : ym,
    }));

  const factCard: BrandFactCard = {
    definition: cleanValue(fields.definition || ""),
    advantages: cleanValue(fields.advantages || ""),
    suitableFor: cleanValue(fields.suitableFor || ""),
    notSuitableFor: cleanValue(fields.notSuitableFor || ""),
    keyNumbers,
    forbiddenWords: splitList(fields.forbiddenWords || ""),
    updatedAt: now,
  };

  const products = parsePipeLines(fields.products || "")
    .filter((cols) => cols[0])
    .map((cols, idx) => ({
      id: `prod-in-${idx}-${Date.now()}`,
      name: cols[0],
      targetCustomer: cols[1] || "目标客群",
      description: cols[2] || cols[1] || "",
    }));

  const faqs = parsePipeLines(fields.faqs || "")
    .filter((cols) => cols.length >= 2 && cols[0] && cols[1])
    .map((cols, idx) => ({
      id: `faq-in-${idx}-${Date.now()}`,
      question: cols[0].replace(/^Q[:：]\s*/i, ""),
      answer: cols[1].replace(/^A[:：]\s*/i, ""),
    }));

  const people = parsePipeLines(fields.people || "")
    .filter((cols) => cols[0])
    .map((cols, idx) => ({
      id: `ppl-in-${idx}-${Date.now()}`,
      name: cols[0],
      role: cols[1] || "核心负责人",
      bio: cols[2] || "",
    }));

  const credentials = parsePipeLines(fields.credentials || "")
    .filter((cols) => cols[0])
    .map((cols, idx) => ({
      id: `cred-in-${idx}-${Date.now()}`,
      title: cols[0],
      validUntil: cols[1] || "长期有效",
    }));

  const cases = parsePipeLines(fields.cases || "")
    .filter((cols) => cols.length >= 2 && cols[0] && cols[1])
    .map((cols, idx) => ({
      id: `case-in-${idx}-${Date.now()}`,
      client: cols[0],
      outcome: cols[1],
    }));

  const archive: BrandArchive = {
    legalEntity,
    products,
    faqs,
    people,
    credentials,
    cases,
  };

  const brandStub: Partial<BrandProfile> = {
    name,
    aliases,
    market,
    identity,
    region,
    categories,
    competitors,
    archive,
  };

  // Parse prompts and keywords cleanly
  const rawPromptLines = cleanValue(fields.prompts || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\-•·*\d.、]+/, "").trim())
    .filter((l) => l.length >= 4 && !/^示例[:：]/.test(l));

  const keywords = splitList(fields.keywords || "");

  const prompts: ParsedBrandIntakePrompt[] = [];
  const seenPrompt = new Set<string>();

  if (rawPromptLines.length > 0) {
    const decomposed = decomposeKeywordsRuleBased({
      entries: rawPromptLines.map((t) => ({ rawTerm: t, promptHint: t })),
      brand: brandStub,
      scopeType: "brand",
      scopeName: name || categories[0] || "品牌",
      sourceKind: "import_document",
      defaultSourceLabel: "企业建档模板",
      maxItems: 40,
    });
    for (const item of decomposed.items) {
      const k = normalizeTermKey(item.suggestedPrompt);
      if (seenPrompt.has(k)) continue;
      seenPrompt.add(k);
      prompts.push({
        text: item.suggestedPrompt,
        coreKeyword: item.coreKeyword,
        longTailKeyword: item.longTailKeyword,
        intent: item.intent,
        tier: item.tier,
        heatScore: item.heatScore,
      });
    }
  }

  // Also convert provided keywords into starter prompts if prompts list is sparse
  if (keywords.length > 0 && prompts.length < 10) {
    const kwEntries = extractEntriesFromText(keywords.join("\n"), "企业建档模板");
    const decomposed = decomposeKeywordsRuleBased({
      entries: kwEntries,
      brand: brandStub,
      scopeType: categories[0] ? "category" : "brand",
      scopeName: categories[0] || name || "品牌",
      sourceKind: "import_document",
      defaultSourceLabel: "企业建档模板",
      maxItems: 20,
    });
    for (const item of decomposed.items) {
      const k = normalizeTermKey(item.suggestedPrompt);
      if (seenPrompt.has(k)) continue;
      seenPrompt.add(k);
      prompts.push({
        text: item.suggestedPrompt,
        coreKeyword: item.coreKeyword,
        longTailKeyword: item.longTailKeyword,
        intent: item.intent,
        tier: item.tier,
        heatScore: item.heatScore,
      });
      if (prompts.length >= 25) break;
    }
  }

  if (!name) {
    warnings.push("未在模板中识别到「品牌名称」，请补充或检查表格内容。");
  }

  return {
    matchedTemplate: matchedFieldCount >= 2,
    matchedFieldCount,
    profile: {
      name,
      aliases,
      market,
      identity,
      region,
      categories,
      website,
      summary,
      competitors,
    },
    factCard,
    archive,
    prompts,
    keywords,
    warnings,
  };
}

/**
 * Parses a 2D table (from CSV, XLSX, or Word HTML .doc) generated by our Brand Intake Template.
 */
export function parseBrandIntakeRows(rows: string[][]): ParsedBrandIntake {
  const fields: Record<string, string> = {};
  const nonEmpty = rows
    .map((r) => r.map((c) => String(c ?? "").trim()))
    .filter((r) => r.some(Boolean));

  // Detect label & value column indices from header row if present
  let labelCol = -1;
  let valueCol = -1;
  let startRow = 0;

  for (let i = 0; i < Math.min(4, nonEmpty.length); i++) {
    const cells = nonEmpty[i];
    const lIdx = cells.findIndex((c) => /^(字段名称|字段项|项目|字段|field)$/i.test(c));
    const vIdx = cells.findIndex((c) => /^(填写内容|内容|资料内容|值|value)/i.test(c));
    if (lIdx >= 0 && vIdx >= 0) {
      labelCol = lIdx;
      valueCol = vIdx;
      startRow = i + 1;
      break;
    }
  }

  for (let i = startRow; i < nonEmpty.length; i++) {
    const cells = nonEmpty[i];
    let key: string | null = null;
    let val = "";

    if (labelCol >= 0 && valueCol >= 0) {
      key = matchFieldKey(cells[labelCol] || "");
      val = cells[valueCol] || "";
    } else {
      // Fallback: check col 0 or col 1 for known field labels
      const k0 = matchFieldKey(cells[0] || "");
      const k1 = matchFieldKey(cells[1] || "");
      if (k1) {
        key = k1;
        val = cells[2] || "";
      } else if (k0) {
        key = k0;
        val = cells[1] || "";
      }
    }

    if (key && cleanValue(val)) {
      fields[key] = fields[key] ? `${fields[key]}\n${val}` : val;
    }
  }

  return buildIntakeFromFieldMap(fields);
}

/**
 * Parses Markdown / TXT / DOCX text (or CSV text) into ParsedBrandIntake.
 */
export function parseBrandIntakeText(rawText: string): ParsedBrandIntake {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!cleaned) return buildIntakeFromFieldMap({});

  // Check if JSON
  if (cleaned.startsWith("{")) {
    try {
      const obj = JSON.parse(cleaned) as Record<string, unknown>;
      if (obj.profile && typeof obj.profile === "object") {
        const p = obj.profile as Record<string, unknown>;
        const fc = (obj.factCard || {}) as Record<string, unknown>;
        const ar = (obj.archive || {}) as Record<string, unknown>;
        return buildIntakeFromFieldMap({
          name: String(p.name || ""),
          aliases: Array.isArray(p.aliases) ? p.aliases.join("、") : String(p.aliases || ""),
          legalEntity: String(ar.legalEntity || ""),
          market: String(p.market || ""),
          identity: String(p.identity || ""),
          region: String(p.region || ""),
          website: String(p.website || ""),
          categories: Array.isArray(p.categories) ? p.categories.join("、") : String(p.categories || ""),
          competitors: Array.isArray(p.competitors) ? p.competitors.join("、") : String(p.competitors || ""),
          summary: String(p.summary || ""),
          definition: String(fc.definition || ""),
          advantages: String(fc.advantages || ""),
          suitableFor: String(fc.suitableFor || ""),
          notSuitableFor: String(fc.notSuitableFor || ""),
          forbiddenWords: Array.isArray(fc.forbiddenWords)
            ? fc.forbiddenWords.join("、")
            : String(fc.forbiddenWords || ""),
        });
      }
    } catch {
      // Fall through to text parser
    }
  }

  // Check if CSV/TSV with template header
  const firstLine = cleaned.split(/\r?\n/)[0] || "";
  if (/字段名称/.test(firstLine) && /填写内容/.test(firstLine)) {
    const records: string[] = [];
    let current = "";
    let inQuotes = false;
    for (const line of cleaned.split(/\r?\n/)) {
      current = current ? `${current}\n${line}` : line;
      for (const ch of line) if (ch === '"') inQuotes = !inQuotes;
      if (!inQuotes) {
        if (current.trim()) records.push(current);
        current = "";
      }
    }
    const rows = records.map((r) => splitCsvLine(r));
    return parseBrandIntakeRows(rows);
  }

  // Parse Markdown / Word plain text line-by-line
  const fields: Record<string, string> = {};
  let currentKey: string | null = null;
  const lines = cleaned.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(">")) continue; // Template instruction blockquote
    if (/^示例[:：]/.test(trimmed)) continue;

    // 1. Heading like "### 核心产品与服务清单"
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const k = matchFieldKey(headingMatch[1]);
      currentKey = k;
      continue;
    }

    // 2. Key-Value line like "- **品牌名称**：星澜咖啡机" or "品牌名称: 星澜咖啡机"
    const kvMatch = trimmed.match(/^(?:[-*•·]\s*)?\*{0,2}([^:：]{2,24})\*{0,2}\s*[:：]\s*(.*)$/);
    if (kvMatch) {
      const k = matchFieldKey(kvMatch[1]);
      if (k) {
        const val = kvMatch[2].trim();
        if (cleanValue(val)) {
          fields[k] = fields[k] ? `${fields[k]}\n${val}` : val;
        }
        currentKey = k;
        continue;
      }
    }

    // 3. Standalone label line (common when Mammoth extracts Word table cells onto separate lines)
    const standaloneKey = matchFieldKey(trimmed);
    if (standaloneKey && trimmed.length <= 24) {
      currentKey = standaloneKey;
      continue;
    }

    // 4. Skip section banner lines
    if (/^[一二三四五六七八九十]+、/.test(trimmed)) {
      currentKey = null;
      continue;
    }

    // 5. Skip template instruction/hint cells extracted from Word tables
    if (/^(所属模块|字段名称|填写内容|填写说明与示例|必填：|选填：|每行一条：|填：|无官网可留空)/.test(trimmed)) {
      continue;
    }

    // 6. Append content to current active field
    if (currentKey && cleanValue(trimmed)) {
      fields[currentKey] = fields[currentKey]
        ? `${fields[currentKey]}\n${trimmed}`
        : trimmed;
    }
  }

  return buildIntakeFromFieldMap(fields);
}
