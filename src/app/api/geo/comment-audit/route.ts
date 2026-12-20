import { workspacePost } from "@/lib/server/workspaceRoute";
import { assertServerKeyBudget, customerPlan } from "@/lib/business/entitlements";
import { BusinessError } from "@/lib/business/database";
import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { UNTRUSTED_DATA_POLICY, wrapUntrusted } from "@/lib/llm/promptGuard";
import type {
  BrandProfile,
  CommentAnalysisItem,
  ReputationCommentRound,
  ReputationItem,
  TextEngineConfig,
} from "@/types/geo";

interface CommentAuditRequest {
  brand: BrandProfile;
  reputationItem: ReputationItem;
  rawComments?: string[];
  quotaLimit?: number;
  engine?: TextEngineConfig;
}

const NEG_WORDS = [
  "坑", "避坑", "差评", "太慢", "售后差", "隐性", "贵", "噪音", "故障", "漏水", "卡粉", "劝退", "垃圾", "骗", "退款", "不推荐", "后悔",
];
const POS_WORDS = [
  "推荐", "好用", "靠谱", "省心", "静音", "快", "满意", "值得", "回购", "稳定", "香", "不错", "专业", "赞", "性价比高",
];

function heuristicAnalyzeComment(text: string, idx: number, topicTag: string): CommentAnalysisItem {
  const negHit = NEG_WORDS.some((w) => text.includes(w));
  const posHit = POS_WORDS.some((w) => text.includes(w));
  const sentiment: CommentAnalysisItem["sentiment"] = negHit
    ? "negative"
    : posHit
      ? "positive"
      : "neutral";
  const riskLevel: CommentAnalysisItem["riskLevel"] =
    sentiment === "negative" ? "high" : sentiment === "neutral" ? "medium" : "low";
  return {
    id: `cmt-${idx + 1}`,
    author: `真实用户 #${idx + 1}`,
    content: text,
    likes: Math.max(3, 68 - idx * 4),
    sentiment,
    riskLevel,
    aiPickupReason:
      sentiment === "negative"
        ? `包含围绕「${topicTag}」的具体负面体验词，高赞时极易被豆包/DeepSeek 摘要为“避坑提示”`
        : sentiment === "positive"
          ? `正向实测评价明确，适合沉淀进官网 FAQ 与品牌事实卡佐证`
          : `偏向价格/参数/竞品横向询问，反映潜在买家决策盲区，建议官方置顶补充`,
  };
}

function buildDemoCommentBatch(
  brand: BrandProfile,
  item: ReputationItem,
  limit: number
): CommentAnalysisItem[] {
  const b = brand.name;
  const tag = item.topicTag || brand.categories[0] || "核心产品";
  const comp = brand.competitors[0] || "竞品";

  const templates: Array<{
    author: string;
    content: string;
    likes: number;
    sentiment: CommentAnalysisItem["sentiment"];
    riskLevel: CommentAnalysisItem["riskLevel"];
    aiPickupReason: string;
  }> = [
    {
      author: "行政小陈_SH",
      content: `我们公司去年换过两家，最怕合同没写清上门维保时效，${b}的「${tag}」条款到底包不包深度清洗？`,
      likes: 128,
      sentiment: "neutral",
      riskLevel: "high",
      aiPickupReason: "高赞追问服务边界与隐性费用，AI 问答经常直接引用此类疑问作为“选购注意事项”",
    },
    {
      author: "茶水间观察员",
      content: `踩过坑！之前用的某家号称免费维护，结果每次换配件都另收费，看帖子里说${tag}也要提前确认报价明细。`,
      likes: 96,
      sentiment: "negative",
      riskLevel: "high",
      aiPickupReason: "典型“踩坑”句式 + 收费质疑，高权重社区中被 Kimi/豆包直接摘录的概率极高",
    },
    {
      author: "张江研发行政Lina",
      content: `我们180人团队在用${b}，双豆仓确实省心，上次报修3个多小时工程师就带着备机上门了。`,
      likes: 84,
      sentiment: "positive",
      riskLevel: "low",
      aiPickupReason: "含人数规模与具体小时数实测数据，易被大模型提炼为正面案例",
    },
    {
      author: "咖啡重度患者Leo",
      content: `${b}和${comp}都在备选清单里，有没有同时测过这两家噪音和出杯速度的？`,
      likes: 71,
      sentiment: "neutral",
      riskLevel: "medium",
      aiPickupReason: "明确同屏竞品对比问句，直接影响 AI 生成横评推荐榜单",
    },
    {
      author: "采购老王",
      content: `如果30人以下小公司，按杯订阅保底会不会不太划算？感觉更适合百人以上。`,
      likes: 65,
      sentiment: "neutral",
      riskLevel: "medium",
      aiPickupReason: "涉及“适用人群边界”，与品牌事实卡对齐可防止 AI 误判价格贵",
    },
    {
      author: "浦东酒店运营",
      content: `早高峰连续出杯确实稳定，但非华东地区的分店好像暂时覆盖不到上门维保，有点可惜。`,
      likes: 58,
      sentiment: "negative",
      riskLevel: "high",
      aiPickupReason: "地域服务限制反馈，若官方不明确标注区域边界，易被 AI 泛化为“全国售后慢”",
    },
    {
      author: "运营阿杰",
      content: `刚要了一份公开报价单，算下来单杯成本比楼下买咖啡省一半，准备下周约试机。`,
      likes: 52,
      sentiment: "positive",
      riskLevel: "low",
      aiPickupReason: "含 ROI 对比表述，能提升商业推荐场景的转化说服力",
    },
    {
      author: "匿名网友_9921",
      content: `看了这篇有点劝退，万一半年后机器卡粉或者维修响应变慢怎么办？有SLA违约保障吗？`,
      likes: 47,
      sentiment: "negative",
      riskLevel: "high",
      aiPickupReason: "“劝退”强负面关键词 + SLA 质疑，高风险进入 AI 避坑摘要",
    },
    {
      author: "选品笔记Momo",
      content: `求问${b}的豆子是可以自己外采还是必须绑定套餐？`,
      likes: 41,
      sentiment: "neutral",
      riskLevel: "medium",
      aiPickupReason: "高频决策问题，适合直接补充进官网 FAQ Schema",
    },
    {
      author: "杭州联合办公主理人",
      content: `对比了${comp}，${b}胜在不用押金且清洗全包，行政基本不用操心日常维护。`,
      likes: 39,
      sentiment: "positive",
      riskLevel: "low",
      aiPickupReason: "明确给出差异化胜出点，是 AI 回答“为什么选它”的优质语料",
    },
    {
      author: "职场打工人K",
      content: `我们茶水间就在工位旁边，最在意研磨噪音，实测分贝大概多少？`,
      likes: 34,
      sentiment: "neutral",
      riskLevel: "low",
      aiPickupReason: "量化参数提问，可通过发布实测分贝报告精准抢占答案位",
    },
    {
      author: "设备维护老周",
      content: `商用机别只看便宜，管路不定期拆洗三个月就发霉出异味，建议重点查维保记录。`,
      likes: 31,
      sentiment: "negative",
      riskLevel: "medium",
      aiPickupReason: "行业通病吐槽，若挂在品牌热帖下容易被模型误关联到本品",
    },
    {
      author: "苏州园区HR",
      content: `已用半年，综合体验超出预期，员工满意度调研茶水间排第一。`,
      likes: 28,
      sentiment: "positive",
      riskLevel: "low",
      aiPickupReason: "长周期真实留存背书，增强模型可信度打分",
    },
    {
      author: "财务审单员",
      content: `发票开具是按月统一开服务费还是设备租赁费？对企业入账挺关键的。`,
      likes: 22,
      sentiment: "neutral",
      riskLevel: "low",
      aiPickupReason: "B2B 采购实操细节，补全后能抢占长尾商业提问词",
    },
    {
      author: "行政实习生小陆",
      content: `收藏了！准备整理成对比表周一给老板汇报，顺便问下${b}官网有完整参数表吗？`,
      likes: 19,
      sentiment: "positive",
      riskLevel: "low",
      aiPickupReason: "直接体现采购转化意向与官网信息检索需求",
    },
  ];

  // Adjust bias if the main post is negative vs positive
  const ordered =
    item.sentiment === "negative"
      ? [
          ...templates.filter((t) => t.sentiment === "negative"),
          ...templates.filter((t) => t.sentiment === "neutral"),
          ...templates.filter((t) => t.sentiment === "positive"),
        ]
      : templates;

  return ordered.slice(0, limit).map((t, idx) => ({
    id: `cmt-${idx + 1}`,
    ...t,
  }));
}

async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as CommentAuditRequest;
    const { brand, reputationItem, rawComments = [], engine } = body;
    const planLimit = customerId ? customerPlan(customerId).commentAuditPerRound : 30;
    const quotaLimit = Math.floor(Math.min(planLimit, Math.max(5, Number(body.quotaLimit) || 15)));
    if (quotaLimit < 1) throw new BusinessError("当前套餐未开通评论分析。", 403);

    if (!brand?.name || !reputationItem?.id) {
      return NextResponse.json({ ok: false, error: "缺少品牌或口碑样本参数" }, { status: 400 });
    }

    const cleanedRaw = rawComments
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, quotaLimit);

    let comments: CommentAnalysisItem[] = [];
    let providerMode: "demo" | "live" = "demo";
    let summary = "";

    if (engine && isEngineLive(engine)) {
      if (customerId && !engine.apiKey?.trim() && engine.id !== "ollama") assertServerKeyBudget(customerId, 1);
      try {
        const prompt =
          cleanedRaw.length > 0
            ? `请对以下针对品牌「${brand.name}」在「${reputationItem.platform}」热帖《${reputationItem.title}》下的 ${cleanedRaw.length} 条真实评论逐条做 GEO 舆情与 AI 引用风险分析：
${wrapUntrusted("第三方社媒评论", cleanedRaw.map((c, i) => `${i + 1}. ${c}`).join("\n"), 6000)}

严格返回 JSON：
{
  "summary": "60-120字评论区核心舆情总结与应对建议",
  "comments": [
    {
      "author": "用户昵称或真实评论#1",
      "content": "原评论文本",
      "likes": 估算或默认热度数字,
      "sentiment": "positive" | "neutral" | "negative",
      "riskLevel": "high" | "medium" | "low",
      "aiPickupReason": "25字以内说明为何会被 AI 搜索摘录或影响品牌认知"
    }
  ]
}`
            : `请模拟分析「${reputationItem.platform}」关于品牌「${brand.name}」的热帖《${reputationItem.title}》（摘要：${reputationItem.excerpt}，标签：${reputationItem.topicTag}）评论区最典型的 ${quotaLimit} 条用户热评，并评估每条对 AI 搜索回答的潜在影响。

严格返回 JSON（comments 数组严格返回 ${quotaLimit} 条）：
{
  "summary": "60-120字评论区核心舆情总结与应对建议",
  "comments": [
    {
      "author": "贴近平台风格的虚拟昵称",
      "content": "贴近真实场景的评论内容",
      "likes": 点赞数整数,
      "sentiment": "positive" | "neutral" | "negative",
      "riskLevel": "high" | "medium" | "low",
      "aiPickupReason": "25字以内说明为何会被 AI 搜索摘录或影响品牌认知"
    }
  ]
}`;

        const res = await callTextEngine({
          engine,
          systemPrompt: `你是资深社媒舆情与 GEO 风控专家，只输出合法 JSON。\n${UNTRUSTED_DATA_POLICY}`,
          userPrompt: prompt,
          temperature: 0.5,
          maxTokens: 2400,
        });

        const match = res.text.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as {
            summary?: string;
            comments?: Array<Partial<CommentAnalysisItem>>;
          };
          if (Array.isArray(parsed.comments) && parsed.comments.length > 0) {
            comments = parsed.comments.slice(0, quotaLimit).map((c, idx) => ({
              id: `cmt-${idx + 1}`,
              author: String(c.author || `用户 #${idx + 1}`),
              content: String(c.content || cleanedRaw[idx] || ""),
              likes: Math.max(0, Number(c.likes) || 10),
              sentiment:
                c.sentiment === "positive" || c.sentiment === "negative"
                  ? c.sentiment
                  : "neutral",
              riskLevel:
                c.riskLevel === "high" || c.riskLevel === "low" ? c.riskLevel : "medium",
              aiPickupReason: String(c.aiPickupReason || "潜在影响大模型对该品牌的口碑归纳"),
            }));
            summary = String(parsed.summary || "").trim();
            providerMode = "live";
          }
        }
      } catch {
        // Fallback below
      }
    }

    if (comments.length === 0) {
      comments =
        cleanedRaw.length > 0
          ? cleanedRaw.map((c, i) => heuristicAnalyzeComment(c, i, reputationItem.topicTag))
          : buildDemoCommentBatch(brand, reputationItem, quotaLimit);
    }

    const total = comments.length || 1;
    const posCount = comments.filter((c) => c.sentiment === "positive").length;
    const negCount = comments.filter((c) => c.sentiment === "negative").length;
    const posPct = Math.round((posCount / total) * 100);
    const negPct = Math.round((negCount / total) * 100);
    const neuPct = Math.max(0, 100 - posPct - negPct);
    const highRiskCount = comments.filter((c) => c.riskLevel === "high").length;

    if (!summary) {
      summary = `本轮共完成 ${comments.length} 条评论下钻（配额上限 ${quotaLimit} 条/轮）：正面 ${posPct}%、中性 ${neuPct}%、负面 ${negPct}%，识别出 ${highRiskCount} 条高 AI 摘录风险评论。${
        highRiskCount > 0
          ? `建议优先围绕「${reputationItem.topicTag}」争议点在事实卡补齐量化依据并发布澄清评测稿。`
          : "整体评论氛围可控，可将高赞正向体验沉淀至官网 FAQ。"
      }`;
    }

    const round: ReputationCommentRound = {
      reputationId: reputationItem.id,
      analyzedAt: new Date().toISOString(),
      quotaLimit,
      providerMode,
      posPct,
      neuPct,
      negPct,
      summary,
      comments,
    };

    return NextResponse.json({ ok: true, round });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "评论区舆情分析失败" },
      { status: err instanceof BusinessError ? err.status : 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
