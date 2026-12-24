"use client";
import { useGeoStore } from "@/store/useGeoStore";
import type { ProbeRun } from "@/lib/geo/probeRuns";

export function ProbeHistory({
  brandId,
  busy,
  retry,
}: {
  brandId: string;
  busy: boolean;
  retry: (r: ProbeRun) => void;
}) {
  const runs = useGeoStore((s) => s.probeRuns).filter((r) => r.brandId === brandId);
  const quick = useGeoStore((s) => s.prompts).filter(
    (p) => p.brandId === brandId && (p.quickCheck?.length || p.origin === "quick-check"),
  );
  const pending = runs.reduce((n, r) => n + r.failed.length, 0);
  return (
    <>
      {!!quick.length && (
        <details className="fg-card p-4 text-sm">
          <summary className="cursor-pointer font-medium">
            访客快检 · {quick.length} 题 · 独立于正式监测
          </summary>
          <p className="mt-2">
            可在
            <a href="/settings/api" className="underline">
              模型设置
            </a>
            接入自己的密钥，或在下方国内平台覆盖中补录官网原文。快检使用单独的提示词，未计入基线。
          </p>
          {quick.map((p) => (
            <div key={p.id} className="mt-3 break-words">
              <strong>{p.text}</strong>
              {p.quickCheck?.map((a, i) => (
                <details key={i}>
                  <summary>
                    {a.engine} · {a.model} · {new Date(a.at).toLocaleString()} · {a.verdict}
                  </summary>
                  <p className="whitespace-pre-wrap py-2">{a.text}</p>
                </details>
              ))}
            </div>
          ))}
        </details>
      )}
      {!!runs.length && (
        <details className="fg-card p-4 text-sm">
          <summary className="cursor-pointer font-medium">
            常规实测记录 · {runs.length} 轮 · {pending ? pending + " 个失败样本待补" : "无待补样本"}
          </summary>
          <div className="max-h-96 overflow-auto">
            {runs.map((r) => {
              const planned = r.prompts.length * r.targets.length * r.repeats;
              return (
                <div key={r.id} className="mt-3 border-t border-[var(--border)] pt-3">
                  <p>
                    {new Date(r.at).toLocaleString()} · {r.prompts.length} 题 × {r.targets.length} 模型 ×{" "}
                    {r.repeats} 次 · 成功 {planned - r.failed.length}/{planned}
                  </p>
                  {r.attempts.some((a) => a.separate) && (
                    <p className="text-[var(--warn)]">完成量含发布后补测，不代表可比基线已齐。</p>
                  )}
                  <details>
                    <summary className="cursor-pointer text-[var(--ink-2)]">条件与重试记录</summary>
                    <p>
                      {r.targets.map((t) => t.model + " / " + (t.retrievalMode || "默认检索设置")).join("、")}
                    </p>
                    {r.attempts.map((a) => (
                      <p key={a.roundId}>
                        {new Date(a.at).toLocaleString()} · {a.roundId} · 计划 {a.scheduled}，失败 {a.failed}
                        {a.separate ? " · 跨发布补测，相关回答已另存，未补入发布前基线" : ""}
                      </p>
                    ))}
                  </details>
                  {r.failed.map(({ slot, reason }) => (
                    <p key={slot} className="mt-1 break-words">
                      {r.prompts[Math.floor(slot / r.repeats / r.targets.length)]?.text} ·{" "}
                      {r.targets[Math.floor(slot / r.repeats) % r.targets.length]?.model}
                      {" · 第 "}
                      {(slot % r.repeats) + 1} 次 · {reason}
                    </p>
                  ))}
                  {!!r.failed.length && (
                    <button
                      className="fg-btn-secondary mt-2 px-3 py-2"
                      disabled={busy}
                      onClick={() => retry(r)}
                    >
                      只补这 {r.failed.length} 个失败样本
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </>
  );
}
