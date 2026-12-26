"use client";
import { CheckpointWatch } from "./CheckpointWatch";
import { useState } from "react";
import { DEFAULT_TEXT_ENGINES, type ProbeTarget } from "@/data/engines";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { fetchResult, matchesPlan, type RetestManager } from "@/lib/geo/retestClient";
import { preflight, scheduleInput, type RetestResult } from "@/lib/geo/retests";
import { checkpoints, pageKey } from "@/lib/geo/verification";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandProfile, GeoArticle } from "@/types/geo";

const states = {
  active: "运行中",
  paused: "已暂停",
  cancelled: "已停止",
  finished: "已结束",
  pending: "待执行",
  running: "执行中",
  success: "成功",
  failed: "失败",
  unknown: "待核对",
  partial: "部分成功",
  missed: "已错过",
};
const btn =
  "rounded border border-[var(--border-strong)] px-3 py-1.5 font-medium disabled:opacity-40 hover:text-[var(--accent)]";
export function ServerRetests({ manager }: { manager: RetestManager }) {
  const { data, error, refresh, busy } = manager;
  const [record, setRecord] = useState<RetestResult>();
  const [notice, setNotice] = useState("");
  return (
    <section className="fg-card space-y-3 p-5 text-xs" id="server-retests">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-medium">服务器自动复测</h2>
        <button className={btn} disabled={busy} onClick={() => void refresh()}>
          同步记录
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[var(--down)]">
          {error}
        </p>
      )}
      {data && (
        <>
          <p className="leading-5 text-[var(--ink-2)]">
            {data.enabled ? "关页后由产品服务器执行。可在下方稿件逐篇开启。" : "服务器调度已停用。"}{" "}
            当前账户今日已预留 {data.consumed} / {data.dailyLimit} 个样本，UTC
            零点重置。暂停或停止不撤回已发出的请求。
          </p>
          {data.plans.length > 0 && (
            <p className="text-[var(--ink-3)]">显示本品牌历史和本账户所有未完成计划。其他设备也可暂停或停止。</p>
          )}
          {data.plans.map((p) => (
            <div key={p.id} className="border-t border-[var(--border)] pt-3 leading-5">
              <div className="flex flex-wrap items-center gap-2">
                <b>
                  {p.name} · {p.title}
                </b>
                <span className="text-[var(--accent)]">{states[p.state]}</span>
                {["active", "paused"].includes(p.state) && (
                  <>
                    <button
                      className={btn}
                      disabled={busy}
                      onClick={() =>
                        void refresh({ action: p.state === "active" ? "pause" : "resume", plan: p.id })
                      }
                    >
                      {p.state === "active" ? "暂停" : "恢复"}
                    </button>
                    <button
                      className={btn}
                      disabled={busy}
                      onClick={() => {
                        if (confirm("永久停止这个链接版本的剩余节点？历史结果将保留。"))
                          void refresh({ action: "cancel", plan: p.id });
                      }}
                    >
                      停止计划
                    </button>
                  </>
                )}
              </div>
              <p className="break-all text-[var(--ink-3)]">
                {p.url} · {p.targets.map((t) => t.model).join(" / ")} × {p.samples} 次
              </p>
              {p.message && <p className="text-[var(--warn)]">{p.message}</p>}
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {p.runs.map((r) => (
                  <div key={r.day} className="bg-[var(--panel-2)] px-3 py-2">
                    <div>
                      第 {r.day} 天 · {states[r.state]}
                    </div>
                    <div className="text-[var(--ink-3)]">{new Date(r.due).toLocaleString()}</div>
                    <span>{r.message} </span>
                    {["success", "partial"].includes(r.state) && (
                      <button
                        className="text-[var(--accent)]"
                        onClick={async () => {
                          try {
                            setRecord(await fetchResult(p.id, r.day));
                            setNotice("");
                          } catch {
                            setNotice("原文读取失败，请重新同步");
                          }
                        }}
                      >
                        查看原文
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {notice && <div role="alert">{notice}</div>}
          {record && (
            <div className="space-y-2 border-t border-[var(--border)] pt-3">
              <button className={btn} onClick={() => setRecord(undefined)}>
                收起原文
              </button>
              <p>
                第 {record.day} 天 · {record.results[0].promptText} · {record.verification.note}
              </p>
              {record.results.map((r) => (
                <details key={r.id}>
                  <summary className="cursor-pointer text-[var(--accent)]">
                    {r.engineName} · {r.model} · {new Date(r.createdAt).toLocaleString()}
                  </summary>
                  <p className="max-h-60 overflow-auto whitespace-pre-wrap break-words">{r.answerText}</p>
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function PlanToggle({
  brand,
  article,
  targets,
  samples,
  manager,
  now,
  busyManual,
  onManual,
}: {
  busyManual: boolean;
  onManual: () => boolean;
  brand: BrandProfile;
  article: GeoArticle;
  targets: ProbeTarget[];
  samples: number;
  manager: RetestManager;
  now: number;
}) {
  const { data, busy, refresh, error } = manager;
  const { prompts, probes, envConfiguredIds } = useGeoStore();
  const [excluded, setExcluded] = useState<string[]>([]);
  if (!data || article.providerMode !== "live" || !article.linkRecordedAt || !pageKey(article.publishedUrl || ""))
    return null;
  const plan = data.plans.find((p) => matchesPlan(article, p));
  if (plan)
    return (
      <a href="#server-retests" className="mt-3 block text-[var(--accent)]">
        服务器复测 · {states[plan.state]} · 管理计划 ↑
      </a>
    );
  const slots = checkpoints(article, now).filter((c) => !c.done && !c.missed);
  if (!slots.length) return null;
  const eligible = targets.filter(
    (t) =>
      !t.probeWebSearch && envConfiguredIds.includes(t.id) &&
      DEFAULT_TEXT_ENGINES.some(
        (d) => d.id === t.id && d.availableModels.includes(t.model) && d.baseUrl === t.baseUrl,
      ),
  );
  const key = (t: ProbeTarget) => JSON.stringify([t.id, t.model]);
  const selected = eligible.filter((t) => !excluded.includes(key(t)));
  const cap = slots.length * selected.length * samples;
  const input = scheduleInput(brand, article, selected, samples, prompts, probes, now);
  const issue = preflight(brand, article.targetPrompt, input.baseline, selected, samples);
  const manualIssue = preflight(brand, article.targetPrompt, input.baseline, targets, samples);
  if (!data.enabled || !eligible.length || brand.id === DEMO_BRAND_ID)
    return (
      <>
        {brand.id !== DEMO_BRAND_ID && data.enabled && (
          <p className="mt-3 text-[var(--ink-3)]">
            服务器复测需要已配置服务端密钥的预设模型。浏览器密钥只能在当前页面使用。
          </p>
        )}
        {!error && !manualIssue && (
          <CheckpointWatch
            key={JSON.stringify([
              brand.id,
              article.id,
              article.linkRecordedAt,
              article.publishedUrl,
              article.targetPrompt,
              samples,
              targets.map((t) => [t.id, t.model, t.retrievalMode, t.probeWebSearch]),
            ])}
            article={article}
            now={now}
            busy={busyManual || busy}
            requestCount={targets.length * samples}
            onRun={onManual}
          />
        )}
      </>
    );
  return (
    <details className="mt-3 leading-5">
      <summary className="cursor-pointer font-medium text-[var(--accent)]">
        设置服务器复测 · 剩余 {slots.length} 个节点
      </summary>
      <fieldset className="mt-2 flex flex-wrap gap-x-4">
        <legend>
          选择服务器模型（受套餐限制，至多 8 个）
          {eligible.length !== targets.length && " · 已排除仅本机可用的配置"}
        </legend>
        {eligible.map((t) => (
          <label key={key(t)}>
            <input
              type="checkbox"
              checked={selected.includes(t)}
              onChange={(e) =>
                setExcluded(e.target.checked ? excluded.filter((k) => k !== key(t)) : [...excluded, key(t)])
              }
            />{" "}
            {t.model}
          </label>
        ))}
      </fieldset>
      <p className="my-2">
        第 {slots.map((c) => c.day).join("、")} 天 · {selected.length} 个模型 × {samples} 次。
        {slots[0].due ? "当前节点已到期，开启后将执行。" : ""}最多 {cap} 个付费样本，受账户日上限约束。
      </p>
      <p>服务器自动复测仅记录调用回执，不扣账户点数。服务商可能按调用收费。手动复测使用平台密钥按成功样本扣点，使用自有密钥不扣平台点数。</p>
      {issue && <p className="text-[var(--warn)]">{issue}。此配置仅作观察，无法验收原基线。</p>}
      <p>
        服务器保存品牌识别资料、问题、标题、链接、渠道、模型选择、基线统计及新回答。不会上传浏览器密钥和稿件正文。关闭页面或退出登录后继续运行。
      </p>
      <button
        disabled={busy || !selected.length || selected.length > 8}
        className={btn + " mt-2"}
        onClick={() => {
          if (issue && !confirm(issue + "。仍要授权最多 " + cap + " 个样本，仅观察本轮结果吗？")) return;
          void refresh({ action: "create", input: {...input, allowObservation: !!issue} });
        }}
      >
        {issue ? "确认仅作观察" : "确认开启服务器复测"}
      </button>
      {error && <p className="text-[var(--down)]">{error}</p>}
    </details>
  );
}
