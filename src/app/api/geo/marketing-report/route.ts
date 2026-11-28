import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import type { BrandProfile, TextEngineConfig } from "@/types/geo";

interface MarketingReportRequest {
  brand: BrandProfile;
  reportType: "instant" | "monthly";
  periodLabel: string;
  totalProbes: number;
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
    items: Array<{ title: string; platform: string; status: string; publishedUrl?: string }>;
  };
  referralSummary: {
    totalVisits: number;
    topEngine: string;
    topLandingPath: string;
  };
  negativeReputationCount: number;
  engine?: TextEngineConfig;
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
  const selfComp = competitorLeaderboard.find((c) => c.isSelf);

  const lines: string[] = [
    `# ${brand.name} · ${reportKindLabel}（${periodLabel}）`,
    "",
    `> 生成时间：${new Date().toLocaleString("zh-CN", { hour12: false })} ｜ 目标市场：${brand.market === "global" ? "海外市场" : "国内市场"} · ${brand.region} ｜ 监测品词：${brand.categories.join("、")}`,
    "",
    "## 一、管理层执行摘要",
    executiveSummary,
    "",
    "## 二、核心曝光与转化 KPI",
    `| 指标 | 本期数值 | 说明 |`,
    `| :--- | :--- | :--- |`,
    `| 累计多引擎实测次数 | ${totalProbes} 次 | 覆盖 ${engineRankings.length} 个主流 AI 引擎 |`,
    `| 品牌综合 AI 提及率 | ${mentionRate}% | 本品声量占比 ${selfComp?.sharePct ?? 0}% |`,
    `| 已生成 / 已发布 / 已引用稿件 | ${articleSummary.total} / ${articleSummary.published} / ${articleSummary.indexed} 篇 | 闭环验证收录情况 |`,
    `| AI 引流官网访客 | ${referralSummary.totalVisits} 次 | 主力来源：${referralSummary.topEngine || "待接入"}（Top 落地页：${referralSummary.topLandingPath || "/"}） |`,
    `| 高风险负面口碑 | ${negativeReputationCount} 条 | 需优先在口碑雷达与评论区拦截 |`,
    "",
    "## 三、各 AI 引擎完整排名表",
    `| AI 引擎 | 探测样本 | 品牌提及率 | 平均推荐位次 | 最高频引用信源域名 |`,
    `| :--- | ---: | ---: | ---: | :--- |`,
    ...(engineRankings.length > 0
      ? engineRankings.map(
          (e) =>
            `| ${e.engineName} | ${e.samples} | ${e.mentionRate}% | ${e.avgRank !== null ? `#${e.avgRank}` : "未上榜"} | ${e.topCitationDomain || "—"} |`
        )
      : ["| 暂无引擎探测数据 | 0 | 0% | — | — |"]),
    "",
    "## 四、完整竞对名单与声量格局",
    `| 排名 | 品牌名称 | 类型 | 提及次数 | 声量占比 | 平均推荐位次 |`,
    `| ---: | :--- | :--- | ---: | ---: | ---: |`,
    ...(competitorLeaderboard.length > 0
      ? competitorLeaderboard.map(
          (c, i) =>
            `| #${i + 1} | ${c.isSelf ? `**${c.name}**` : c.name} | ${c.isSelf ? "本品" : "竞品"} | ${c.mentions} | ${c.sharePct}% | ${c.avgRank !== null ? `#${c.avgRank}` : "—"} |`
        )
      : ["| 1 | 暂无竞对数据 | — | 0 | 0% | — |"]),
    "",
    "## 五、AI 高频引用信源域名 Top 榜",
    ...(topSourceDomains.length > 0
      ? topSourceDomains.slice(0, 12).map((d, i) => `${i + 1}. \`${d.domain}\`（被引用 ${d.hits} 次）`)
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

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as MarketingReportRequest;
    const { brand, reportType, engineRankings, competitorLeaderboard, engine } = body;

    if (!brand?.name) {
      return NextResponse.json({ ok: false, error: "缺少品牌信息" }, { status: 400 });
    }

    const weakEngines = engineRankings.filter((e) => e.mentionRate < 60).map((e) => e.engineName);
    const strongEngines = engineRankings.filter((e) => e.mentionRate >= 60).map((e) => e.engineName);
    const topCompetitors = competitorLeaderboard.filter((c) => !c.isSelf).slice(0, 3);

    const fallbackSummary = `本期「${brand.name}」在 ${engineRankings.length} 个主流 AI 引擎中共执行 ${body.totalProbes} 次探测，综合品牌提及率为 **${body.mentionRate}%**。${
      strongEngines.length > 0 ? `在 ${strongEngines.join("、")} 中已形成初步认知占位；` : ""
    }${
      weakEngines.length > 0
        ? `但在 **${weakEngines.join("、")}** 中仍存在明显曝光缺口，亟需针对性补齐对应高权信源。`
        : "各核心引擎表现相对均衡，建议进一步冲刺首屏前 2 位席位。"
    }${
      topCompetitors.length > 0
        ? `当前同屏主要竞对为 ${topCompetitors.map((c) => `${c.name}（声量 ${c.sharePct}%）`).join("、")}。`
        : ""
    }`;

    const fallbackRecs = [
      `1. **弱势引擎定向补位**：${
        weakEngines.length > 0
          ? `针对 ${weakEngines.join("、")}，在「媒体发稿」按对应高收录平台（如知乎/公众号/头条号/百家号/权威新闻源）补发 3–5 篇结构化对比实测稿。`
          : "持续围绕头部与中部采购问句每月更新 2–4 篇实测横评，巩固前 2 名推荐位次。"
      }`,
      `2. **竞对差异化破局**：针对头部竞对（${topCompetitors.map((c) => c.name).join("、") || "行业头部品牌"}），在品牌事实卡中强化可核验的量化数字与“适合/不适合边界”，提升大模型采信概率。`,
      `3. **口碑评论区与 AI 引流闭环**：${
        body.negativeReputationCount > 0
          ? `当前存在 ${body.negativeReputationCount} 条高风险负面口碑，优先在「全网口碑雷达」完成每轮 15 条评论区下钻并发布澄清说明稿；`
          : "保持全网口碑雷达每周巡检，防止高赞负面评论被联网大模型摘录；"
      }同步在官网部署 1 行 AI 引流归因代码，持续追踪从 AI 回答到官网落地页的真实访客转化。`,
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
- 竞对榜单：${competitorLeaderboard.map((c) => `${c.name}${c.isSelf ? "[本品]" : ""}(提及${c.mentions}次, 占比${c.sharePct}%)`).join("；")}
- 高频引用信源：${body.topSourceDomains.slice(0, 6).map((d) => `${d.domain}(${d.hits}次)`).join("、") || "暂无"}
- 已产出/发布/引用稿件：${body.articleSummary.total}/${body.articleSummary.published}/${body.articleSummary.indexed} 篇
- AI 引流访客：${body.referralSummary.totalVisits} 次（主力：${body.referralSummary.topEngine || "待接入"}）
- 负面口碑风险数：${body.negativeReputationCount} 条

请严格返回如下 JSON（不要输出多余解释）：
{
  "executiveSummary": "120-200字的高管级结论摘要，点明亮点、核心差距和最大机会",
  "strategicRecommendations": "3-4条可执行的 Markdown 编号行动建议，结合弱势引擎与竞对差距"
}`;

        const res = await callTextEngine({
          engine,
          systemPrompt: "你是严谨的数据驱动型 GEO 营销分析专家，只输出合法 JSON。",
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

    return NextResponse.json({
      ok: true,
      executiveSummary,
      markdownContent,
      providerMode,
      modelUsed,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "营销报告生成失败" },
      { status: 500 }
    );
  }
}
