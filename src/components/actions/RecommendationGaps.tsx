"use client";

import Link from "next/link";
import {matchesQuestion} from "@/lib/geo/questionProgress";
import { useMemo, useState,useEffect } from "react";
import { useRouter } from "next/navigation";
import { diagnoseQuestions, stages } from "@/lib/geo/opportunities";
import { actionProgress, checkpoints } from "@/lib/geo/verification";
import { useRetests } from "@/lib/geo/retestClient";
import { applyLearning, learnChannels } from "@/lib/geo/strategy";
import { StrategyPanel } from "./StrategyPanel";
import { RivalEvidence } from "@/components/competitors/RivalEvidence";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandProfile } from "@/types/geo";

export function RecommendationGaps({ brand }: { brand: BrandProfile }) {
  const { prompts, probes, questionSources, actionItems, addActionItem, articles } = useGeoStore();
  const router = useRouter();
  const [scope, setScope] = useState("全部");
  const [stage, setStage] = useState("全部阶段");
  const [limit, setLimit] = useState(10);
  const manager = useRetests(brand.id);
  const model = useMemo(() => manager.data && !manager.error && brand.id !== DEMO_BRAND_ID
    ? learnChannels(brand.id, articles, manager.data.signals, manager.data.policy) : [],
    [brand.id, articles, manager.data, manager.error]);
  const diagnostics = useMemo(() => applyLearning(diagnoseQuestions(brand, prompts, probes, questionSources), model),
    [brand, prompts, probes, questionSources, model]);
  const needs = diagnostics.filter((d) => d.issues.length);
  const open = actionItems.filter(a => a.brandId === brand.id && actionProgress(a, articles) !== "verified");
  const available = needs.filter(
    (d) => !open.some((a) => matchesQuestion(a,brand.id,d.prompt.id,d.prompt.text)),
  );
  const plan = available.slice(0, 5);
  const due = articles.filter((a) => a.brandId === brand.id && checkpoints(a, Date.now()).some((c) => c.due));
  const natural = diagnostics.filter((d) => d.natural);
  const total = natural.reduce((n, d) => n + d.samples.length, 0);
  const hits = natural.reduce((n, d) => n + d.hits, 0);
  const [focus, setFocus] = useState("");
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setFocus(params.get("prompt") || "");
    if (params.get("scope") === "rivals") setScope("竞品获荐");
  }, []);
  useEffect(() => {
    if (focus) document.getElementById("question-" + focus)?.scrollIntoView({ block: "center" });
  }, [focus]);
  const selected = diagnostics.filter(
    (d) =>
      d.prompt.id === focus ||
      ((stage === "全部阶段" || stage === d.stage) &&
        (scope === "待测"
          ? !d.samples.length
          : d.issues.length &&
            (scope === "全部" ||
              (scope === "自然发现" && d.natural) ||
              (scope === "提及未推荐" && d.labels.includes("提及未推荐")) ||
              (scope === "竞品获荐" && d.rivalGaps.length > 0) ||
              (scope === "原话有顾虑" && d.references.length && d.signals.concern) ||
              (scope === "有选择条件" && d.references.length && d.signals.criterion) ||
              (scope === "事实纠偏" && d.labels.some((l) => l === "人工核验有误" || l === "数字待核"))))),
  );
  selected.sort((a, b) => Number(b.prompt.id === focus) - Number(a.prompt.id === focus));
  const themes = new Map<string, number>();
  for (const d of needs) for (const g of d.gaps) if (!g.fact) themes.set(g.topic, (themes.get(g.topic) ?? 0) + 1);
  const isDemo = diagnostics.some(d => d.samples.some(row => row.providerMode === "demo"));
  return (
    <section className="fg-card p-6 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-[var(--ink-1)]">
            推荐缺口诊断 {isDemo && <span className="text-[var(--warn)]">· 演示样本</span>}
          </h2>
          <p className="mt-1 text-[13.5px] text-[var(--ink-3)]">
            API 按模型和问句取最新批次，官网和应用按会话计数。仅看启用题，未点名且非产品归属题单列为自然发现。
          </p>
        </div>
        <Link className="text-[13.5px] font-medium text-[var(--accent)] hover:underline" href="/sources">
          追踪竞品信源 →
        </Link>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-4 border-y border-[var(--border)] py-4 sm:grid-cols-4">
        {[
          ["自然发现提及率", total ? Math.round((hits * 100) / total) + "% · " + hits + "/" + total : "待测"],
          ["有缺口的问句", needs.length + " / " + diagnostics.length],
          ["有原话依据的题目", diagnostics.filter((d) => d.references.length).length + " 题"],
          ["到期复测", due.length + " 篇"],
        ].map(([label, value]) => (
          <div key={label}>
            <p className="text-[13px] text-[var(--ink-3)]">{label}</p>
            <div className="mt-1 text-xl font-semibold text-[var(--ink-1)] tabular-nums">{value}</div>
          </div>
        ))}
      </div>
      {brand.id !== DEMO_BRAND_ID && <StrategyPanel manager={manager} model={model}
        supported={needs.filter(d => d.chosen).length} />}
      <div className="my-5 rounded-xl bg-[var(--panel-2)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-[var(--ink-1)]">{plan.length?"本周建议 · "+plan.length+" 项可加入排期":needs.length?"本周行动已排期":"本周暂无新增建议"}</h3>
          {plan.length>0&&<button
            className="text-[13.5px] font-medium text-[var(--accent)] hover:underline disabled:opacity-40"
            onClick={() => plan.forEach((d) => addActionItem(d.action))}
          >
            加入本周建议（{plan.length}）
          </button>}
        </div>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--ink-2)]">
          {plan.length
            ? "优先处理风险与自然发现问题。同等条件下参考复测表现、原话来源和弱势样本，最多列出 5 项。"
            : needs.length
              ? "现有缺口均已排期，请推进稿件或复测。"
              : "暂无可排期的缺口，可补充真实问句和实测。"}
        </p>
        <Link href="/probes#user-questions" className="mt-1 inline-block text-[var(--accent)]">
          查看尚未启用的用户原话 →
        </Link>
        {plan.length > 0 && (
          <ol className="mt-2 list-inside list-decimal space-y-1 break-words">
            {plan.map((d) => (
              <li key={d.prompt.id}>
                {d.prompt.text} <span className="text-[var(--ink-3)]">{d.labels.join(" / ")} · {d.action.recommendedChannel}{d.chosen && "（复测支持）"}</span>
              </li>
            ))}
          </ol>
        )}
        {!!themes.size && (
          <p className="mt-3 leading-5">
            知识库待补线索 ·{" "}
            {[...themes]
              .sort((a, b) => b[1] - a[1])
              .map(([t, n]) => t + " " + n + " 题")
              .join("　")}
          </p>
        )}
        {!!due.length && (
          <Link href="/effect" className="mt-2 block text-[var(--accent)]">
            有 {due.length} 篇稿件到期，前往复测 →
          </Link>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {["全部", "自然发现", "竞品获荐", "提及未推荐", "原话有顾虑", "有选择条件", "事实纠偏", "待测"].map((x) => (
          <button
            key={x}
            aria-pressed={scope === x}
            onClick={() => {
              setFocus("");setScope(x);
              setLimit(10);
            }}
            className="rounded px-2.5 py-1.5 text-[var(--ink-2)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)]"
          >
            {x === "全部" ? "全部缺口" : x}
          </button>
        ))}
        <select
          className="ml-auto rounded border border-[var(--border)] p-1.5"
          aria-label="决策阶段"
          value={stage}
          onChange={(e) => {
            setFocus("");setStage(e.target.value);
            setLimit(10);
          }}
        >
          {["全部阶段", ...stages].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      {selected.length === 0 && (
        <p className="py-8 text-center text-[var(--ink-3)]">
          当前筛选没有匹配项。
          <Link href="/probes" className="text-[var(--accent)]">
            补充真实问句与实测 →
          </Link>
        </p>
      )}
      <div className="mt-2 divide-y divide-[var(--border)]">
        {selected.slice(0, limit).map((d) => {
          const existing = open.find((a) => matchesQuestion(a,brand.id,d.prompt.id,d.prompt.text));
          const previous = actionItems.some(a => matchesQuestion(a, brand.id, d.prompt.id, d.prompt.text));
          return (
            <div id={"question-"+d.prompt.id} key={d.prompt.id} className="space-y-2 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="break-words text-sm font-medium">
                  {d.samples.length > 0 && <span className="mr-2 text-[var(--accent)]">{d.action.priority}</span>}
                  {d.prompt.text}
                </h3>
                {!d.samples.length ? (
                  <Link href="/probes" className="text-[var(--accent)]">
                    前往探测 →
                  </Link>
                ) : (
                  <div className="flex items-center gap-3">
                    <button
                      className="text-[var(--ink-2)] disabled:opacity-50"
                      disabled={!!existing}
                      onClick={() => addActionItem(d.action)}
                    >
                      {existing ? "已排期" : previous ? "重新排期" : "+ 加入排期"}
                    </button>
                    <button
                      className="rounded-lg bg-[var(--accent)] px-3 py-2 text-white"
                      onClick={() => {
                        const a = existing ?? addActionItem(d.action);
                        router.push("/content?action=" + encodeURIComponent(a.id));
                      }}
                    >
                      去写稿 →
                    </button>
                  </div>
                )}
              </div>
              <p className="text-[var(--ink-3)]">
                {d.decision ?? d.stage} · {d.natural ? "自然发现" : "点名或产品题"} ·{" "}
                {d.samples.length ? "提及 " + d.hits + "/" + d.samples.length : "待测"} · 原话来源{" "}
                {d.references.length} 个
              </p>
              {(d.signals.need || d.signals.concern || d.signals.criterion) && (
                <div className="space-y-1 break-words border-l-2 border-[var(--border)] pl-3 text-[var(--ink-2)]">
                  <p className="text-xs text-[var(--ink-3)]">
                    {d.references.length ? "原话摘录 · 请核对语境" : "问法线索 · 未取得对应原话，待验证"}
                  </p>
                  {d.signals.need && <p>需求 · {d.signals.need}</p>}
                  {d.signals.concern && <p>顾虑 · {d.signals.concern}</p>}
                  {d.signals.criterion && <p>选择条件 · {d.signals.criterion}</p>}
                </div>
              )}
              {!!d.references.length && <details>
                <summary className="cursor-pointer text-xs text-[var(--accent)]">核对原话来源与日期</summary>
                {d.references.map(s => <p key={s.id} className="break-all text-xs">{s.observedOn} · {s.channel} · {s.reference}</p>)}
              </details>}
              {!!d.samples.length && (
                <>
                  <p className="leading-5">
                    {d.action.reason} 建议渠道 · {d.action.recommendedChannel}
                  </p>
                  <details open={d.prompt.id===focus} className="leading-5">
                    <summary className="cursor-pointer text-[var(--accent)]">
                      查看 {d.issues.length} 条弱势回答与知识库对照
                    </summary>
                    <p className="mt-2 text-[var(--ink-3)]">
                      以下按问句和竞品所在语句匹配主题，只提供排查方向，无法确认模型推荐原因。
                    </p>
                    {!!d.rivalGaps.length && <div className="my-3 space-y-4">
                      <p>竞品获荐与本品信源对照 · 同答链接需核对页面内容后才能作证。</p>
                      {d.rivalGaps.map(item => <RivalEvidence key={JSON.stringify([item.row.id,item.name])} item={item} />)}
                    </div>}
                    {d.reference && (
                      <p>
                        渠道参考 · {new URL(d.reference.key).hostname} ·{" "}
                        {d.reference.providers ? "服务商引用" : "普通链接"}，请先核实相关性。
                      </p>
                    )}
                    {d.gaps.map((g) => (
                      <div className="mt-2 break-words" key={g.topic}>
                        <b>{g.topic}</b> · {g.advice}
                        <p className="text-[var(--ink-2)]">
                          {g.fact ? "档案线索 · " + g.fact : "档案未检出相关表述，需人工核实"}
                        </p>
                      </div>
                    ))}
                    {d.issues.map(({ row: r, quotes, conflicts, reason }) => (
                      <div key={r.id} className="mt-3 break-words bg-[var(--panel-2)] p-3">
                        <p className="font-medium">
                          {r.engineName} · {r.model} ·{" "}
                          {r.observationChannel === "official_app" ? "官方应用" : r.observationChannel === "official_web"
                            ? "官网"
                            : r.providerMode === "demo"
                              ? "演示"
                              : r.observationChannel === "api" ? "API" : "历史渠道未知"}{" "}
                          · {new Date(r.createdAt).toLocaleString()} · {reason}
                        </p>
                        <Link href={"/probes#answer-" + encodeURIComponent(r.id)} className="text-[var(--accent)]">
                          核验这条原话 →
                        </Link>
                        {r.humanReview?.note && <p>核验意见 · {r.humanReview.note}</p>}
                        {conflicts.map((c, i) => (
                          <p className="text-[var(--warn)]" key={i}>
                            {c}
                          </p>
                        ))}
                        {quotes.map((q, i) => (
                          <p key={i}>竞品原句 · {q}</p>
                        ))}
                        <details>
                          <summary className="cursor-pointer">原始回答</summary>
                          <p className="whitespace-pre-wrap">{r.answerText}</p>
                        </details>
                      </div>
                    ))}
                    <div className="mt-3 flex gap-4 text-[var(--accent)]">
                      <Link href="/library">核对品牌事实 →</Link>
                      <Link href={"/sources?prompt=" + encodeURIComponent(d.prompt.id)}>追踪该题信源 →</Link>
                    </div>
                  </details>
                </>
              )}
            </div>
          );
        })}
      </div>
      {limit < selected.length && (
        <button className="text-[var(--accent)]" onClick={() => setLimit(limit + 10)}>
          显示更多（剩余 {selected.length - limit} 题）
        </button>
      )}
    </section>
  );
}
