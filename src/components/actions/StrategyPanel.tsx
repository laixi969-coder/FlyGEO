"use client";
import type { learnChannels } from "@/lib/geo/strategy";
import type { RetestManager } from "@/lib/geo/retestClient";

export function StrategyPanel({
  manager,
  model,
  supported,
}: {
  manager: RetestManager;
  model: ReturnType<typeof learnChannels>;
  supported: number;
}) {
  const { data, refresh, busy, error } = manager;
  const btn = "font-medium text-[var(--accent)] disabled:opacity-40";
  const pages = model.reduce((total, g) => total + g.rows.length, 0);
  return (
    <section className="mt-4 space-y-2 leading-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="mr-auto text-sm font-medium">
          GEO 策略 Agent · {error ? "暂用规则" : !data ? "同步中" : data.policy.enabled ? "学习中" : "学习已关闭"}
        </h3>
        {data && (
          <>
            <button
              className={btn}
              disabled={busy}
              onClick={() => void refresh({ action: data.policy.enabled ? "disable" : "enable" })}
            >
              {data.policy.enabled ? "关闭学习" : "启用学习"}
            </button>
            <button
              className={btn}
              disabled={busy}
              onClick={() => {
                if (confirm("仅使用此刻以后的复测重新学习？历史记录和已有排期将保留。"))
                  void refresh({ action: "reset" });
              }}
            >
              重置学习
            </button>
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <p className="text-[var(--ink-2)]">
          {data.policy.enabled && !error
            ? "已从 " +
              pages +
              " 个不同发布页学习，支持 " +
              supported +
              " 条渠道建议。每个阶段的同一渠道至少需要 2 页有效证据。"
            : "沿用原有规则。复测照常记录，重新开启后可使用保留的历史。"}
          {data.policy.since > 0 && " 仅采纳 " + new Date(data.policy.since).toLocaleString() + " 之后的记录。"}
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-[var(--accent)]">查看学习依据与渠道得分</summary>
        <p className="my-2 text-[var(--ink-2)]">
          汇总本机手动和服务器复测，每页只取最近一次有效结果。旧版未区分推荐和列表序号的反馈不参与学习。出现负面回答或人工否决时，该轮不加分。服务商同页引用计 1 分，伴随下降时计 0.25
          分。未获引用时按同条件提及率变化、再按位次变化计 ±0.65 分，持平计 0 分。得分 = 总分 ÷（页数 + 2），得分至少 0.2
          且领先原渠道至少 0.2 才更换。仅供选题和渠道试验，不代表因果关系，不自动发布。
        </p>
        {model.map((m) => (
          <details key={m.stage + m.channel} className="border-t border-[var(--border)] py-2">
            <summary className="cursor-pointer">
              {m.stage} · {m.channel} · {m.rows.length} 页 · 得分 {m.score.toFixed(2)}
              {m.rows.length < 2 && " · 样本不足"}
            </summary>
            {m.rows.map((r) => (
              <p key={r.page} className="mt-1 break-all text-[var(--ink-2)]">
                {new Date(r.at).toLocaleDateString()} · {r.cited ? "同页引用" : "无同页引用"} ·{" "}
                {r.delta === null ? "基线不可比" : "提及率变化 " + r.delta + " 个百分点"}
                {r.rankDelta !== null && " · 推荐位次变化 " + r.rankDelta}{r.adverse && " · 有样本缺少有效推荐，不加分"} · {r.value} 分 · {r.page}
              </p>
            ))}
          </details>
        ))}
      </details>
    </section>
  );
}
