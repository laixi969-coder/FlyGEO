"use client";

import { ImpactPanel } from "@/components/effect/ImpactPanel";

import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { MarketingReportCenter } from "@/components/effect/MarketingReportCenter";
import { RetentionPanel } from "@/components/effect/RetentionPanel";
import { ClientReportLink } from "@/components/effect/ClientReportLink";
import { QuestionStability } from "@/components/effect/QuestionStability";
import { ConsumerStability } from "@/components/effect/ConsumerStability";
import { completeRun } from "@/lib/geo/probeRuns";
import { AiReferralAnalyticsCard } from "@/components/effect/AiReferralAnalyticsCard";
import { ServerRetests, PlanToggle } from "@/components/effect/ServerRetests";
import { hostedSamples } from "@/lib/geo/creditQuote";
import { retestSetup } from "@/lib/geo/retests";
import { useRetests, matchesPlan } from "@/lib/geo/retestClient";
import { VerificationEvidence } from "@/components/effect/VerificationEvidence";
import { checkpoints, comparisonIssue, confirmedCitation, pageKey, roundsByTime, verifyArticle } from "@/lib/geo/verification";
import { effectiveProbe } from "@/lib/geo/analyzeAnswer";
import { getBrandMeasurements } from "@/lib/geo/measurements";
import { isEngineConfigured, selectedProbeTargets } from "@/data/engines";
import { useGeoStore } from "@/store/useGeoStore";
import type { GeoArticle, MonitorPrompt, ProbeResult } from "@/types/geo";

const NINE_STEP_SOP = [
  { num: "01", title: "用对话建立品牌档案", href: "/new-brand", desc: "确认市场、身份、品类词与生意简介" },
  { num: "02", title: "补齐品牌事实卡与竞品", href: "/library", desc: "锁定定义句、关键数字、适合/不适合、禁用表达" },
  { num: "03", title: "起草分层题库并首轮探测", href: "/probes", desc: "覆盖头部/中部/长尾/品牌词并并发实测" },
  { num: "04", title: "解读答案席位与竞品格局", href: "/competitors", desc: "判断本品所处位置与同屏对手" },
  { num: "05", title: "追溯 AI 引用的高权信源", href: "/sources", desc: "定位 AI 偏好的平台与域名阵地" },
  { num: "06", title: "确定本月 3–5 项行动顺序", href: "/actions", desc: "按弱势引擎匹配渠道加入本月排期" },
  { num: "07", title: "基于事实卡撰稿、核对与发布", href: "/content", desc: "核对台校验禁用词，发布后回填文章 URL" },
  { num: "08", title: "定向复测验证稿件是否被引用", href: "/effect", desc: "对比发稿前后排名，取得明确引用结论" },
  { num: "09", title: "官网/抖音体检与月度四步循环", href: "/audit", desc: "每月执行：探测 → 补稿 → 体检 → 复盘" },
];

export default function EffectPage() {
  const {
    brands,
    activeBrandId,
    probes,
    prompts,
    articles,
    mediaOrders,
    engines,
    creditCosts,
    envConfiguredIds,
    recordArticleVerification,
    addProbeResults,
  } = useGeoStore();

  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const apiRounds = useMemo(() => brand ? probes.filter(p => p.brandId === brand.id &&
    p.providerMode === "live" && p.observationChannel === "api").map(p => effectiveProbe(p, brand)) : [], [brand, probes]);
  const brandProbes = useMemo(() => getBrandMeasurements(probes, brand?.id, brand), [brand, probes]);
  const brandArticles = articles.filter((a) => a.brandId === brand?.id);
  React.useEffect(() => {
    const row = brandArticles.find((a) => location.hash === "#article-" + encodeURIComponent(a.id));
    if (row) document.getElementById("article-" + row.id)?.scrollIntoView({ block: "center" });
  }, [brand?.id]);

  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const manager = useRetests(brand?.id ?? "workspace");
  const running = React.useRef(false);
  const [now,setNow] = useState(Date.now);
  const [custom, setCustom] = useState(false);
  const [samples,setSamples] = useState(1);
  const [allTargets,setAllTargets] = useState(false);
  const configured = selectedProbeTargets(engines).filter(e => isEngineConfigured(e, envConfiguredIds));
  const targetEngines = allTargets ? configured : configured.slice(0,3);
  React.useEffect(() => {
    const timer = setInterval(()=>setNow(Date.now()),60000);
    return ()=>clearInterval(timer);
  },[]);
  const roundComparison = useMemo(() => {
    const rounds = roundsByTime(brandProbes.filter(p=>p.providerMode==="live"));
    if (rounds.length < 2) {
      return {
        ready: false as const,
        roundCount: rounds.length,
        latest: rounds[0] || null,
      };
    }
    const [after, before] = rounds;
    const issue = comparisonIssue(before.list, after.list);
    return {
      ready: true as const,
      comparable: !issue,
      issue,
      before,
      after,
      delta: after.mentionRate - before.mentionRate,
    };
  }, [brandProbes]);

  const incorrectAnswerFlags = useMemo(
    () => brandProbes.filter((p) => p.humanReview?.verdict === "incorrect_info"),
    [brandProbes]
  );

  const stats = useMemo(() => {
    const published = brandArticles.filter((a) => Boolean(a.publishedUrl));
    const verified = brandArticles.filter((a) => a.verification?.evidence);
    const cited = brandArticles.filter(confirmedCitation);
    return {
      totalArticles: brandArticles.length,
      publishedCount: published.length,
      verifiedCount: verified.length,
      winCount: cited.length,
    };
  }, [brandArticles]);

  const handleVerifyArticle = async (art: GeoArticle, setup: ReturnType<typeof retestSetup>) => {
    const { targets: targetEngines, samples, issue } = setup;
    if (!brand || verifyingId || running.current) return;
    if (issue && !confirm(issue + "。仅作本轮观察，预计调用 " + targetEngines.length * samples + " 次，仍要继续吗？")) return;
    const scheduled = manager.data?.plans.find(p => p.state === "active" && matchesPlan(art, p));
    if (scheduled?.runs.some(r => r.state === "pending" && r.due <= Date.now()) &&
        !confirm("本篇有已到期的服务器任务。手动复测会额外调用模型，不会取消自动复测。继续吗？")) return;
    running.current = true;
    setVerifyingId(art.id);
    setErrorMsg(null);
    try {
      if (art.publishedUrl && !pageKey(art.publishedUrl)) throw new Error("请先修正发布链接");
      if (targetEngines.length === 0) {
        throw new Error("请在模型配置中接入并启用至少一个实测引擎。");
      }

      const source = prompts.find(p => p.brandId === brand.id && p.text === art.targetPrompt);
      const question: MonitorPrompt = {
        id: "verify-" + art.id, brandId: brand.id, text: art.targetPrompt, intent: "品类推荐",
        tier: source?.tier, questionKind: source?.questionKind, enabled: true, createdAt: new Date().toISOString(),
      };
      const { response: res, data } = await fetchBrandUsage(brand.id, "/api/geo/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          prompts: [question],
          engines: targetEngines,
          samplesPerPrompt: samples,
          mode: "live",
        }),
      });
      if (!res.ok || !Array.isArray(data.results)) {
        throw new Error(data.error || "定向复测请求失败");
      }

      const newResults = data.results as ProbeResult[];
      if (!newResults.length) {
        const failed = completeRun(brand, [question], targetEngines, samples, data);
        await addProbeResults([], failed.run);
        throw new Error(data.errors?.[0]?.message || "本轮未取得实测回答，请重试。");
      }
      const verification = verifyArticle(art, brandProbes, newResults, data.errors?.length ?? 0);
      await recordArticleVerification(art.id, verification, newResults);
      setNow(Date.now());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "复测验证失败");
    } finally {
      running.current = false;
      setVerifyingId(null);
    }
  };

  if (!brand) return <GeoShell><ServerRetests manager={manager} /></GeoShell>;

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
            报告与效果验证
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-3)]">
            将页面引用与排名变化分开核验，逐条查看模型原话。仅同条件的实测可以比较。
          </p>
        </div>
        <ImpactPanel key={brand.id} brand={brand} />
        <ClientReportLink key={"share-" + brand.id} brandId={brand.id} />
        <MarketingReportCenter />
        <QuestionStability key={"stability-" + brand.id} brandId={brand.id} samples={apiRounds} />
        <ConsumerStability key={"consumer-stability-" + brand.id} brand={brand} samples={probes} />
        <RetentionPanel now={now}/>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">累计 GEO 稿件</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--ink-1)] tabular-nums">
              {stats.totalArticles}
            </div>
          </div>
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">已发布并回填链接</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--accent)] tabular-nums">
              {stats.publishedCount}
            </div>
          </div>
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">已有新版复测记录</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--ink-1)] tabular-nums">
              {stats.verifiedCount}
            </div>
          </div>
          <div className="fg-card p-4">
            <div className="text-xs text-[var(--ink-3)]">最新复测有同页引用</div>
            <div className="mt-1.5 font-mono text-2xl font-medium text-[var(--up)] tabular-nums">
              {stats.winCount}
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-[var(--down)]/25 bg-[var(--down-soft)] px-4 py-2.5 text-xs text-[var(--down)]">
            {errorMsg}
          </div>
        )}

        {/* Protocol Comparability Guard + Human-Verified Error Queue */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <section className="fg-card p-5 text-xs lg:col-span-7">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium text-[var(--ink-1)]">
                <ShieldCheck className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.5} />
                <span>最近两轮有回答的整批对比</span>
              </div>
              {roundComparison.ready && (
                <span
                  className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                    roundComparison.comparable
                      ? "bg-[var(--up-soft)] text-[var(--up)]"
                      : "bg-[var(--warn-soft)] text-[var(--warn)]"
                  }`}
                >
                  {roundComparison.comparable ? "两轮条件一致 · 可对比" : "评测条件已变化 · 谨慎对比"}
                </span>
              )}
            </div>
            {!roundComparison.ready ? (
              <p className="mt-2 text-[var(--ink-3)]">
                当前记录了 {roundComparison.roundCount} 轮有轮次编号的实测。在「探测与监测题库」以相同问句、引擎与抽样次数完成第 2 轮探测后，系统将自动校核可比性并给出严格的变化结论。
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-[var(--ink-2)] tabular-nums">
                  <span>
                    基准轮：{roundComparison.before.mentionRate}%（{roundComparison.before.samples} 样本 · 指纹{" "}
                    {roundComparison.before.protocolHash.slice(0, 8)}）
                  </span>
                  <span>→</span>
                  <span>
                    最新轮：{roundComparison.after.mentionRate}%（{roundComparison.after.samples} 样本 · 指纹{" "}
                    {roundComparison.after.protocolHash.slice(0, 8)}）
                  </span>
                  {roundComparison.comparable && <span
                    className={`font-semibold ${
                      roundComparison.delta > 0
                        ? "text-[var(--up)]"
                        : roundComparison.delta < 0
                          ? "text-[var(--down)]"
                          : "text-[var(--ink-1)]"
                    }`}
                  >
                    {roundComparison.delta >= 0 ? `+${roundComparison.delta} 个百分点` : `${roundComparison.delta} 个百分点`}
                  </span>}
                </div>
                <p className="text-[11px] text-[var(--ink-3)]">
                  {roundComparison.comparable
                    ? "两轮问句、品牌口径、启用模型与联网条件完全一致（仍需注意模型服务端更新与随机波动，单轮变动不构成因果证明）。"
                    : roundComparison.issue + "。请保持相同配置，完成两轮完整实测。"}
                </p>
              </div>
            )}
          </section>

          <section className="fg-card p-5 text-xs lg:col-span-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium text-[var(--ink-1)]">
                <AlertTriangle className="h-4 w-4 text-[var(--down)]" strokeWidth={1.5} />
                <span>人工核验发现的 AI 信息错误（{incorrectAnswerFlags.length}）</span>
              </div>
              <Link href="/probes" className="text-[11px] text-[var(--accent)] hover:underline">
                去核验原话 →
              </Link>
            </div>
            {incorrectAnswerFlags.length === 0 ? (
              <p className="mt-2 text-[var(--ink-3)]">
                暂无标记为「推荐信息有误」的回答。点开任意探测结果抽屉即可做 5 态人工核验，优先纠偏 AI 幻觉。
              </p>
            ) : (
              <div className="mt-2.5 space-y-2">
                {incorrectAnswerFlags.slice(0, 3).map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-[var(--down)]/25 bg-[var(--down-soft)] px-3 py-2 text-[11px]"
                  >
                    <div className="font-medium text-[var(--down)]">
                      {item.engineName} · {item.promptText}
                    </div>
                    <div className="mt-0.5 text-[var(--down)]">
                      核验备注：{item.humanReview?.note || "已标为信息有误，请补充事实卡并定向发稿纠偏"}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <ServerRetests key={brand.id} manager={manager} />

        {/* Per-Article Citation Verification Table */}
        <section className="fg-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-[var(--ink-1)]">
                稿件发布效果验证台（一键定向复测目标问句）
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                只有服务商返回的引用链接匹配登记页面，才算同页引用。单纯位次提升或同域链接均单列。
              </p>
            </div>
            <Link href="/content" className="text-xs text-[var(--accent)] hover:underline">
              前往稿件工坊回填链接 →
            </Link>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
            <label><input type="checkbox" checked={custom} onChange={e => setCustom(e.target.checked)} /> 手动调整复测配置</label>
            {!custom && <span>默认逐稿沿用登记前的模型、检索设置与抽样次数。实际模型和联网状态在回答返回后复核。</span>}
            {custom && <><label>每题抽样 <select className="rounded border border-[var(--border)] p-1" value={samples} onChange={e=>setSamples(Number(e.target.value))}>
              {[1,3,5].map(n=><option key={n} value={n}>{n} 次</option>)}
            </select></label>
            {configured.length>3 && <label><input type="checkbox" checked={allTargets} onChange={e=>setAllTargets(e.target.checked)} /> 使用全部目标（默认前 3 个）</label>}
            <span>每篇 {targetEngines.length*samples} 个样本 · 请核对每篇的可比性</span></>}
            <span className="text-[var(--warn)]">{brandArticles.filter(a=>checkpoints(a,now).some(c=>c.due)).length} 篇到期</span>
          </div>
          <div className="mt-4 space-y-3">
            {brandArticles.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--ink-3)]">
                暂无 GEO 稿件，请先在「稿件工坊」生成并发布
              </div>
            ) : (
              brandArticles.map((art) => {

                const setup = retestSetup(brand, art, brandProbes, configured, custom ? {targets: targetEngines, samples} : undefined);
                const count = setup.targets.length * setup.samples;
                const units = hostedSamples(setup.targets, 1, setup.samples);
                const supplemental = checkpoints(art,now).some(c => c.attempted && c.due);
                const orders = mediaOrders.filter(o=>o.articleId===art.id && o.brandId===brand.id && o.status!=="pending");
                return (
                  <div
                    key={art.id} id={"article-"+art.id}
                    className="scroll-mt-8 target:ring-2 target:ring-[var(--accent)] rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent)]">
                            {art.platform}
                          </span>
                          <span className="font-medium text-[var(--ink-1)]">{art.title}</span>
                        </div>
                        <div className="mt-1 text-[var(--ink-3)]">目标问句：{art.targetPrompt}</div>
                        {orders.length>0 && <p className="mt-1 text-[var(--ink-3)]">关联媒体预算 ¥{orders.reduce((sum,o)=>sum+o.priceYuan,0).toFixed(2)} · {orders.length} 笔已提交订单</p>}
                        {art.publishedUrl ? (
                          <div className="mt-1 flex items-center gap-1 font-mono text-[11px] text-[var(--accent)]">
                            <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                            <span className="truncate">{art.publishedUrl}</span>
                          </div>
                        ) : (
                          <div className="mt-1 text-[11px] text-[var(--warn)]">
                            尚未回填发布链接（仍可先预复测目标问句）
                          </div>
                        )}
                      </div>

                      <button
                        onClick={() => handleVerifyArticle(art, setup)}
                        disabled={!count || Boolean(verifyingId) || manager.data?.plans.some(p => matchesPlan(art, p) && p.runs.some(r => r.state === "running"))}
                        className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
                      >
                        {verifyingId === art.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                        )}
                        <span>{verifyingId === art.id ? "定向复测中" : setup.issue ? "仅观察本轮" : supplemental ? "补做可比复测" : "按当前条件复测"}</span>
                      </button>
                    </div>

                    <div className="mt-2 space-y-1 leading-5 text-[var(--ink-2)]">
                      <p>{setup.roundId && "基线 " + setup.roundId + " · "}{setup.targets.map(t => t.model + (t.retrievalMode === "web" ? "（联网）" : "")).join("、")} · 每题 {setup.samples} 次 · 共 {count} 个样本</p>
                      {count > 0 && <p>手动复测预扣 {units * creditCosts.probePerCall} 点，按平台密钥成功样本结算，失败退回。自有密钥按服务商规则结算。</p>}
                      {setup.issue && <p className="text-[var(--warn)]">{setup.issue}。本次无法按原条件验收，可先调整配置。</p>}
                    </div>
                    <VerificationEvidence brand={brand} article={art} probes={brandProbes} now={now} />
                    <PlanToggle brand={brand} article={art} targets={setup.targets}
                      samples={setup.samples} manager={manager} now={now} busyManual={Boolean(verifyingId)}
                      onManual={() => {
                        if (running.current) return false;
                        void handleVerifyArticle(art, setup);
                        return true;
                      }} />
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* 9-Chapter Canonical GEO Workflow Map */}
        <section className="fg-card p-5">
          <div>
            <h2 className="text-sm font-medium text-[var(--ink-1)]">
              标准 GEO 9 步操作闭环与月度四步循环
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">
              完整复刻企业级 GEO 运营工作流，点击任意章节直达对应工作台
            </p>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {NINE_STEP_SOP.map((step) => (
              <Link
                key={step.num}
                href={step.href}
                className="group rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4 transition-colors duration-150 hover:border-[var(--accent)]/40 hover:bg-white"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[var(--accent)]">
                    {step.num}
                  </span>
                  <span className="text-xs font-medium text-[var(--ink-1)] group-hover:text-[var(--accent)]">
                    {step.title}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-3)]">{step.desc}</p>
              </Link>
            ))}
          </div>
        </section>


        {/* Live AI Referral Visitor Attribution & Analytics Dashboard */}
        <div id="referral-outcomes"><AiReferralAnalyticsCard /></div>
      </div>
    </GeoShell>
  );
}
