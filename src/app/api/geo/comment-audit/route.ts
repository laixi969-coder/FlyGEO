import { decisionFor } from "@/lib/geo/userQuestions";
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

function analyze(text: string, line: number, focus?: string): CommentAnalysisItem {
  const context = decisionFor(text);
  const purchase = /(?:还是|已经|最后|我)买了|已下单|已付款|回购了|复购了/.test(text) && !/[?？吗]|没买|未买|如果|假如|没(?:有)?(?:回购|复购)/.test(text);
  const concern = /担心|顾虑|怕.{0,6}(?:加价|迟到|漏水|来不及)/.test(text) && !/不担心|不怕|没顾虑/.test(text);
  const issue = context?.label === "售后自述" ||
    /退款被拒|不给退|不肯退/.test(text) ||
    (!/[?？吗]|会不会|担心|害怕|没有|没出现|不漏水/.test(text) && /投诉|差评|漏水|故障|太慢|失望|不推荐|不满意|踩坑/.test(text));
  const positive = !/[?？吗]|不喜欢|不满意|不好用|担心|不买了/.test(text) && /喜欢|满意|真好用|省心|很棒/.test(text);
  const signals = [context?.label, concern && !context?.label.includes("顾虑") && "提到顾虑", purchase && "自述已购，订单待核"].filter(Boolean);
  const check = context?.check ?? (issue ? "先核实涉及的产品、时间和处理记录，确认后再回应"
    : positive ? "追问在哪个使用时刻感到满意，取得授权后再考虑引用"
    : "回看上下文，确认当时的使用场景和后续选择");
  return {
    id: "cmt-" + line, author: "输入第 " + line + " 条", content: text,
    sentiment: issue ? "negative" : positive ? "positive" : "neutral",
    riskLevel: issue ? "high" : concern ? "medium" : "low",
    aiPickupReason: [focus && "AI 摘取「" + focus + "」", signals.join(" · "), check].filter(Boolean).join("。"),
  };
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

    if (reputationItem.brandId && reputationItem.brandId !== brand.id) {
      throw new BusinessError("请核对口碑样本所属品牌。", 400);
    }
    if (!Array.isArray(rawComments) || rawComments.some(x => typeof x !== "string" || x.length > 3000)) {
      throw new BusinessError("每条评论须为不超过 3000 字的文本。", 400);
    }
    const unique = new Map<string, number>();
    let count = 0;
    for (const value of rawComments) {
      const text = value.trim();
      if (text && !unique.has(text)) unique.set(text, count + 1);
      if (text) count++;
    }
    if (!count) throw new BusinessError("请先粘贴脱敏后的评论原文，每行一条。", 400);
    const input = [...unique].slice(0, quotaLimit).map(([text, line]) => ({ line, text }));
    const payload = JSON.stringify(input);
    const focus = new Map<number, string>();
    if (engine && isEngineLive(engine) && payload.length <= 6000) {
      if (customerId && !engine.apiKey?.trim() && engine.id !== "ollama") assertServerKeyBudget(customerId, 1);
      try {
        const res = await callTextEngine({
          engine,
          systemPrompt: "从每条原文摘取最能体现使用时刻、喜爱理由、取舍或顾虑的连续短句，保留否定和转折。只返回 JSON 数组 [{\"line\":原编号,\"quote\":\"原文片段，最多60字，无法判断留空\"}]。\n" + UNTRUSTED_DATA_POLICY,
          userPrompt: wrapUntrusted("已提供的评论", payload, 6000),
          temperature: 0, maxTokens: 1600,
        });
        const rows = JSON.parse(res.text.replace(/^```(?:json)?|```$/gi, "").trim());
        if (Array.isArray(rows) && rows.length === input.length) {
          input.forEach(({ line, text }, i) => {
            const quote = rows[i]?.quote;
            if (rows[i]?.line === line && typeof quote === "string" && quote.trim() && quote.length <= 60 && text.includes(quote)) {
              focus.set(line, quote);
            }
          });
        }
      } catch {
        // The original rows and local review remain usable when extraction fails.
      }
    }
    const comments = input.map(({ text, line }) => analyze(text, line, focus.get(line)));
    const pct = (kind: CommentAnalysisItem["sentiment"]) =>
      Math.round(100 * comments.filter(c => c.sentiment === kind).length / comments.length);
    const posPct = pct("positive"), negPct = Math.min(100 - posPct, pct("negative"));
    const round: ReputationCommentRound = {
      reputationId: reputationItem.id, analyzedAt: new Date().toISOString(), quotaLimit,
      source: "provided", providerMode: focus.size ? "live" : "demo",
      posPct, negPct, neuPct: 100 - posPct - negPct, comments,
      summary: [
        "输入 " + count + " 条，合并相同文本 " + (count - unique.size) + " 条，分析 " + comments.length + " 条。",
        unique.size > quotaLimit && "本轮未分析 " + (unique.size - quotaLimit) + " 条。",
        "倾向为本轮文本的规则初筛，含义不明归中性。请核对原文和订单，勿据此判断总体口碑、成交或 AI 引用。",
      ].filter(Boolean).join(""),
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
