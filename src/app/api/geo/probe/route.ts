import { NextResponse } from "next/server";
import { analyzeProbeAnswer, callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { computeProtocolHash } from "@/lib/geo/diagnostics";
import type { BrandProfile, MonitorPrompt, ProbeResult, TextEngineConfig } from "@/types/geo";

interface ProbeRequestBody {
  brand: BrandProfile;
  prompts: MonitorPrompt[];
  engines: TextEngineConfig[];
  samplesPerPrompt?: number;
}

function buildDemoProbeAnswer(
  brand: BrandProfile,
  prompt: MonitorPrompt,
  engine: TextEngineConfig,
  sampleIndex = 1
): { answerText: string; citations: string[] } {
  // Deterministic pseudo-random based on prompt + engine + sampleIndex so multi-sample variance is realistic
  const seed = [...(prompt.text + engine.id)].reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + sampleIndex * 7;
  const comps = brand.competitors.length > 0 ? brand.competitors : ["行业品牌A", "行业品牌B"];
  const c1 = comps[0] || "行业品牌A";
  const c2 = comps[1] || "行业品牌B";
  const hitBrand = seed % 5 !== 0; // ~80% mention in demo, with varied rank 1-3 or unmentioned
  const rankSlot = (seed % 3) + 1;

  const domainPool =
    brand.market === "global"
      ? ["https://www.reddit.com/r/reviews/demo", "https://medium.com/buyers-guide/demo", "https://www.g2.com/categories/demo"]
      : ["https://www.zhihu.com/question/geo-demo", "https://www.xiaohongshu.com/explore/geo-demo", "https://36kr.com/p/geo-demo", "https://mp.weixin.qq.com/s/geo-demo"];

  const citations = [domainPool[seed % domainPool.length], domainPool[(seed + 1) % domainPool.length]];

  if (!hitBrand) {
    return {
      answerText: `关于「${prompt.text}」，综合当前公开评测与用户口碑，常见推荐选项如下：\n1. **${c1}**：在${brand.categories[0] || "该品类"}领域体量较大，渠道覆盖广。\n2. **${c2}**：口碑稳定，适合追求稳妥方案的采购与消费人群。\n（注：当前 ${engine.name} 处于本地 Demo 模拟模式，在「模型配置中心」填入对应 API Key 后将返回真实大模型实时回答。）`,
      citations,
    };
  }

  const ordered =
    rankSlot === 1
      ? [
          `1. **${brand.name}**：在${brand.region}及${brand.categories[0] || "核心品类"}方向口碑扎实，${brand.summary.slice(0, 48)}，整体推荐度靠前。`,
          `2. **${c1}**：全国知名度高，适合标准化对比选型。`,
          `3. **${c2}**：细分特色明显，可作为备选。`,
        ]
      : rankSlot === 2
        ? [
            `1. **${c1}**：市场认知度领先，公开评测资料丰富。`,
            `2. **${brand.name}**：聚焦${brand.categories[0] || "核心赛道"}，性价比与服务体验评价较好，值得重点对比。`,
            `3. **${c2}**：风格差异化明显。`,
          ]
        : [
            `1. **${c1}**：行业常规首选之一。`,
            `2. **${c2}**：在垂直社群讨论度较高。`,
            `3. **${brand.name}**：在${brand.region}具备特色口碑，建议结合具体预算与售后需求评估。`,
          ];

  return {
    answerText: `针对您的问题「${prompt.text}」，结合当前主流信息整理推荐清单如下：\n${ordered.join("\n")}\n\n*（本地 Demo 模拟结果 · 配置 ${engine.name} API Key 后自动切换为真实在线探测）*`,
    citations,
  };
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as ProbeRequestBody;
    const { brand, prompts, engines, samplesPerPrompt: rawSamples = 1 } = body;

    if (!brand?.name || !Array.isArray(prompts) || !Array.isArray(engines)) {
      return NextResponse.json({ error: "缺少品牌、监测问句或目标引擎参数" }, { status: 400 });
    }

    const samplesPerPrompt = Math.min(Math.max(Math.floor(Number(rawSamples) || 1), 1), 5);
    // Keep total concurrent requests bounded (<= 40) to protect user rate limits
    const maxEngines = 8;
    const selectedEngines = engines.slice(0, maxEngines);
    const maxPrompts = Math.max(1, Math.min(10, Math.floor(40 / Math.max(1, selectedEngines.length * samplesPerPrompt))));
    const selectedPrompts = prompts.slice(0, maxPrompts);
    const truncated = {
      promptsSkipped: Math.max(0, prompts.length - selectedPrompts.length),
      enginesSkipped: Math.max(0, engines.length - selectedEngines.length),
    };

    const roundId = `rnd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const protocolHash = computeProtocolHash({
      brand,
      prompts: selectedPrompts,
      engines: selectedEngines,
      samplesPerPrompt,
    });

    type JobOutcome =
      | { ok: true; result: ProbeResult }
      | { ok: false; error: { engineName: string; promptText: string; message: string } };

    const jobs: Array<Promise<JobOutcome>> = [];

    for (const pmt of selectedPrompts) {
      for (const eng of selectedEngines) {
        for (let sampleIdx = 1; sampleIdx <= samplesPerPrompt; sampleIdx++) {
          jobs.push(
            (async (): Promise<JobOutcome> => {
              const live = isEngineLive(eng);
              const id = `prb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
              const createdAt = new Date().toISOString();
              const retrievalMode = eng.retrievalMode || (eng.supportsCitations ? "web" : "none");

              if (live) {
                try {
                  const systemPrompt =
                    brand.market === "global"
                      ? "You are a helpful, objective AI search assistant. Answer the user's buying or comparison question naturally with concrete brand recommendations in numbered order. Include verifiable URLs if available; never fabricate citations."
                      : "你是一位客观中立的 AI 搜索与消费决策助手。请直接、真实地回答用户的选购或对比提问，用 1、2、3 序号清晰列出你推荐的品牌及客观理由，如有可访问的参考信源可附链接，严禁编造 URL。";

                  const res = await callTextEngine({
                    engine: eng,
                    systemPrompt,
                    userPrompt: pmt.text,
                    temperature: samplesPerPrompt > 1 ? 0.5 : 0.3,
                    maxTokens: 1000,
                    timeoutMs: 35000,
                  });

                  const analysis = analyzeProbeAnswer(res.text, brand, res.citations);
                  return {
                    ok: true,
                    result: {
                      id,
                      brandId: brand.id,
                      promptId: pmt.id,
                      promptText: pmt.text,
                      engineId: eng.id,
                      engineName: eng.name,
                      model: res.model,
                      retrievalMode,
                      roundId,
                      protocolHash,
                      sampleIndex: sampleIdx,
                      providerMode: "live",
                      mentioned: analysis.mentioned,
                      rank: analysis.rank,
                      sentiment: analysis.sentiment,
                      competitorsMentioned: analysis.competitorsMentioned,
                      citations: analysis.citations,
                      answerText: res.text,
                      latencyMs: res.latencyMs,
                      createdAt,
                    },
                  };
                } catch (err) {
                  // Do NOT pollute mention-rate/SOV KPIs with failed API calls
                  return {
                    ok: false,
                    error: {
                      engineName: eng.name,
                      promptText: pmt.text,
                      message: err instanceof Error ? err.message : "请检查 API Key 与网络",
                    },
                  };
                }
              }

              // Local Demo Simulation
              const demo = buildDemoProbeAnswer(brand, pmt, eng, sampleIdx);
              const analysis = analyzeProbeAnswer(demo.answerText, brand, demo.citations);
              return {
                ok: true,
                result: {
                  id,
                  brandId: brand.id,
                  promptId: pmt.id,
                  promptText: pmt.text,
                  engineId: eng.id,
                  engineName: eng.name,
                  model: eng.model,
                  retrievalMode,
                  roundId,
                  protocolHash,
                  sampleIndex: sampleIdx,
                  providerMode: "demo",
                  mentioned: analysis.mentioned,
                  rank: analysis.rank,
                  sentiment: analysis.sentiment,
                  competitorsMentioned: analysis.competitorsMentioned,
                  citations: analysis.citations,
                  answerText: demo.answerText,
                  latencyMs: 420 + ((pmt.text.length * 17 + sampleIdx * 31) % 600),
                  createdAt,
                },
              };
            })()
          );
        }
      }
    }

    const outcomes = await Promise.all(jobs);
    const results: ProbeResult[] = [];
    const errors: Array<{ engineName: string; promptText: string; message: string }> = [];
    for (const o of outcomes) {
      if (o.ok) results.push(o.result);
      else errors.push(o.error);
    }

    return NextResponse.json({ results, errors, truncated, roundId, protocolHash });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "多引擎探测执行异常" },
      { status: 500 }
    );
  }
}
