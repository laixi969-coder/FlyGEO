"use client";

import { portablePrompt } from "@/lib/geo/quickCheck";

import { platformKey } from "@/lib/geo/creditQuote";
import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import { useState } from "react";
import Link from "next/link";
import { DOMESTIC_PLATFORMS, coverageTasksCsv, domesticCoverage, domesticRoutes, enabledQuestions } from "@/lib/geo/domesticCoverage";
import { downloadBlob } from "@/lib/geo/exportText";
import { OfficialAccess } from "./OfficialAccess";
import { ConsumerSampling } from "./ConsumerSampling";
import { useGeoStore } from "@/store/useGeoStore";
import type { ProbeTarget } from "@/data/engines";
import type { BrandProfile, ConsumerPlatformId, DomesticPlatformId, MonitorPrompt, ProbeResult } from "@/types/geo";

interface Props {
  brand: BrandProfile;
  samples: number;
  running: boolean;
  onRunning: (value: boolean) => void;
}

export function DomesticCoveragePanel({ brand, samples, running, onRunning }: Props) {
  const { creditCosts, engines, modelCatalogs, envConfiguredIds, prompts, probes, addProbeResults } = useGeoStore();
  const questionBank = prompts.filter((p) => p.brandId === brand.id);
  const enabled = enabledQuestions(questionBank);
  const routes = domesticRoutes(engines, envConfiguredIds, modelCatalogs);
  const coverage = domesticCoverage(brand.id, enabled, probes, samples);
  const complete = coverage.filter((r) => r.full).length;
  const answeredPairs = coverage.reduce((n, r) => n + r.answeredQuestions, 0);
  const requiredPairs = coverage.reduce((n, r) => n + r.requiredQuestions, 0);
  const runnable = coverage.filter((r) => r.missing.length && routes.get(r.id)?.length);
  const maxHosted = runnable.reduce((n, row) => n + (routes.get(row.id)?.some(platformKey)
    ? row.missing.length * samples : 0), 0);
  const [progress, setProgress] = useState("");
  const [failures, setFailures] = useState<Partial<Record<DomesticPlatformId, string>>>({});
  const [selected, select] = useState<ConsumerPlatformId>(brand.market === "global" ? "openai" : "doubao");

  const request = async (target: ProbeTarget, questions: MonitorPrompt[]) => {
    const { response, data } = await fetchBrandUsage(brand.id, "/api/geo/probe", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brand, prompts: questions.map(portablePrompt), engines: [target], mode: "live", samplesPerPrompt: samples }) });
    if (!response.ok) throw new Error(data.error || "探测请求失败");
    const results = (data.results || []) as ProbeResult[];
    if (results.length) await addProbeResults(results);
    return { results, error: String(data.errors?.[0]?.message || "") };
  };

  const run = async () => {
    if (running || !runnable.length) return;
    onRunning(true);
    setFailures({});
    let saved = 0;
    try {
      for (const row of runnable) {
        const pending = enabled.filter((p) => row.missing.includes(p.text.trim()));
        if (!pending.length) continue;
        let lastError = "";
        const denied = new Set<string>();
        for (const target of routes.get(row.id) || []) {
          if (denied.has(target.id)) continue;
          setProgress("正在补测" + row.name + " · " + target.model + "，已保存 " + saved + " 条新回答");
          try {
            // Check one real question before sending the remainder to an unproven route.
            const first = await request(target, pending.slice(0, 1));
            saved += first.results.length;
            if (!first.results.length) {
              lastError = first.error || "未取得真实回答";
              if (/401|密钥无效/.test(lastError)) { denied.add(target.id); continue; }
              if (/400|403|404|422|模型权限|未返回可见|长度限制/.test(lastError)) continue;
              break;
            }
            lastError = first.error;
            for (let i = 1; i < pending.length; i += 4) {
              const result = await request(target, pending.slice(i, i + 4));
              saved += result.results.length;
              if (result.error) lastError = result.error;
              setProgress("正在补测" + row.name + "，已保存 " + saved + " 条新回答");
            }
            break;
          } catch (error) {
            lastError = error instanceof Error ? error.message : "连接失败";
            break;
          }
        }
        if (lastError) setFailures((old) => ({ ...old, [row.id]: lastError }));
      }
      setProgress("本次已保存 " + saved + " 条 API 实测回答。");
    } finally { onRunning(false); }
  };

  return <>
    {brand.market === "domestic" && <section id="domestic-coverage" className="fg-card space-y-3 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-semibold text-[var(--ink-1)]">国内七家实测覆盖</h2>
        <p className="mt-1 text-xs text-[var(--ink-2)]">{complete}/7 家完成 · {coverage[0].requiredQuestions} 道启用问句 · 每题至少 {samples} 份回答</p>
        <p className="mt-1 text-xs text-[var(--ink-3)]">平台与问句组合已完成 {answeredPairs}/{requiredPairs}，待补 {requiredPairs - answeredPairs} 组。</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="fg-btn-secondary px-3 py-2 text-xs disabled:opacity-45" disabled={running || answeredPairs === requiredPairs}
          onClick={() => downloadBlob(coverageTasksCsv(coverage, samples), `FlyGEO-待补测清单-每题${samples}次.csv`, "text/csv;charset=utf-8")}>导出待补测清单</button>
        <button type="button" className="fg-btn-primary px-3 py-2 text-xs disabled:opacity-45" disabled={running || !runnable.length} onClick={run}>
          {running ? "探测进行中" : "补测可用平台（" + runnable.length + " 家）"}
        </button>
      </div>
    </div>
    <p className="text-xs text-[var(--ink-3)]">平台密钥按批次预扣，成功样本最多扣 {maxHosted * creditCosts.probePerCall} 点，失败退回。自带密钥不扣点，按服务商规则结算。补测使用国内预设连接的模型目录，只重跑未达抽样要求的题。自定义域名和海外聚合入口不计入七家覆盖。官方网页可独立取样，同一题的 API 和网页版样本分别计数。</p>
    <div className="overflow-x-auto"><table className="w-full text-left text-xs">
      <thead className="border-b border-[var(--border)] text-[var(--ink-3)]"><tr>{["平台", "达标题数", "已取样入口", "API 连接", "官网取样"].map((label) => <th className="whitespace-nowrap px-2 py-2" key={label}>{label}</th>)}</tr></thead>
      <tbody>{coverage.map((r, index) => { const target = routes.get(r.id)?.[0]; const official = DOMESTIC_PLATFORMS[index]; return <tr key={r.id} className="border-b border-[var(--border)]">
        <th className="px-2 py-2">{r.name}</th>
        <td className="px-2 py-2"><strong>{r.answeredQuestions}/{r.requiredQuestions}</strong> · {r.full ? "已完成" : r.apiQuestions || r.webQuestions ? "待补齐" : "未测"}
          {r.missing.length > 0 && <details className="mt-1"><summary className="cursor-pointer whitespace-nowrap text-[var(--accent)]">查看 {r.name} 待补题（{r.missing.length}）</summary>
            <ol className="mt-1 list-decimal space-y-2 pl-4">{r.missing.map((q) => <li key={q}>{q}</li>)}</ol></details>}
        </td>
        <td className="px-2 py-2">API {r.apiQuestions} 题 / 官网 {r.webQuestions} 题</td>
        <td className="break-words px-2 py-2">{target ? <span>{target.model}</span> : <Link className="text-[var(--accent)]" href={"/settings/api?provider=" + r.id}>配置 API</Link>}
          {failures[r.id] && <p role="status" className="text-[var(--down)]">{failures[r.id]}</p>}</td>
        <td className="px-2 py-2"><a className="whitespace-nowrap text-[var(--accent)]" href="#consumer-sampling" onClick={() => select(r.id)}>录入消费者原文</a>
          {r.missing.length > 0 && <OfficialAccess id={r.id} name={official.webName || official.name} home={official.home} />}</td>
      </tr>; })}</tbody></table></div>
    {progress && <p role="status" className="text-xs text-[var(--ink-2)]">{progress}</p>}
    </section>}
    <ConsumerSampling brand={brand} samples={samples} selected={selected} select={select} />
  </>;
}
