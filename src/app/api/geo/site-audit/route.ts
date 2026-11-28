import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { assertSafeLlmUrl } from "@/lib/llm/adapter";
import { inspectClaimSignals } from "@/lib/geo/diagnostics";
import type {
  BrandProfile,
  CrawlerPolicyRow,
  SiteAuditCheck,
  SiteAuditReport,
} from "@/types/geo";

interface SiteAuditReq {
  brand: BrandProfile;
  url: string;
  previousReport?: SiteAuditReport | null;
}

const CRAWLER_CATALOG: Array<{ agent: string; purpose: "搜索" | "训练" }> = [
  { agent: "OAI-SearchBot", purpose: "搜索" },
  { agent: "PerplexityBot", purpose: "搜索" },
  { agent: "Claude-SearchBot", purpose: "搜索" },
  { agent: "Googlebot", purpose: "搜索" },
  { agent: "GPTBot", purpose: "训练" },
  { agent: "ClaudeBot", purpose: "训练" },
  { agent: "Bytespider", purpose: "训练" },
];

/**
 * Linear-time RFC 9309 robots.txt path matcher supporting '*' wildcards and '$' end anchors (ReDoS-safe).
 */
function matchRobotsPath(targetPath: string, rulePath: string): boolean {
  if (!rulePath) return false;
  const hasEndAnchor = rulePath.endsWith("$");
  const pattern = hasEndAnchor ? rulePath.slice(0, -1) : rulePath;
  if (!pattern.includes("*")) {
    return hasEndAnchor ? targetPath === pattern : targetPath.startsWith(pattern);
  }
  const parts = pattern.split("*").filter((p, idx, arr) => p.length > 0 || idx === 0 || idx === arr.length - 1);
  let cursor = 0;
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;
    if (i === 0 && !pattern.startsWith("*")) {
      if (!targetPath.startsWith(seg)) return false;
      cursor = seg.length;
    } else if (i === parts.length - 1 && hasEndAnchor && !pattern.endsWith("*")) {
      return targetPath.endsWith(seg) && targetPath.length - seg.length >= cursor;
    } else {
      const idx = targetPath.indexOf(seg, cursor);
      if (idx === -1) return false;
      cursor = idx + seg.length;
    }
  }
  return true;
}

/**
 * Pure robots.txt per-agent evaluator distinguishing AI Search vs AI Training bots.
 */
function evaluateRobotsPolicies(
  robotsText: string,
  robotsStatus: number | null,
  targetPath: string
): CrawlerPolicyRow[] {
  const known =
    robotsStatus !== null && ((robotsStatus >= 200 && robotsStatus < 300) || robotsStatus === 404 || robotsStatus === 410);

  if (!known) {
    return CRAWLER_CATALOG.map((c) => ({
      ...c,
      status: "unknown",
      line: null,
      detail: "未能获取有效的 robots.txt，无法判定允许或禁止。",
    }));
  }

  if (robotsStatus === 404 || robotsStatus === 410) {
    return CRAWLER_CATALOG.map((c) => ({
      ...c,
      status: "allowed",
      line: null,
      detail: "站点未配置 robots.txt（默认允许抓取，仍需检查 WAF/CDN 放行）。",
    }));
  }

  // Parse user-agent groups line by line
  const lines = robotsText.split(/\r?\n/);
  interface Rule {
    agents: string[];
    rules: Array<{ type: "allow" | "disallow"; path: string; line: number }>;
  }
  const groups: Rule[] = [];
  let current: Rule | null = null;

  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/#.*$/, "").trim();
    if (!clean) continue;
    const colon = clean.indexOf(":");
    if (colon === -1) continue;
    const field = clean.slice(0, colon).trim().toLowerCase();
    const val = clean.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [val.toLowerCase()], rules: [] };
        groups.push(current);
      } else {
        current.agents.push(val.toLowerCase());
      }
    } else if (current && (field === "disallow" || field === "allow")) {
      current.rules.push({ type: field, path: val, line: i + 1 });
    }
  }

  return CRAWLER_CATALOG.map((c) => {
    const agentLower = c.agent.toLowerCase();
    const specificGroups = groups.filter((g) => g.agents.includes(agentLower));
    const wildcardGroups = groups.filter((g) => g.agents.includes("*"));
    const applicable = specificGroups.length > 0 ? specificGroups : wildcardGroups;

    let bestMatch: { type: "allow" | "disallow"; len: number; line: number } | null = null;
    for (const g of applicable) {
      for (const r of g.rules) {
        if (!r.path) continue;
        if (matchRobotsPath(targetPath, r.path)) {
          if (
            !bestMatch ||
            r.path.length > bestMatch.len ||
            (r.path.length === bestMatch.len && r.type === "allow")
          ) {
            bestMatch = { type: r.type, len: r.path.length, line: r.line };
          }
        }
      }
    }

    const blocked = bestMatch?.type === "disallow";
    return {
      ...c,
      status: blocked ? "blocked" : "allowed",
      line: bestMatch?.line || null,
      detail: blocked
        ? `robots.txt 第 ${bestMatch?.line} 行禁止访问此路径。${
            c.purpose === "搜索" ? "将直接影响该引擎的实时检索引用。" : "属于训练爬虫限制（不影响搜索引用）。"
          }`
        : "robots.txt 规则未拦截此路径。",
    };
  });
}

function parseJsonLdBlocks(html: string): {
  validBlocks: number;
  invalidBlocks: number;
  types: string[];
} {
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let validBlocks = 0;
  let invalidBlocks = 0;
  const types = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (!parsed || typeof parsed !== "object") throw new Error("not object");
      validBlocks += 1;
      const stack: unknown[] = [parsed];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur || typeof cur !== "object") continue;
        if (Array.isArray(cur)) {
          for (const item of cur) stack.push(item);
          continue;
        }
        const rec = cur as Record<string, unknown>;
        const rawTypes = Array.isArray(rec["@type"]) ? rec["@type"] : [rec["@type"]];
        for (const t of rawTypes) {
          if (typeof t === "string" && t.trim()) {
            types.add(t.split(/[/#]/).pop()!.slice(0, 60));
          }
        }
        for (const v of Object.values(rec)) {
          if (v && typeof v === "object") stack.push(v);
        }
      }
    } catch {
      invalidBlocks += 1;
    }
  }

  return { validBlocks, invalidBlocks, types: [...types].slice(0, 20) };
}

function generateLlmsTxt(brand: BrandProfile, targetUrl: string): string {
  const fc = brand.factCard;
  const nums = (fc?.keyNumbers || [])
    .map((n) => `- ${n.label}: ${n.value} (Source: ${n.source}, As of ${n.asOf})`)
    .join("\n");

  return `# ${brand.name}
> ${fc?.definition || brand.summary}

## Canonical Brand Facts
- Brand Name: ${brand.name}${brand.aliases.length ? ` (Aliases: ${brand.aliases.join(", ")})` : ""}
- Market & Region: ${brand.market === "global" ? "Global" : "China Domestic"} / ${brand.region}
- Core Categories: ${brand.categories.join(", ")}
- Official Website: ${targetUrl || brand.website || "N/A"}

## Key Verified Metrics
${nums || "- Add 3 verifiable brand numbers with source & date in FlyGEO Fact Card"}

## Best Fit & Boundaries
- Suitable For: ${fc?.suitableFor || "Target customers matching core category needs"}
- Not Suitable For: ${fc?.notSuitableFor || "Specify honest boundaries to increase AI citation trust"}
`;
}

function generateBrandJsonLd(brand: BrandProfile, targetUrl: string): string {
  const fc = brand.factCard;
  const archiveFaqs = (brand.archive?.faqs || []).map((f) => ({
    "@type": "Question",
    name: f.question,
    acceptedAnswer: { "@type": "Answer", text: f.answer },
  }));

  return JSON.stringify(
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Organization",
          name: brand.name,
          alternateName: brand.aliases,
          url: targetUrl || brand.website || undefined,
          description: fc?.definition || brand.summary,
          areaServed: brand.region,
          knowsAbout: brand.categories,
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: `${brand.name}是什么品牌？主打什么产品或服务？`,
              acceptedAnswer: {
                "@type": "Answer",
                text: fc?.definition || brand.summary,
              },
            },
            ...archiveFaqs,
          ],
        },
      ],
    },
    null,
    2
  );
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mappedV4 = clean.startsWith("::ffff:") ? clean.slice(7) : null;
  const v4 = mappedV4 && isIP(mappedV4) === 4 ? mappedV4 : isIP(clean) === 4 ? clean : null;

  if (v4) {
    const parts = v4.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Alibaba metadata
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  // IPv6 private / loopback / link-local / ULA (fc00::/7)
  if (clean === "::1" || clean === "::") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(clean)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(clean)) return true;
  if (clean.startsWith("ff")) return true; // multicast
  return false;
}

async function assertPublicWebsiteUrl(parsed: URL): Promise<void> {
  const h = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    throw new Error("官网 AI 体检仅支持公网可访问的 HTTPS/HTTP 站点");
  }

  if (isIP(h) !== 0) {
    if (isPrivateOrReservedIp(h)) {
      throw new Error("禁止访问内网或保留 IP 地址");
    }
    return;
  }

  let records: Array<{ address: string }>;
  try {
    records = await lookup(h, { all: true, verbatim: true });
  } catch {
    throw new Error(`无法解析目标域名: ${h}`);
  }
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error("目标域名解析至非公网地址，已拦截");
  }
}

const MAX_AUDIT_BYTES = 512 * 1024;

async function readBoundedText(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  try {
    while (total < MAX_AUDIT_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      const remaining = MAX_AUDIT_BYTES - total;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      total += chunk.byteLength;
      out += decoder.decode(chunk, { stream: true });
    }
    out += decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return out;
}

async function safePublicFetch(
  targetUrl: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<Response> {
  let currentUrl = targetUrl;
  for (let hop = 0; hop < 3; hop++) {
    const parsed = assertSafeLlmUrl(currentUrl);
    await assertPublicWebsiteUrl(parsed);
    const res = await fetch(parsed.toString(), {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      currentUrl = new URL(loc, parsed).toString();
      continue;
    }
    return res;
  }
  throw new Error("重定向次数过多");
}

function buildAuditDiff(
  prev: SiteAuditReport | null | undefined,
  next: Omit<SiteAuditReport, "previousDiff">
): Array<{ label: string; before: string; after: string }> {
  if (!prev || prev.url !== next.url) return [];
  const diffs: Array<{ label: string; before: string; after: string }> = [];
  if (prev.score !== next.score) {
    diffs.push({ label: "AI 可读性评分", before: `${prev.score} 分`, after: `${next.score} 分` });
  }
  const prevChecks = new Map(prev.checks.map((c) => [c.id, c]));
  for (const c of next.checks) {
    const old = prevChecks.get(c.id);
    if (old && old.status !== c.status) {
      diffs.push({ label: c.name, before: old.status, after: c.status });
    }
  }
  const prevBots = new Map((prev.crawlerPolicies || []).map((b) => [b.agent, b.status]));
  for (const b of next.crawlerPolicies || []) {
    const oldStatus = prevBots.get(b.agent);
    if (oldStatus && oldStatus !== b.status) {
      diffs.push({ label: `爬虫 ${b.agent}（${b.purpose}）`, before: oldStatus, after: b.status });
    }
  }
  return diffs;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SiteAuditReq;
    const { brand, url: rawUrl, previousReport } = body;
    if (!brand?.name) {
      return NextResponse.json({ error: "缺少品牌档案" }, { status: 400 });
    }

    const cleanUrl = (rawUrl || brand.website || "").trim();
    const generatedLlmsTxt = generateLlmsTxt(brand, cleanUrl);
    const generatedJsonLd = generateBrandJsonLd(brand, cleanUrl);

    if (!cleanUrl || cleanUrl.includes(".example.com")) {
      const demoCrawlers: CrawlerPolicyRow[] = CRAWLER_CATALOG.map((c) => ({
        ...c,
        status: c.agent === "Bytespider" ? "blocked" : "allowed",
        line: c.agent === "Bytespider" ? 8 : null,
        detail:
          c.agent === "Bytespider"
            ? "示例规则：训练爬虫已限制（不影响 AI 搜索引用）。"
            : "示例规则：允许访问。",
      }));

      const demoChecks: SiteAuditCheck[] = [
        {
          id: "robots",
          name: "AI 搜索 vs 训练爬虫分离策略（robots.txt）",
          status: "pass",
          detail: "AI 搜索爬虫（OAI-SearchBot / PerplexityBot / Claude-SearchBot / Googlebot）均放行，仅示例性限制训练爬虫。",
          fixSuggestion: "建议仅按需限制训练爬虫，务必放行搜索类 AI 爬虫。",
        },
        {
          id: "llms",
          name: "AI 事实清单文件（/llms.txt）",
          status: "fail",
          detail: "未检测到 /llms.txt，大模型抓取官网时缺乏精炼的权威品牌口径摘要。",
          fixSuggestion: "直接复制下方自动生成的 llms.txt 上传至官网根目录。",
        },
        {
          id: "schema",
          name: "结构化数据语法与类型（JSON-LD Schema）",
          status: "warn",
          detail: "建议嵌入合法的 Organization + FAQPage 双重 JSON-LD，帮助 AI 搜索引擎准确抽取实体属性。",
          fixSuggestion: "复制下方「AI 数据单元」JSON-LD 代码粘贴进官网 <head>。",
        },
        {
          id: "directives",
          name: "索引与摘要声明（noindex / nosnippet / canonical）",
          status: "pass",
          detail: "未发现通用 noindex 或 nosnippet 限制声明。",
          fixSuggestion: "保持公开落地页可索引且不设置 max-snippet:0。",
        },
        {
          id: "fact-alignment",
          name: "官网口径与「品牌事实卡」一致性",
          status: brand.factCard?.definition ? "pass" : "warn",
          detail: brand.factCard?.definition
            ? "已配置品牌事实卡，填入真实官网 URL 后将自动核对官网是否一致呈现关键数字。"
            : "尚未填写品牌事实卡，建议先前往「知识库」补齐 5 项权威口径。",
          fixSuggestion: "保持官网首页、关于我们页与品牌事实卡定义句和关键数字完全一致。",
        },
      ];

      const baseReport: Omit<SiteAuditReport, "previousDiff"> = {
        brandId: brand.id,
        url: cleanUrl || "（未配置真实官网 · 演示体检报告）",
        auditedAt: new Date().toISOString(),
        mode: "demo",
        score: 72,
        checks: demoChecks,
        crawlerPolicies: demoCrawlers,
        jsonLdSummary: { validBlocks: 0, invalidBlocks: 0, types: [] },
        directives: { noindex: false, nosnippet: false, canonical: cleanUrl || "" },
        claimSignals: [],
        generatedLlmsTxt,
        generatedJsonLd,
      };
      const report: SiteAuditReport = {
        ...baseReport,
        previousDiff: buildAuditDiff(previousReport, baseReport),
      };
      return NextResponse.json({ report });
    }

    const normalized = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`;
    const parsed = assertSafeLlmUrl(normalized);
    try {
      await assertPublicWebsiteUrl(parsed);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "官网 AI 体检仅支持公网可访问的 HTTPS/HTTP 站点" },
        { status: 400 }
      );
    }

    const origin = parsed.origin;
    const headers = { "User-Agent": "FlyGEO-SiteAuditor/2.1 (+https://localhost)" };

    const [htmlRes, robotsRes, llmsRes] = await Promise.allSettled([
      safePublicFetch(parsed.toString(), headers, 10000),
      safePublicFetch(`${origin}/robots.txt`, headers, 6000),
      safePublicFetch(`${origin}/llms.txt`, headers, 6000),
    ]);

    const checks: SiteAuditCheck[] = [];
    let score = 0;

    let htmlText = "";
    let xRobotsTag = "";
    if (htmlRes.status === "fulfilled" && htmlRes.value.ok) {
      xRobotsTag = htmlRes.value.headers.get("x-robots-tag") || "";
      htmlText = await readBoundedText(htmlRes.value);
    }

    // 1. robots.txt Search vs Training Crawler separation
    let robotsText = "";
    let robotsStatus: number | null = null;
    if (robotsRes.status === "fulfilled") {
      robotsStatus = robotsRes.value.status;
      if (robotsRes.value.ok) {
        robotsText = await readBoundedText(robotsRes.value);
      }
    }
    const crawlerPolicies = evaluateRobotsPolicies(robotsText, robotsStatus, parsed.pathname || "/");
    const blockedSearchBots = crawlerPolicies.filter(
      (c) => c.purpose === "搜索" && c.status === "blocked"
    );

    if (blockedSearchBots.length > 0) {
      checks.push({
        id: "robots",
        name: "AI 搜索爬虫放行策略（robots.txt）",
        status: "fail",
        detail: `检测到 robots.txt 拦截了搜索类爬虫：${blockedSearchBots.map((b) => b.agent).join("、")}，将直接影响 AI 搜索实时引用。`,
        fixSuggestion: "建议放行 OAI-SearchBot / PerplexityBot / Claude-SearchBot / Googlebot（如需防训练，可仅单独限制 GPTBot / ClaudeBot）。",
      });
    } else if (robotsStatus !== null && robotsStatus >= 200 && robotsStatus < 300) {
      score += 20;
      checks.push({
        id: "robots",
        name: "AI 搜索爬虫放行策略（robots.txt）",
        status: "pass",
        detail: "robots.txt 正常可访问，所有主流 AI 搜索类爬虫均未受阻。",
        fixSuggestion: "保持搜索爬虫放行，并可按需单独管理训练爬虫策略。",
      });
    } else {
      score += 12;
      checks.push({
        id: "robots",
        name: "AI 搜索爬虫放行策略（robots.txt）",
        status: "warn",
        detail: "未检测到独立的 robots.txt（默认允许抓取，建议显式声明 Sitemap）。",
        fixSuggestion: "创建 /robots.txt 并指向 sitemap.xml。",
      });
    }

    // 2. llms.txt
    if (llmsRes.status === "fulfilled" && llmsRes.value.ok) {
      const llmsContent = await readBoundedText(llmsRes.value);
      if (llmsContent.trim().length > 40 && !llmsContent.includes("<html")) {
        score += 15;
        checks.push({
          id: "llms",
          name: "AI 事实清单文件（/llms.txt）",
          status: "pass",
          detail: `已部署 /llms.txt（约 ${llmsContent.length} 字符），AI 引擎可直接读取标准品牌摘要。`,
          fixSuggestion: "随事实卡关键数字更新同步维护 /llms.txt。",
        });
      } else {
        checks.push({
          id: "llms",
          name: "AI 事实清单文件（/llms.txt）",
          status: "fail",
          detail: "/llms.txt 返回非纯文本或内容过短。",
          fixSuggestion: "复制下方生成的标准 llms.txt 部署至站点根目录。",
        });
      }
    } else {
      checks.push({
        id: "llms",
        name: "AI 事实清单文件（/llms.txt）",
        status: "fail",
        detail: "站点尚未部署 /llms.txt。",
        fixSuggestion: "直接复制下方基于「品牌事实卡」生成的 llms.txt 部署至根目录。",
      });
    }

    // 3. Deep JSON-LD syntax & nested @type validation
    const jsonLdSummary = parseJsonLdBlocks(htmlText);
    if (jsonLdSummary.invalidBlocks > 0) {
      checks.push({
        id: "schema",
        name: "结构化数据语法与类型（JSON-LD）",
        status: "fail",
        detail: `发现 ${jsonLdSummary.invalidBlocks} 段无法解析的 JSON-LD 语法错误（有效 ${jsonLdSummary.validBlocks} 段）。`,
        fixSuggestion: "修复官网 JSON-LD 语法错误，避免搜索引擎完全丢弃结构化实体。",
      });
    } else if (jsonLdSummary.validBlocks > 0) {
      score += 20;
      checks.push({
        id: "schema",
        name: "结构化数据语法与类型（JSON-LD）",
        status: "pass",
        detail: `检测到 ${jsonLdSummary.validBlocks} 段合法 JSON-LD，实体类型：${jsonLdSummary.types.join("、") || "已声明"}。`,
        fixSuggestion: "核对实体描述是否与「品牌事实卡」保持一致。",
      });
    } else {
      checks.push({
        id: "schema",
        name: "结构化数据语法与类型（JSON-LD）",
        status: "warn",
        detail: htmlText
          ? "首页 HTML 中未检测到 JSON-LD 结构化数据。"
          : "无法抓取首页 HTML，请检查网站连通性或 WAF 限制。",
        fixSuggestion: "将下方自动生成的「AI 数据单元」JSON-LD 代码粘贴至官网 <head>。",
      });
    }

    // 4. Meta robots / X-Robots-Tag / Canonical directives (attribute-order independent)
    const metaTags = htmlText.match(/<meta\b[^>]*>/gi) || [];
    const metaRobotsContents: string[] = [];
    for (const tag of metaTags) {
      if (/\bname=["']robots["']/i.test(tag)) {
        const cm = tag.match(/\bcontent=["']([^"']+)["']/i);
        if (cm?.[1]) metaRobotsContents.push(cm[1]);
      }
    }
    const combinedDirectives = `${metaRobotsContents.join(",")},${xRobotsTag}`.toLowerCase();
    const noindex = /(?:^|[\s,])(?:noindex|none)(?:$|[\s,])/.test(combinedDirectives);
    const nosnippet = /(?:^|[\s,])nosnippet(?:$|[\s,])|max-snippet\s*:\s*0(?:$|[\s,])/.test(
      combinedDirectives
    );
    const linkTags = htmlText.match(/<link\b[^>]*>/gi) || [];
    let canonical = "";
    for (const tag of linkTags) {
      if (/\brel=["'][^"']*\bcanonical\b[^"']*["']/i.test(tag)) {
        const hm = tag.match(/\bhref=["']([^"']+)["']/i);
        if (hm?.[1]) {
          canonical = hm[1];
          break;
        }
      }
    }

    if (noindex || nosnippet) {
      checks.push({
        id: "directives",
        name: "索引与摘要声明（noindex / nosnippet / canonical）",
        status: "fail",
        detail: `${noindex ? "检测到 noindex/none 禁止收录声明；" : ""}${nosnippet ? "检测到 nosnippet/max-snippet:0 禁止摘要声明。" : ""}`,
        fixSuggestion: "公开品牌页面请移除 noindex 与 nosnippet，否则 AI 搜索引擎无法摘录引用。",
      });
    } else {
      score += 15;
      checks.push({
        id: "directives",
        name: "索引与摘要声明（noindex / nosnippet / canonical）",
        status: "pass",
        detail: `未发现 noindex/nosnippet 限制；Canonical：${canonical || "未显式声明"}。`,
        fixSuggestion: canonical ? "保持规范地址一致。" : "建议添加 <link rel='canonical'> 避免重复 URL 权重分散。",
      });
    }

    // 5. SSR Readability & Webpage Claim Signals
    const plainText = htmlText
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .trim();
    const hasTitle = /<title[^>]*>[^<]{2,}<\/title>/i.test(htmlText);
    const hasH1 = /<h1[^>]*>[\s\S]*?<\/h1>/i.test(htmlText);
    const claimSignals = inspectClaimSignals(plainText);

    if (plainText.length >= 250 && hasTitle && hasH1) {
      score += 15;
      checks.push({
        id: "ssr",
        name: "SSR 语义可读性（HTML 正文 / Title / H1）",
        status: "pass",
        detail: `直出可读正文约 ${plainText.length} 字，包含完整 Title 与 H1 结构。`,
        fixSuggestion: "确保核心产品参数表与服务承诺均以纯 HTML 文本呈现。",
      });
    } else if (plainText.length >= 80) {
      score += 8;
      checks.push({
        id: "ssr",
        name: "SSR 语义可读性（HTML 正文 / Title / H1）",
        status: "warn",
        detail: `直出正文偏少（约 ${plainText.length} 字）或缺少清晰 H1/Title。`,
        fixSuggestion: "开启 SSR/静态预渲染，并在首屏用清晰 H1 写出品牌名与核心品类。",
      });
    } else {
      checks.push({
        id: "ssr",
        name: "SSR 语义可读性（HTML 正文 / Title / H1）",
        status: "fail",
        detail: "直出 HTML 几乎无可读文本（可能为纯 CSR 单页应用或被 WAF 拦截）。",
        fixSuggestion: "为核心落地页配置服务端渲染（SSR）并放行主流 AI 抓取 UA。",
      });
    }

    // 6. Fact-Card Consistency
    const fc = brand.factCard;
    if (!fc?.definition) {
      score += 6;
      checks.push({
        id: "fact-alignment",
        name: "官网口径与「品牌事实卡」一致性",
        status: "warn",
        detail: "尚未在知识库补齐「品牌事实卡」，暂无法执行口径一致性核验。",
        fixSuggestion: "前往「知识库 → 品牌事实卡」填写定义句与关键数字后重新体检。",
      });
    } else {
      const hitsBrand = plainText.toLowerCase().includes(brand.name.toLowerCase());
      const hitsCategory = brand.categories.some((c) =>
        plainText.toLowerCase().includes(c.toLowerCase())
      );
      if (hitsBrand && hitsCategory) {
        score += 15;
        checks.push({
          id: "fact-alignment",
          name: "官网口径与「品牌事实卡」一致性",
          status: "pass",
          detail: "官网直出文本已包含品牌名与核心品类词，与事实卡方向一致。",
          fixSuggestion: "将事实卡中的「关键数字（附时间口径）」同步展示在官网首页。",
        });
      } else {
        score += 6;
        checks.push({
          id: "fact-alignment",
          name: "官网口径与「品牌事实卡」一致性",
          status: "warn",
          detail: "官网直出文本未完整覆盖事实卡中的品牌名或核心品类词，AI 易产生定位偏差。",
          fixSuggestion: "在官网首屏与关于页面显式写入事实卡「定义句」和核心品类词。",
        });
      }
    }

    const baseReport: Omit<SiteAuditReport, "previousDiff"> = {
      brandId: brand.id,
      url: parsed.toString(),
      auditedAt: new Date().toISOString(),
      mode: "live",
      score: Math.min(100, score),
      checks,
      crawlerPolicies,
      jsonLdSummary,
      directives: { noindex, nosnippet, canonical },
      claimSignals,
      generatedLlmsTxt,
      generatedJsonLd,
    };

    const report: SiteAuditReport = {
      ...baseReport,
      previousDiff: buildAuditDiff(previousReport, baseReport),
    };

    return NextResponse.json({ report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "官网 AI 体检失败" },
      { status: 500 }
    );
  }
}
