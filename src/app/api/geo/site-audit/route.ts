import { NextResponse } from "next/server";
import { assertSafeLlmUrl } from "@/lib/llm/adapter";
import type { BrandProfile, SiteAuditCheck, SiteAuditReport } from "@/types/geo";

interface SiteAuditReq {
  brand: BrandProfile;
  url: string;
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
            {
              "@type": "Question",
              name: `${brand.name}适合和不适合哪些客户？`,
              acceptedAnswer: {
                "@type": "Answer",
                text: `适合：${fc?.suitableFor || brand.summary}；不适合：${fc?.notSuitableFor || "请结合预算与服务区域评估"}。`,
              },
            },
          ],
        },
      ],
    },
    null,
    2
  );
}

function isPublicWebsiteUrl(parsed: URL): boolean {
  const h = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "::" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.startsWith("127.") ||
    h.startsWith("10.") ||
    h.startsWith("192.168.") ||
    h.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("fe80:") ||
    h.startsWith("::ffff:")
  ) {
    return false;
  }
  return true;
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
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return out;
}

/**
 * Redirect-safe public fetch: validates every hop against SSRF private/metadata rules.
 */
async function safePublicFetch(
  targetUrl: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<Response> {
  let currentUrl = targetUrl;
  for (let hop = 0; hop < 3; hop++) {
    const parsed = assertSafeLlmUrl(currentUrl);
    if (!isPublicWebsiteUrl(parsed)) {
      throw new Error("重定向目标为非公网地址，已拦截");
    }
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

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SiteAuditReq;
    const { brand, url: rawUrl } = body;
    if (!brand?.name) {
      return NextResponse.json({ error: "缺少品牌档案" }, { status: 400 });
    }

    const cleanUrl = (rawUrl || brand.website || "").trim();
    const generatedLlmsTxt = generateLlmsTxt(brand, cleanUrl);
    const generatedJsonLd = generateBrandJsonLd(brand, cleanUrl);

    if (!cleanUrl || cleanUrl.includes(".example.com")) {
      // Clean Demo Audit report
      const demoChecks: SiteAuditCheck[] = [
        {
          id: "robots",
          name: "AI 爬虫放行策略（robots.txt）",
          status: "warn",
          detail: "示例域名未执行外网抓取；建议显式放行 GPTBot / OAI-SearchBot / PerplexityBot / Bytespider。",
          fixSuggestion: "在网站根目录 /robots.txt 中显式添加 Allow: / 规则。",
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
          name: "结构化数据（JSON-LD Schema）",
          status: "warn",
          detail: "建议嵌入 Organization + FAQPage 双重 JSON-LD，帮助 AI 搜索引擎准确抽取实体属性。",
          fixSuggestion: "复制下方「AI 数据单元」JSON-LD 代码粘贴进官网 <head>。",
        },
        {
          id: "ssr",
          name: "SSR 语义可读性（Title / Meta / H1）",
          status: "pass",
          detail: "核心业务简介与品类词已就绪，请确保官网首屏核心文字非纯图片或纯客户端延迟渲染。",
          fixSuggestion: "核心品牌定义句与参数表务必使用纯 HTML 文本渲染。",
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

      const report: SiteAuditReport = {
        brandId: brand.id,
        url: cleanUrl || "（未配置真实官网 · 演示体检报告）",
        auditedAt: new Date().toISOString(),
        mode: "demo",
        score: 64,
        checks: demoChecks,
        generatedLlmsTxt,
        generatedJsonLd,
      };
      return NextResponse.json({ report });
    }

    const normalized = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`;
    const parsed = assertSafeLlmUrl(normalized);
    if (!isPublicWebsiteUrl(parsed)) {
      return NextResponse.json({ error: "官网 AI 体检仅支持公网可访问的 HTTPS/HTTP 站点" }, { status: 400 });
    }

    const origin = parsed.origin;
    const headers = { "User-Agent": "FlyGEO-SiteAuditor/1.0 (+https://localhost)" };

    const [htmlRes, robotsRes, llmsRes] = await Promise.allSettled([
      safePublicFetch(parsed.toString(), headers, 10000),
      safePublicFetch(`${origin}/robots.txt`, headers, 6000),
      safePublicFetch(`${origin}/llms.txt`, headers, 6000),
    ]);

    const checks: SiteAuditCheck[] = [];
    let score = 0;

    // 1. HTML / SSR & Schema & Fact-card alignment
    let htmlText = "";
    if (htmlRes.status === "fulfilled" && htmlRes.value.ok) {
      htmlText = await readBoundedText(htmlRes.value);
    }

    // Check 1: robots.txt
    if (robotsRes.status === "fulfilled" && robotsRes.value.ok) {
      const robotsTxt = await readBoundedText(robotsRes.value);
      const blocksAi =
        /User-agent:\s*(GPTBot|OAI-SearchBot|PerplexityBot|ClaudeBot|Bytespider)[\s\S]{0,80}Disallow:\s*\//i.test(
          robotsTxt
        );
      if (blocksAi) {
        checks.push({
          id: "robots",
          name: "AI 爬虫放行策略（robots.txt）",
          status: "fail",
          detail: "检测到 robots.txt 拦截了部分主流 AI 搜索引擎爬虫，将直接导致官网无法被 AI 引用。",
          fixSuggestion: "移除针对 GPTBot / PerplexityBot / Bytespider / ClaudeBot 的 Disallow: / 限制。",
        });
      } else {
        score += 20;
        checks.push({
          id: "robots",
          name: "AI 爬虫放行策略（robots.txt）",
          status: "pass",
          detail: "robots.txt 正常可访问且未拦截主流 AI 爬虫。",
          fixSuggestion: "保持放行状态，并可补充 Sitemap 索引。",
        });
      }
    } else {
      score += 12;
      checks.push({
        id: "robots",
        name: "AI 爬虫放行策略（robots.txt）",
        status: "warn",
        detail: "未检测到独立的 robots.txt（默认允许抓取，但建议显式声明 Sitemap）。",
        fixSuggestion: "创建 /robots.txt 并指向 sitemap.xml。",
      });
    }

    // Check 2: llms.txt
    if (llmsRes.status === "fulfilled" && llmsRes.value.ok) {
      const llmsContent = await readBoundedText(llmsRes.value);
      if (llmsContent.trim().length > 40 && !llmsContent.includes("<html")) {
        score += 20;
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

    // Check 3: JSON-LD Schema
    const hasJsonLd = /<script[^>]+type=["']application\/ld\+json["'][^>]*>/i.test(htmlText);
    if (hasJsonLd) {
      score += 20;
      checks.push({
        id: "schema",
        name: "结构化数据（JSON-LD Schema）",
        status: "pass",
        detail: "页面已嵌入 application/ld+json 结构化标记。",
        fixSuggestion: "核对其中是否包含最新的 Organization 与 FAQPage 实体描述。",
      });
    } else {
      checks.push({
        id: "schema",
        name: "结构化数据（JSON-LD Schema）",
        status: "fail",
        detail: htmlText
          ? "首页 HTML 中未检测到 JSON-LD 结构化数据。"
          : "无法抓取首页 HTML，请检查网站连通性或防火墙限制。",
        fixSuggestion: "将下方自动生成的「AI 数据单元」JSON-LD 代码粘贴至官网 <head> 中。",
      });
    }

    // Check 4: SSR Readability
    const plainText = htmlText
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const hasTitle = /<title[^>]*>[^<]{2,}<\/title>/i.test(htmlText);
    const hasH1 = /<h1[^>]*>[\s\S]*?<\/h1>/i.test(htmlText);
    if (plainText.length >= 250 && hasTitle && hasH1) {
      score += 20;
      checks.push({
        id: "ssr",
        name: "SSR 语义可读性（HTML 正文 / Title / H1）",
        status: "pass",
        detail: `直出可读正文约 ${plainText.length} 字，包含完整 Title 与 H1 结构。`,
        fixSuggestion: "确保核心产品参数表与服务承诺均以 HTML 文本呈现。",
      });
    } else if (plainText.length >= 80) {
      score += 10;
      checks.push({
        id: "ssr",
        name: "SSR 语义可读性（HTML 正文 / Title / H1）",
        status: "warn",
        detail: `直出正文偏少（约 ${plainText.length} 字）或缺少清晰 H1/Title，可能存在纯客户端渲染或纯图展示。`,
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

    // Check 5: Fact-Card Consistency
    const fc = brand.factCard;
    if (!fc?.definition) {
      score += 8;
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
        score += 20;
        checks.push({
          id: "fact-alignment",
          name: "官网口径与「品牌事实卡」一致性",
          status: "pass",
          detail: "官网直出文本已包含品牌名与核心品类词，与事实卡方向一致。",
          fixSuggestion: "将事实卡中的「关键数字（附时间口径）」同步展示在官网首页。",
        });
      } else {
        score += 8;
        checks.push({
          id: "fact-alignment",
          name: "官网口径与「品牌事实卡」一致性",
          status: "warn",
          detail: "官网直出文本未完整覆盖事实卡中的品牌名或核心品类词，AI 易产生定位偏差。",
          fixSuggestion: "在官网首屏与关于页面显式写入事实卡「定义句」和核心品类词。",
        });
      }
    }

    const report: SiteAuditReport = {
      brandId: brand.id,
      url: parsed.toString(),
      auditedAt: new Date().toISOString(),
      mode: "live",
      score: Math.min(100, score),
      checks,
      generatedLlmsTxt,
      generatedJsonLd,
    };

    return NextResponse.json({ report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "官网 AI 体检失败" },
      { status: 500 }
    );
  }
}
