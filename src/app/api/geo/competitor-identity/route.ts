import { workspacePost } from "@/lib/server/workspaceRoute";
import { assertServerKeyBudget, customerPlan } from "@/lib/business/entitlements";
import { BusinessError } from "@/lib/business/database";
import { NextResponse } from "next/server";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import type {
  BrandProfile,
  CompetitorIdentityPair,
  TextEngineConfig,
} from "@/types/geo";

interface IdentityScanRequest {
  brand: BrandProfile;
  candidates: string[];
  maxPairs?: number;
  engine?: TextEngineConfig;
}

const COMMON_SUFFIXES = [
  "商用", "企业版", "官方", "旗舰店", "集团", "科技", "有限公司", "中国", "pro", "coffee", "商用机", "咖啡机", "咖啡",
];

function stripSuffix(name: string): string {
  let out = name.trim().toLowerCase().replace(/[\s\-_()（）·.]/g, "");
  for (const s of COMMON_SUFFIXES) {
    if (out.length > s.length + 1 && out.endsWith(s)) {
      out = out.slice(0, -s.length);
    }
  }
  return out;
}

function heuristicIdentityScan(
  candidates: string[],
  configuredCompetitors: string[],
  maxPairs: number
): CompetitorIdentityPair[] {
  const unique = [...new Set(candidates.map((c) => c.trim()).filter(Boolean))];
  const configuredSet = new Set(configuredCompetitors.map((c) => c.toLowerCase()));
  const pairs: CompetitorIdentityPair[] = [];
  const used = new Set<string>();

  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      if (pairs.length >= maxPairs) break;
      const a = unique[i];
      const b = unique[j];
      const aNorm = stripSuffix(a);
      const bNorm = stripSuffix(b);
      if (!aNorm || !bNorm) continue;

      let confidence = 0;
      let reason = "";

      if (aNorm === bNorm) {
        confidence = 96;
        reason = `去除常见后缀/空格后词干完全一致（均指向「${aNorm}」），属于同一竞品的不同写法`;
      } else if (
        aNorm.length >= 2 &&
        bNorm.length >= 2 &&
        (aNorm.includes(bNorm) || bNorm.includes(aNorm))
      ) {
        confidence = 87;
        reason = "简称与完整商用/子品牌名高度包含，建议归并为同一实体避免声量拆分";
      }

      if (confidence > 0) {
        // Prefer configured competitor or shorter canonical name
        const aInCfg = configuredSet.has(a.toLowerCase());
        const bInCfg = configuredSet.has(b.toLowerCase());
        const canonicalName =
          aInCfg && !bInCfg ? a : bInCfg && !aInCfg ? b : a.length <= b.length ? a : b;
        const aliasName = canonicalName === a ? b : a;
        const key = `${aliasName.toLowerCase()}->${canonicalName.toLowerCase()}`;
        if (!used.has(key)) {
          used.add(key);
          pairs.push({
            id: `pair-${pairs.length + 1}`,
            aliasName,
            canonicalName,
            confidence,
            reason,
            status: "pending",
          });
        }
      }
    }
  }

  // If no exact duplicates found yet in demo/initial state, suggest common real-world brand alias normalizations
  if (pairs.length === 0 && configuredCompetitors.length > 0) {
    const knownExamples: Array<{ match: string; alias: string; canonical: string; reason: string }> = [
      {
        match: "瑞幸",
        alias: "瑞幸咖啡企业版",
        canonical: "瑞幸企业版",
        reason: "大模型回答中常交替出现「瑞幸咖啡企业版」与「瑞幸企业版」，建议统一主名口径",
      },
      {
        match: "咖乐美",
        alias: "Kalerm 咖乐美",
        canonical: "咖乐美",
        reason: "中英文混写实体（Kalerm / 咖乐美），归并后可避免海外与中文探测声量分散",
      },
      {
        match: "德龙",
        alias: "DeLonghi 德龙",
        canonical: "德龙商用",
        reason: "外文品牌名与商用线别称指向同一竞品，统一归口更准确统计同屏率",
      },
      {
        match: "百胜图",
        alias: "Barsetto 百胜图",
        canonical: "百胜图",
        reason: "英文名与中文名重复统计风险，建议归并为规范中文主名",
      },
    ];
    for (const ex of knownExamples) {
      if (pairs.length >= maxPairs) break;
      const found = configuredCompetitors.find((c) => c.includes(ex.match));
      if (found) {
        pairs.push({
          id: `pair-${pairs.length + 1}`,
          aliasName: ex.alias,
          canonicalName: found,
          confidence: 92,
          reason: ex.reason,
          status: "pending",
        });
      }
    }
  }

  return pairs.slice(0, maxPairs);
}

async function handlePost(req: Request, customerId?: string) {
  try {
    const body = (await req.json()) as IdentityScanRequest;
    const { brand, candidates = [], engine } = body;
    const planLimit = customerId ? customerPlan(customerId).competitorIdentityPairs : 20;
    const maxPairs = Math.floor(Math.min(planLimit, Math.max(2, Number(body.maxPairs) || 8)));
    if (maxPairs < 1) throw new BusinessError("当前套餐未开通竞对同一性识别。", 403);

    if (!brand?.name) {
      return NextResponse.json({ ok: false, error: "缺少品牌信息" }, { status: 400 });
    }

    const allNames = [...new Set([...(brand.competitors || []), ...candidates].map((x) => x.trim()).filter(Boolean))];
    let pairs: CompetitorIdentityPair[] = [];
    let providerMode: "demo" | "live" = "demo";

    if (engine && isEngineLive(engine) && allNames.length >= 2) {
      if (customerId && !engine.apiKey?.trim() && engine.id !== "ollama") assertServerKeyBudget(customerId, 1);
      try {
        const prompt = `你是商业实体对齐与竞对同一性识别专家。当前品牌为「${brand.name}」（品类：${brand.categories.join("、")}）。
以下是系统中出现的所有竞品名称（含已维护竞品与 AI 回答中提取出的竞品）：
${allNames.map((n, i) => `${i + 1}. ${n}`).join("\n")}

请识别其中可能指向同一竞品公司/品牌的重复别名、中英文名、简称或子品牌名（最多返回 ${maxPairs} 对；若列表中暂无明显重复，可为上述核心竞品指出最容易在 AI 搜索中混淆的常见别名归一化建议，最多 4 对）。

严格返回 JSON：
{
  "pairs": [
    {
      "aliasName": "需要被归并的别名或变体名",
      "canonicalName": "推荐保留的规范主名（优先选列表中已有名称）",
      "confidence": 85,
      "reason": "25字以内说明判定为同一实体的依据"
    }
  ]
}`;

        const res = await callTextEngine({
          engine,
          systemPrompt: "你是严谨的商业实体同一性识别助手，只输出合法 JSON。",
          userPrompt: prompt,
          temperature: 0.3,
          maxTokens: 1200,
        });
        const match = res.text.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as {
            pairs?: Array<Partial<CompetitorIdentityPair>>;
          };
          if (Array.isArray(parsed.pairs) && parsed.pairs.length > 0) {
            pairs = parsed.pairs
              .filter(
                (p) =>
                  p.aliasName?.trim() &&
                  p.canonicalName?.trim() &&
                  p.aliasName.trim() !== p.canonicalName.trim()
              )
              .slice(0, maxPairs)
              .map((p, idx) => ({
                id: `pair-${idx + 1}`,
                aliasName: String(p.aliasName).trim(),
                canonicalName: String(p.canonicalName).trim(),
                confidence: Math.min(99, Math.max(50, Number(p.confidence) || 88)),
                reason: String(p.reason || "实体语义高度一致，建议归并统计"),
                status: "pending",
              }));
            providerMode = "live";
          }
        }
      } catch {
        // Fallback below
      }
    }

    if (pairs.length === 0) {
      pairs = heuristicIdentityScan(allNames, brand.competitors || [], maxPairs);
    }

    return NextResponse.json({
      ok: true,
      maxPairs,
      providerMode,
      pairs,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "竞对同一性识别失败" },
      { status: err instanceof BusinessError ? err.status : 500 }
    );
  }
}

export const POST = workspacePost(handlePost);
