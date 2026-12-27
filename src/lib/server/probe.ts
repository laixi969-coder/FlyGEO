import {sealSources} from "../business/firstPlacement";
import {apiCards} from "../geo/firstPlacement";
import {platformOfAnswer} from "../geo/domesticCoverage";
import { unavailableReply } from "@/lib/geo/consumerEvidence";
import { NextResponse } from "next/server";
import { usesProviderOrigin, type ProbeTarget } from "@/data/engines";
import { ADMIN_WORKSPACE_ID } from "@/data/pricing";
import { BusinessError } from "@/lib/business/database";
import { customerPlan } from "@/lib/business/entitlements";
import { hostedSamples, platformKey } from "@/lib/geo/creditQuote";
import { beginCredits } from "./usageReceipt";
import { analyzeProbeAnswer, callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { classifyQuestion, computeProtocolHash } from "@/lib/geo/diagnostics";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import type { BrandProfile, MonitorPrompt, ProbeResult, TextEngineConfig } from "@/types/geo";

interface ProbeRequestBody {
  brand: BrandProfile;
  prompts: MonitorPrompt[];
  engines: ProbeTarget[];
  mode?: "live" | "demo";
  samplesPerPrompt?: number;
  onlySlots?: number[];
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

  const citations = brand.id === DEMO_BRAND_ID
    ? [domainPool[seed % domainPool.length], domainPool[(seed + 1) % domainPool.length]]
    : [];

  const order = [c1, c2];
  if (hitBrand) order.splice(rankSlot - 1, 0, brand.name);
  const items = order.map((name, i) => `${i + 1}. **${name}**`);
  return {
    answerText: `本地模拟回答（用于测试列表显示）\n${items.join("\n")}`,
    citations,
  };
}

export async function handleProbe(req: Request, customerId?: string) {
  let charge: ReturnType<typeof beginCredits>;
  try {
    const body = (await req.json()) as ProbeRequestBody;
    const { brand, prompts, engines, samplesPerPrompt: rawSamples = 1 } = body;

    if (!brand?.name || !Array.isArray(prompts) || !Array.isArray(engines)) {
      return NextResponse.json({ error: "缺少品牌、监测问句或目标引擎参数" }, { status: 400 });
    }
    if (brand.region !== undefined && (typeof brand.region !== "string" || brand.region.length > 2000)) {
      return NextResponse.json({ error: "品牌地域无效" }, { status: 400 });
    }

    const samplesPerPrompt = Math.min(Math.max(Math.floor(Number(rawSamples) || 1), 1), 5);
    const liveEngines = engines.filter(isEngineLive);
    const simulate = body.mode === "demo" || (!body.mode && liveEngines.length === 0);
    if (!simulate && liveEngines.length === 0) {
      return NextResponse.json({ error: "请在模型配置中接入一个参与探测的引擎，再开始实测。" }, { status: 409 });
    }
    const selectedEngines = simulate ? engines : liveEngines;
    const selectedPrompts = prompts;
    const jobCount = selectedPrompts.length * selectedEngines.length * samplesPerPrompt;
    if (jobCount > 2000) {
      return NextResponse.json({ error: "每轮最多处理 2000 个样本，请减少本轮的问句、引擎或抽样次数。" }, { status: 413 });
    }
    // A retry uses the original matrix so that its temperature, fingerprint and sample indices stay unchanged.
    const onlySlots = body.onlySlots;
    if (onlySlots !== undefined && (simulate || liveEngines.length !== engines.length || !Array.isArray(onlySlots) || !onlySlots.length ||
      onlySlots.length > jobCount || new Set(onlySlots).size !== onlySlots.length ||
      onlySlots.some(i => !Number.isSafeInteger(i) || i < 0 || i >= jobCount))) {
      return NextResponse.json({ error: "补测样本位置无效" }, {status: 400});
    }
    const slots = onlySlots && new Set(onlySlots);
    const actualJobs = onlySlots?.length ?? jobCount;
    if (!simulate && customerId && customerId !== ADMIN_WORKSPACE_ID) {
      const plan = customerPlan(customerId);
      if (selectedEngines.length > plan.engineLimit) {
        return NextResponse.json(
          { error: `当前套餐最多同时探测 ${plan.engineLimit} 个引擎，请减少本轮引擎或升级套餐。` },
          { status: 403 },
        );
      }
      const serverCalls = hostedSamples(selectedEngines, selectedPrompts.length, samplesPerPrompt, onlySlots);
      charge = beginCredits(customerId, "probe", serverCalls, actualJobs - serverCalls);
    }
    const truncated = { promptsSkipped: 0, enginesSkipped: 0 };

    const roundId = `rnd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const protocolHash = computeProtocolHash({
      brand,
      prompts: selectedPrompts,
      engines: selectedEngines,
      samplesPerPrompt,
    });

    type JobOutcome =
      | { ok: true; result: ProbeResult }
      | { ok: false; error: { engineName: string; promptText: string; message: string; slot: number } };

    function* pendingJobs() {
      let index = 0;
      for (const pmt of selectedPrompts) {
        const promptProtocol = computeProtocolHash({ brand, prompts: [pmt], engines: selectedEngines, samplesPerPrompt });
        for (const eng of selectedEngines) {
          for (let sampleIdx = 1; sampleIdx <= samplesPerPrompt; sampleIdx++) {
            const slot = index++;
            if (slots && !slots.has(slot)) continue;
            yield async (): Promise<JobOutcome> => {
              const id = `prb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
              const createdAt = new Date().toISOString();
              const retrievalMode = eng.retrievalMode || (eng.supportsCitations ? "web" : "none");

              if (!simulate) {
                try {
                  const systemPrompt =
                    brand.market === "global"
                      ? "Answer the user's question objectively. Recommend companies only when asked and when supported by evidence. State uncertainty when information is insufficient. Include verifiable sources when available."
                      : "请客观回答用户的问题，正文控制在约 450 个汉字。只有在用户询问推荐且有依据时才列出推荐对象。资料不足时请说明不确定之处，有可核对的来源时附上链接。";

                  const res = await callTextEngine({
                    engine: eng,
                    systemPrompt,
                    userPrompt: pmt.text,
                    temperature: samplesPerPrompt > 1 ? 0.5 : 0.3,
                    maxTokens: 2400,
                    timeoutMs: 90000,
                    signal: req.signal,
                    probeSearch: true,
                  });
                  if (!res.text.trim() || unavailableReply(res.text)) throw new Error("服务商未返回最终回答，本条未计入统计。");

                  const analysis = analyzeProbeAnswer(res.text, brand, res.citations);
                  if (charge && platformKey(eng)) charge.succeeded++;
                  return {
                    ok: true,
                    result: {
                      id,
                      brandId: brand.id,
                      promptId: pmt.id,
                      promptText: pmt.text,
                      engineId: eng.probeId || eng.id,
                      connectionId: eng.id,
                      apiOrigin: usesProviderOrigin(eng) ? "preset" : "custom",
                      probeConfig: { id: eng.id, model: eng.model, retrievalMode: eng.retrievalMode, probeId: eng.probeId,
                        probeWebSearch: eng.probeWebSearch === true && eng.retrievalMode === "web" ? true : undefined },
                      observationChannel: "api",
                      engineName: eng.name,
                      model: res.model,
                      retrievalMode: res.searchEvidence === "not_observed" ? "none" : retrievalMode,
                      searchEvidence: res.searchEvidence ?? "unverified",
                      providerCitations: res.providerCitations,
                      ...classifyQuestion(brand, pmt),
                      roundId,
                      protocolHash,
                      plannedSamples: jobCount,
                      promptProtocol,
                      plannedPerPrompt: selectedEngines.length * samplesPerPrompt,
                      sampleIndex: sampleIdx,
                      providerMode: "live",
                      recommendation: analysis.recommendation,
                      listPosition: analysis.listPosition,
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
                      slot,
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
                  engineId: eng.probeId || eng.id,
                  engineName: eng.name,
                  model: eng.model,
                  retrievalMode,
                  roundId,
                  protocolHash,
                  sampleIndex: sampleIdx,
                  providerMode: "demo",
                  ...classifyQuestion(brand, pmt),
                  recommendation: analysis.recommendation,
                  listPosition: analysis.listPosition,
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
            };
          }
        }
      }
    }

    // Limit simultaneous calls while retaining all selected questions and models.
    const outcomes: JobOutcome[] = new Array(actualJobs);
    const jobs = pendingJobs();
    let next = 0;
    const work = async () => {
      for (const job of jobs) {
        req.signal.throwIfAborted();
        const index = next++;
        outcomes[index] = await job();
      }
    };
    // Do not finalize the request receipt while another worker is still recording usage.
    const workers = await Promise.allSettled(Array.from({ length: Math.min(8, actualJobs) }, work));
    const failed = workers.find(worker => worker.status === "rejected");
    if (failed) throw failed.reason;
    const results: ProbeResult[] = [];
    const errors: Array<{ engineName: string; promptText: string; message: string; slot: number }> = [];
    for (const o of outcomes) {
      if (o.ok) {
        const row=o.result;
        if(row.providerMode==="live"&&row.observationChannel==="api"&&row.sentiment!=="negative"&&row.recommendation!=="明确不推荐"){
          const seal=sealSources(customerId?"customer:"+customerId:"workspace",row.brandId,row.promptText,platformOfAnswer(row),row.createdAt,apiCards(row));
          if(seal)row.pressSeal=seal;
        }
        results.push(row);
      }
      else errors.push(o.error);
    }

    return NextResponse.json({ results, errors, truncated, roundId, protocolHash });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "多引擎探测执行异常" },
      { status: err instanceof BusinessError ? err.status : 500 }
    );
  }
}
