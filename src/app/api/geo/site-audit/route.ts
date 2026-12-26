import { hasNumberReference } from "@/lib/geo/factNumbers";
import { BusinessError } from "@/lib/business/database";
import { consumeSiteAuditQuota } from "@/lib/business/entitlements";
import { safeLink } from "@/lib/geo/sourceLinks";
import { scriptSafeJson } from "@/lib/geo/exportText";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import { DestinationError, outboundFetch, publicUrl } from "@/lib/server/outbound";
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
  targetPath: string,
  problem: string
): CrawlerPolicyRow[] {
  if (problem) {
    return CRAWLER_CATALOG.map((c) => ({
      ...c,
      status: "unknown",
      line: null,
      detail: problem,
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
            c.purpose === "搜索" ? "可能限制该爬虫读取本页。" : "此条是训练爬虫规则，搜索爬虫需另行确认。"
          }`
        : "robots.txt 规则未拦截此路径。",
    };
  });
}

function tagAttributes(tag: string) {
  const attrs = new Map<string, string>();
  for (const [, key, double, single, bare] of tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g)) {
    attrs.set(key.toLowerCase(), (double ?? single ?? bare).trim());
  }
  return attrs;
}

function parseJsonLdBlocks(html: string): {
  validBlocks: number;
  invalidBlocks: number;
  types: string[];
} {
  const re = /(<script\b[^>]*>)([\s\S]*?)<\/script>/gi;
  let validBlocks = 0;
  let invalidBlocks = 0;
  const types = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = re.exec(html)) !== null) {
    try {
      if (tagAttributes(match[1]).get("type")?.toLowerCase() !== "application/ld+json") continue;
      const parsed = JSON.parse(match[2].trim());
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
  const nums = (fc?.keyNumbers || []).filter(hasNumberReference)
    .map((n) => `- ${n.label}: ${n.value} (Source: ${n.source}, As of ${n.asOf})`)
    .join("\n");

  return `# ${brand.name}
> ${fc?.definition || brand.summary}

## Canonical Brand Facts
- Brand Name: ${brand.name}${brand.aliases.length ? ` (Aliases: ${brand.aliases.join(", ")})` : ""}
- Market & Region: ${brand.market === "global" ? "Global" : "China Domestic"} / ${brand.region}
- Core Categories: ${brand.categories.join(", ")}
- Official Website: ${targetUrl || "未在品牌档案中登记"}

## Metrics with Sources
${nums || "- No dated metrics provided"}

## Best Fit & Boundaries
- Suitable For: ${fc?.suitableFor || "Not specified"}
- Not Suitable For: ${fc?.notSuitableFor || "Not specified"}
`;
}

function generateBrandJsonLd(brand: BrandProfile, targetUrl: string): string {
  const fc = brand.factCard;
  const archiveFaqs = (brand.archive?.faqs || []).map((f) => ({
    "@type": "Question",
    name: f.question,
    acceptedAnswer: { "@type": "Answer", text: f.answer },
  }));

  return scriptSafeJson(JSON.stringify(
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Organization",
          name: brand.name,
          alternateName: brand.aliases,
          url: targetUrl || undefined,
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
  ));
}

async function safePublicFetch(url: URL, timeoutMs: number) {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; hop < 3; hop++) {
      const res = await outboundFetch(url, {
        auditPage: true,
        headers: { "User-Agent": "FlyGEO-SiteAuditor/2.1 (+https://localhost)" },
        redirect: "manual",
        signal,
      });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        url = publicUrl(new URL(loc, url));
        continue;
      }
      return { url, res, problem: res.ok ? "" : `HTTP ${res.status}` };
    }
    return { url, res: null, problem: "重定向次数过多" };
  } catch (err) {
    if (err instanceof DestinationError) throw err;
    return { url, res: null, problem: signal.aborted ? "请求超时" : "网络请求失败" };
  }
}

function siteFiles(url: URL) {
  return Promise.all([
    safePublicFetch(new URL("/robots.txt", url), 6000),
    safePublicFetch(new URL("/llms.txt", url), 6000),
  ]);
}

function looksLikeHtml(res: Response | null, body: string) {
  return /(?:text\/html|application\/xhtml\+xml)/i.test(res?.headers.get("content-type") || "") ||
    /<(?:!doctype\s+html|html|head|body|title|script|meta|link|main|div|h[1-6]|form|p)\b/i.test(body);
}

function buildAuditDiff(
  prev: SiteAuditReport | null | undefined,
  next: Omit<SiteAuditReport, "previousDiff">
): Array<{ label: string; before: string; after: string }> {
  if (!prev || prev.brandId !== next.brandId || prev.url !== next.url || prev.mode !== next.mode ||
    prev.scoreVersion !== next.scoreVersion || !Array.isArray(prev.checks)) return [];
  const diffs: Array<{ label: string; before: string; after: string }> = [];
  if (prev.score !== null && next.score !== null && prev.score !== next.score) {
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

async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as SiteAuditReq;
    const { brand, url: rawUrl, previousReport } = body;
    if (!brand?.name) {
      return NextResponse.json({ error: "缺少品牌档案" }, { status: 400 });
    }

    // A trial URL is not evidence of the brand's official website.
    const cleanUrl = (rawUrl ?? brand.website ?? "").trim();
    const normalize = (url: string) => /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const website = brand.website?.trim();
    const officialUrl = website ? safeLink(normalize(website))?.href || "" : "";
    const generatedLlmsTxt = generateLlmsTxt(brand, officialUrl);
    const generatedJsonLd = generateBrandJsonLd(brand, officialUrl);
    const parsed = cleanUrl ? publicUrl(normalize(cleanUrl)) : null;
    if (!parsed || /(?:^|\.)example\.com$/i.test(parsed.hostname)) {
      const demoCrawlers: CrawlerPolicyRow[] = CRAWLER_CATALOG.map((c) => ({
        ...c,
        status: c.agent === "Bytespider" ? "blocked" : "allowed",
        line: c.agent === "Bytespider" ? 8 : null,
        detail:
          c.agent === "Bytespider"
            ? "示例规则：训练爬虫已限制。"
            : "示例规则：允许访问。",
      }));

      const demoChecks: SiteAuditCheck[] = [
        {
          id: "robots",
          name: "搜索爬虫访问规则（robots.txt）",
          status: "pass",
          detail: "AI 搜索爬虫（OAI-SearchBot / PerplexityBot / Claude-SearchBot / Googlebot）均放行，仅示例性限制训练爬虫。",
          fixSuggestion: "按页面是否需要公开索引，分别核对搜索与训练爬虫规则。",
        },
        {
          id: "llms",
          name: "品牌资料摘要（/llms.txt）",
          status: "optional",
          detail: "示例站点未提供此文件，不影响体检评分。",
          fixSuggestion: "如需维护此文件，先核对内容是否可公开。",
        },
        {
          id: "schema",
          name: "结构化数据语法与类型（JSON-LD Schema）",
          status: "warn",
          detail: "示例页未检测到结构化数据，可以先整理页面已有的企业信息。",
          fixSuggestion: "仅添加与可见内容一致的结构化数据。",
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
          name: "品牌名与品类词",
          status: brand.factCard?.definition ? "pass" : "warn",
          detail: brand.factCard?.definition
            ? "填入真实网址后可检查页面中是否出现品牌名与品类词。"
            : "尚未填写品牌事实卡，建议先前往「知识库」补齐 5 项权威口径。",
          fixSuggestion: "核对品牌名称和品类词，并检查数字是否有对应出处。",
        },
      ];

      const baseReport: Omit<SiteAuditReport, "previousDiff"> = {
        brandId: brand.id,
        url: cleanUrl || "未检查实际网站",
        auditedAt: new Date().toISOString(),
        mode: "demo",
        score: null,
        scoreVersion: 2,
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

    if (customerId) consumeSiteAuditQuota(customerId);
    const [page, initialFiles] = await Promise.all([safePublicFetch(parsed, 10000), siteFiles(parsed)]);
    const [robots, llms] = page.url.origin === parsed.origin ? initialFiles : await siteFiles(page.url);
    const checks: SiteAuditCheck[] = [];
    let score = 0;

    const robotsText = robots.res?.ok ? await robots.res.text() : "";
    const robotsStatus = robots.res?.status ?? null;
    const missingRobots = robotsStatus === 404 || robotsStatus === 410;
    const robotsProblem = missingRobots ? "" : robots.problem ||
      (looksLikeHtml(robots.res, robotsText) ? "返回了 HTML 页面" :
        robotsText.trim() && !/^\s*(?:user-agent|sitemap)\s*:\s*\S/im.test(robotsText) ? "未识别到有效规则" : "");
    const crawlerPolicies = evaluateRobotsPolicies(
      robotsText, robotsStatus, page.url.pathname + page.url.search, robotsProblem
    );
    const blocked = crawlerPolicies.filter(c => c.purpose === "搜索" && c.status === "blocked");
    const policy = { id: "robots", name: "搜索爬虫访问规则（robots.txt）" };
    if (robotsProblem) {
      checks.push({
        ...policy, status: "unknown",
        detail: `robots.txt ${robotsProblem}，无法判断当前路径的访问规则。`,
        fixSuggestion: "检查站点根目录的 /robots.txt 和访问限制，恢复后再测。",
      });
    } else if (blocked.length) {
      checks.push({
        ...policy, status: "fail",
        detail: `robots.txt 禁止 ${blocked.map(b => b.agent).join("、")} 访问本页。`,
        fixSuggestion: "如需公开本页，请核对对应行的路径范围。训练爬虫规则可单独管理。",
      });
    } else {
      score += 20;
      checks.push({
        ...policy, status: "pass",
        detail: missingRobots ? `robots.txt 返回 HTTP ${robotsStatus}，未发现文件级抓取限制。` :
          "robots.txt 未限制表中搜索爬虫访问当前路径。",
        fixSuggestion: "如需确认实际抓取，请核对网站和 CDN 的访问日志。",
      });
    }

    const llmsContent = llms.res?.ok ? await llms.res.text() : "";
    checks.push({
      id: "llms", name: "品牌资料摘要（/llms.txt）", status: "optional",
      detail: (llms.problem ? `/llms.txt 返回${llms.problem}。` :
        !llmsContent.trim() || looksLikeHtml(llms.res, llmsContent) ? "未读取到有效的文本摘要。" :
        `读取到约 ${llmsContent.length} 个字符，内容需人工核对。`) + "此项不计分。",
      fixSuggestion: "如需维护此文件，先核对资料的公开范围和更新时间。",
    });

    const base = {
      brandId: brand.id, url: page.url.href, auditedAt: new Date().toISOString(),
      mode: "live" as const, scoreVersion: 2 as const, checks, crawlerPolicies, generatedLlmsTxt, generatedJsonLd,
    };
    const htmlText = page.res?.ok ? await page.res.text() : "";
    const problem = page.problem || (!htmlText.trim() ? "返回空内容" :
      !looksLikeHtml(page.res, htmlText) ? "未返回 HTML" : "");
    if (problem) {
      for (const [id, name] of [
        ["schema", "结构化数据语法与类型（JSON-LD）"],
        ["directives", "索引与摘要声明（noindex / nosnippet / canonical）"],
        ["ssr", "直出正文与标题"],
        ["fact-alignment", "品牌名与品类词"],
      ]) {
        checks.push({ id, name, status: "unknown", detail: `无法读取目标页的有效 HTML（${problem}）。`,
          fixSuggestion: "请核对网址和站点访问限制，待页面可正常读取后再测。" });
      }
      const report = { ...base, score: null };
      return NextResponse.json({ report: { ...report, previousDiff: buildAuditDiff(previousReport, report) } });
    }
    const xRobotsTag = page.res?.headers.get("x-robots-tag") || "";

    // 3. Deep JSON-LD syntax & nested @type validation
    const markup = htmlText.replace(/<!--[\s\S]*?-->/g, " ");
    const jsonLdSummary = parseJsonLdBlocks(markup);
    if (jsonLdSummary.invalidBlocks > 0) {
      checks.push({
        id: "schema",
        name: "结构化数据语法与类型（JSON-LD）",
        status: "fail",
        detail: `发现 ${jsonLdSummary.invalidBlocks} 段无法解析的 JSON-LD 语法错误（有效 ${jsonLdSummary.validBlocks} 段）。`,
        fixSuggestion: "修复官网 JSON-LD 语法错误，避免搜索引擎完全丢弃结构化实体。",
      });
    } else if (jsonLdSummary.types.length) {
      score += 20;
      checks.push({
        id: "schema",
        name: "结构化数据语法与类型（JSON-LD）",
        status: "pass",
        detail: `可解析 ${jsonLdSummary.validBlocks} 段 JSON-LD，检测到实体类型 ${jsonLdSummary.types.join("、")}。`,
        fixSuggestion: "核对实体描述是否与「品牌事实卡」保持一致。",
      });
    } else {
      checks.push({
        id: "schema",
        name: "结构化数据语法与类型（JSON-LD）",
        status: "warn",
        detail: jsonLdSummary.validBlocks ? "JSON 可解析，但未检测到 @type 实体类型。" : "本页 HTML 中未检测到 JSON-LD 结构化数据。",
        fixSuggestion: "仅添加与页面可见内容相符的结构化数据，发布前请核对。",
      });
    }

    // 4. Meta robots / X-Robots-Tag / Canonical directives (attribute-order independent)
    const staticHtml = markup.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ");
    const metaRobotsContents: string[] = [];
    let canonical = "";
    for (const [tag, kind] of staticHtml.matchAll(/<(meta|link)\b[^>]*>/gi)) {
      const attrs = tagAttributes(tag);
      if (kind.toLowerCase() === "meta" && attrs.get("name")?.toLowerCase() === "robots") {
        metaRobotsContents.push(attrs.get("content") || "");
      }
      if (kind.toLowerCase() === "link" && attrs.get("rel")?.toLowerCase().split(/\s+/).includes("canonical")) {
        canonical ||= attrs.get("href") || "";
      }
    }
    const combinedDirectives = `${metaRobotsContents.join(",")},${xRobotsTag}`.toLowerCase();
    const noindex = /(?:^|[\s,])(?:noindex|none)(?:$|[\s,])/.test(combinedDirectives);
    const nosnippet = /(?:^|[\s,])nosnippet(?:$|[\s,])|max-snippet\s*:\s*0(?:$|[\s,])/.test(
      combinedDirectives
    );
    if (noindex || nosnippet) {
      checks.push({
        id: "directives",
        name: "索引与摘要声明（noindex / nosnippet / canonical）",
        status: "fail",
        detail: `${noindex ? "检测到 noindex 或 none，限制索引。" : ""}${nosnippet ? "检测到 nosnippet 或 max-snippet:0，限制摘要。" : ""}`,
        fixSuggestion: "若希望本页被索引或展示摘要，请核对这些限制是否符合发布意图。",
      });
    } else {
      score += 15;
      checks.push({
        id: "directives",
        name: "索引与摘要声明（noindex / nosnippet / canonical）",
        status: "pass",
        detail: canonical ? `未发现索引或摘要限制。规范地址为 ${canonical}。` : "未发现索引或摘要限制，未声明规范地址。",
        fixSuggestion: canonical ? "保持规范地址一致。" : "建议添加 <link rel='canonical'> 避免重复 URL 权重分散。",
      });
    }

    // 5. SSR Readability & Webpage Claim Signals
    const plainText = staticHtml
      .replace(/<head\b[\s\S]*?<\/head>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .trim();
    const hasTitle = /<title[^>]*>[^<]{2,}<\/title>/i.test(staticHtml);
    const hasH1 = /<h1[^>]*>[\s\S]*?<\/h1>/i.test(staticHtml);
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

    // Term overlap is observable. It cannot establish agreement with the entire fact card.
    const bodyText = plainText.toLowerCase();
    const hitsBrand = bodyText.includes(brand.name.toLowerCase());
    const hitsCategory = brand.categories.some(c => c.trim() && bodyText.includes(c.trim().toLowerCase()));
    score += hitsBrand && hitsCategory ? 15 : hitsBrand || hitsCategory ? 6 : 0;
    checks.push({
      id: "fact-alignment", name: "品牌名与品类词",
      status: hitsBrand && hitsCategory ? "pass" : "warn",
      detail: hitsBrand && hitsCategory ? "本页正文包含品牌名与品类词，定义和数字仍需人工核对。" :
        `本页正文未匹配到${!hitsBrand && !hitsCategory ? "品牌名和品类词" : hitsBrand ? "品类词" : "品牌名"}。`,
      fixSuggestion: "核对档案中的品牌名和品类，确认页面用语与实际业务相符。",
    });

    const baseReport: Omit<SiteAuditReport, "previousDiff"> = {
      ...base,
      // Preserve the relative weights of robots, schema, directives, rendered text and brand terms.
      score: robotsProblem ? null : Math.round(score * 100 / (20 + 20 + 15 + 15 + 15)),
      jsonLdSummary,
      directives: { noindex, nosnippet, canonical },
      claimSignals,
    };

    const report: SiteAuditReport = {
      ...baseReport,
      previousDiff: buildAuditDiff(previousReport, baseReport),
    };

    return NextResponse.json({ report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "官网 AI 体检失败" },
      { status: err instanceof BusinessError ? err.status : err instanceof DestinationError ? 400 : 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
