"use client";

import { portablePrompt } from "@/lib/geo/quickCheck";

import { platformKey } from "@/lib/geo/creditQuote";
import { fetchBrandUsage } from "@/lib/geo/usageLedger";
import { useState } from "react";
import Link from "next/link";
import { DOMESTIC_PLATFORMS, domesticCoverage, domesticRoutes } from "@/lib/geo/domesticCoverage";
import { OfficialAccess } from "./OfficialAccess";
import { importWebObservations } from "@/lib/geo/webObservations";
import { useGeoStore } from "@/store/useGeoStore";
import type { ProbeTarget } from "@/data/engines";
import type { BrandProfile, DomesticPlatformId, MonitorPrompt, ProbeResult } from "@/types/geo";

interface Props {
  brand: BrandProfile;
  samples: number;
  running: boolean;
  onRunning: (value: boolean) => void;
}

export function DomesticCoveragePanel({ brand, samples, running, onRunning }: Props) {
  const { creditCosts, engines, modelCatalogs, envConfiguredIds, prompts, probes, addProbeResults } = useGeoStore();
  const questionBank = prompts.filter((p) => p.brandId === brand.id);
  const enabled = questionBank.filter((p) => p.enabled);
  const routes = domesticRoutes(engines, envConfiguredIds, modelCatalogs);
  const coverage = domesticCoverage(brand.id, enabled, probes, samples);
  const complete = coverage.filter((r) => r.full).length;
  const answeredPairs = coverage.reduce((n, r) => n + r.answeredQuestions, 0);
  const requiredPairs = coverage.reduce((n, r) => n + r.requiredQuestions, 0);
  const runnable = coverage.filter((r) => r.missing.length && routes.get(r.id)?.length);
  const maxHosted = runnable.reduce((n, row) => n + (routes.get(row.id)?.some(platformKey)
    ? enabled.filter(p => row.missing.includes(p.text.trim())).length * samples : 0), 0);
  const [progress, setProgress] = useState("");
  const [failures, setFailures] = useState<Partial<Record<DomesticPlatformId, string>>>({});
  const [platformId, setPlatformId] = useState<DomesticPlatformId | null>(null);
  const [question, setQuestion] = useState("");
  const [pendingOnly, setPendingOnly] = useState(true);
  const [answer, setAnswer] = useState("");
  const [url, setUrl] = useState("");
  const [device, setDevice] = useState("");
  const [bulk, setBulk] = useState("");
  const [feedback, setFeedback] = useState("");
  const platform = DOMESTIC_PLATFORMS.find((p) => p.id === platformId);
  const missing = coverage.find(p => p.id === platformId)?.missing || [];
  const choices = pendingOnly ? questionBank.filter(q => missing.includes(q.text.trim())) : questionBank;
  const currentQuestion = choices.some(q => q.text === question) ? question : (!answer.trim() && !url.trim() ? choices[0]?.text || "" : question);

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

  const openWeb = (id: DomesticPlatformId, firstQuestion?: string) => {
    setPlatformId(id); setPendingOnly(Boolean(firstQuestion)); setQuestion(firstQuestion || enabled[0]?.text || ""); setAnswer(""); setUrl(""); setFeedback("");
  };
  const save = async (batch: boolean) => {
    try {
      const latest = useGeoStore.getState().probes;
      if (!batch && pendingOnly && !domesticCoverage(brand.id, enabled, latest, samples).find(p => p.id === platformId)?.missing.includes(currentQuestion.trim())) {
        throw new Error("该平台已完成此题，已保留输入内容。可切换至其他待补问法。");
      }
      const input = batch ? JSON.parse(bulk) : [{ platform: platformId, question: currentQuestion, answer, sourceUrl: url, device: device || undefined, observedAt: new Date().toISOString() }];
      const saved = importWebObservations(input, brand, questionBank, latest);
      if (saved.items.length) await addProbeResults(saved.items);
      setFeedback("已保存 " + saved.items.length + " 条官网原文，跳过 " + saved.duplicates + " 条重复记录。");
      if (batch) setBulk(""); else {
        setAnswer(""); setUrl("");
        if (pendingOnly) setQuestion(domesticCoverage(brand.id, enabled, [...latest, ...saved.items], samples).find(p => p.id === platformId)?.missing[0] || "");
      }
    } catch (error) { setFeedback(error instanceof Error ? error.message : "保存失败"); }
  };

  return <section id="domestic-coverage" className="fg-card space-y-3 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-semibold text-[var(--ink-1)]">国内七家实测覆盖</h2>
        <p className="mt-1 text-xs text-[var(--ink-2)]">{complete}/7 家完成 · {coverage[0].requiredQuestions} 道启用问句 · 每题至少 {samples} 份回答</p>
        <p className="mt-1 text-xs text-[var(--ink-3)]">平台与问句组合已完成 {answeredPairs}/{requiredPairs}，待补 {requiredPairs - answeredPairs} 组。</p></div>
      <button type="button" className="fg-btn-primary px-3 py-2 text-xs disabled:opacity-45" disabled={running || !runnable.length} onClick={run}>
        {running ? "探测进行中" : "补测可用平台（" + runnable.length + " 家）"}
      </button>
    </div>
    <p className="text-xs text-[var(--ink-3)]">平台密钥按批次预扣，成功样本最多扣 {maxHosted * creditCosts.probePerCall} 点，失败退回。自带密钥不扣点，按服务商规则结算。补测复用已接入服务商目录，只重跑未达抽样要求的题。官方网页可独立取样，同一题的 API 和网页版样本分别计数。</p>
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
        <td className="px-2 py-2"><button type="button" className="whitespace-nowrap text-[var(--accent)]" onClick={() => openWeb(r.id, r.missing[0])}>录入官网原文</button>
          {r.missing.length > 0 && <OfficialAccess id={r.id} name={official.webName || official.name} home={official.home} />}</td>
      </tr>; })}</tbody></table></div>
    {progress && <p role="status" className="text-xs text-[var(--ink-2)]">{progress}</p>}
    {platform && <div className="space-y-2 rounded-lg border border-[var(--border)] p-3 text-xs">
      <div className="flex items-center justify-between"><strong>{platform.name}官网取样</strong>
        <a href={platform.home} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)]">打开官方对话 ↗</a></div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={pendingOnly} onChange={e => setPendingOnly(e.target.checked)} />只显示该平台待补原题（{missing.length}）</label>
      <label className="block">实测原题<select className="fg-input w-full" value={currentQuestion} onChange={(e) => setQuestion(e.target.value)}>
        {!choices.length && <option value="">该平台已完成全部启用问法</option>}
        {choices.map((p) => <option key={p.id} value={p.text}>{p.text}</option>)}</select></label>
      <label className="block">官方会话网址<input className="fg-input w-full" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      <label className="block">实际取样设备<select className="fg-input w-full" value={device} onChange={e => setDevice(e.target.value)}><option value="">未记录</option><option value="desktop">电脑端</option><option value="mobile">移动端</option></select></label>
      <label className="block">平台返回的完整原文<textarea className="fg-input w-full" rows={4} value={answer} onChange={(e) => setAnswer(e.target.value)} /></label>
      <button type="button" className="fg-btn-secondary px-3 py-1" disabled={!currentQuestion || !answer.trim() || !url.trim()} onClick={() => save(false)}>保存官网实测</button>
    </div>}
    <details className="text-xs"><summary className="cursor-pointer text-[var(--accent)]">批量录入官网原文</summary>
      <p className="my-2 text-[var(--ink-3)]">粘贴 JSON 数组，每条包含 platform、question、answer、sourceUrl、observedAt。平台 ID 为 doubao、glm、hunyuan、qwen、ernie、kimi、deepseek。</p>
      <textarea aria-label="官网实测 JSON" className="fg-input w-full" rows={4} value={bulk} onChange={(e) => setBulk(e.target.value)} />
      <button type="button" className="fg-btn-secondary px-3 py-1" disabled={!bulk.trim()} onClick={() => save(true)}>导入官网实测</button>
    </details>
    {feedback && <p role="status" className="text-xs text-[var(--ink-2)]">{feedback}</p>}
  </section>;
}
