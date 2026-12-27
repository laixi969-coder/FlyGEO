"use client";
import { useState } from "react";
import { guestReasons } from "@/lib/geo/guestMonitor";
import { consumerPlatforms } from "@/lib/geo/consumerEvidence";
import type { DailyPlan } from "@/lib/geo/samplingPlan";
import { useMonitor } from "../shell/GuestMonitor";

export function MonitorControls({ daily, disabled }: { daily: DailyPlan; disabled: boolean }) {
  const { data, busy, submit, error } = useMonitor();
  const [at, time] = useState("09:00");
  const [stations, choose] = useState(["local"]);
  const [message, note] = useState("");
  if (!submit || (data?.plan && ["active", "paused"].includes(data.plan.state))) return null;
  if (data && !data.eligible) return <p className="my-2 text-xs">当前账户未开通托管采样，可导出每日计划。</p>;
  const size = stations.length * daily.questions.length * daily.platforms.length;
  return (
    <div className="my-3 space-y-2 border-y border-[var(--border)] py-3">
      <div className="flex flex-wrap items-center gap-3">
        <label>
          北京时间　
          <input type="time" value={at} onChange={(e) => time(e.target.value)} />
        </label>
        {data?.stations.map((site) => (
          <label key={site.station}>
            <input
              type="checkbox"
              checked={stations.includes(site.station)}
              onChange={(e) =>
                choose(e.target.checked ? [...stations, site.station] : stations.filter((s) => s !== site.station))
              }
            />{" "}
            {site.city ? site.city + " · " + site.station : "本机 · 地区未核实"}　{site.online ? "在线" : "离线"}
          </label>
        ))}
        <button
          className="fg-btn-primary px-3 py-2"
          disabled={busy || disabled || !at || !size || size > 2000 || !data}
          onClick={async () => {
            note("");
            try {
              await submit({ action: "create", approved: true, daily, at, stations });
            } catch (e) {
              note(e instanceof Error ? e.message : "计划保存失败。");
            }
          }}
        >
          开启托管 · 每日 {size} 项
        </button>
      </div>
      <p className="text-[var(--ink-2)]">
        开启后服务端保存所选原题和官网回答，独立访客浏览器每日自动发题。已过设定时间会立即排队。当天已有采样时，新计划从次日开始。关闭网页后仍按原计划运行，回到品牌工作台自动同步。离线期间不补往日数据。
      </p>
      {(message || size > 2000 || error) && <p role="alert">{message || error || "每天合计最多 2,000 项。"}</p>}
    </div>
  );
}

export function MonitorSummary() {
  const { data, busy, submit, changed, error, withheld } = useMonitor();
  const plan = data?.plan;
  const [message, note] = useState("");
  if (!plan) return null;
  const editable = plan.state === "active" || plan.state === "paused";
  const paused = plan.state === "paused";
  const status = {
    active: plan.todayDue > 0 && plan.today === plan.todayDue ? "今日已采齐" : "运行中",
    paused: "暂停中",
    cancelled: "已停止",
    expired: "已到期",
  }[plan.state];
  const run = async (action: string) => {
    note("");
    try {
      await submit?.({ action, id: plan.id });
    } catch (e) {
      note(e instanceof Error ? e.message : "操作失败。");
    }
  };
  const ratio = plan.due ? Math.floor((100 * plan.count) / plan.due) : null;
  return (
    <section aria-label="托管进度" className="space-y-3 rounded-lg border border-[var(--border)] p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>官网托管　{status}</strong>
        <span className="text-xs text-[var(--ink-2)]">
          {plan.start} 至 {plan.daily.through}　<span className="whitespace-nowrap">每天 {plan.at} 北京时间</span>
        </span>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <button
              className="fg-btn-secondary px-3 py-1.5"
              disabled={busy || (paused && changed)}
              onClick={() => run(paused ? "resume" : "pause")}
            >
              {paused ? "恢复采样" : "暂停采样"}
            </button>
            <button disabled={busy} className="fg-btn-secondary px-3 py-1.5" onClick={() => run("cancel")}>
              停止后续采样
            </button>
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["今日回执", plan.todayDue ? plan.today + " / " + plan.todayDue : "未排期"],
          ["累计有效回执", plan.count + " / " + plan.due],
          ["计划完成率", ratio === null ? "—" : ratio + "%"],
          ["过往缺测", plan.missed + " 项"],
        ].map(([key, value]) => (
          <div key={key}>
            <div className="text-xs text-[var(--ink-2)]">{key}</div>
            <b className="text-lg tabular-nums">{value}</b>
          </div>
        ))}
      </div>
      <div className="h-1.5 overflow-hidden rounded bg-[var(--border)]">
        <div
          className="h-full bg-[var(--accent)]"
          style={{ width: (plan.due ? (100 * plan.count) / plan.due : 0) + "%" }}
        />
      </div>
      <p className="text-xs text-[var(--ink-2)]">
        按冻结计划的 {plan.daily.questions.length} 题 × {plan.daily.platforms.length} 家 × {plan.sites.length}{" "}
        个采集点 × 已到时的 {plan.days} 天计算。暂停日保留缺口，今日未完不算过往缺测。全题库覆盖另算。
      </p>
      {changed && editable && <p role="alert">原题已停用、修改或不再适合外发。暂停期间不会继续发题。</p>}
      {!!withheld && <p role="alert">{withheld} 份历史回执与当前可发题库或已存原文不符，未自动计入。</p>}
      {(message || error) && <p role="alert">{message || error}</p>}
      <div className="max-h-64 overflow-y-auto">
        {plan.rows.map((r) => {
          const site = data.stations.find((s) => s.station === r.station);
          return (
            <div
              key={r.station + r.platform}
              className="flex flex-wrap gap-x-3 border-t border-[var(--border)] py-2"
            >
              <span>{consumerPlatforms.find((p) => p.id === r.platform)?.name}</span>
              <span className="text-[var(--ink-2)]">
                {r.station === "local" ? "本机" : r.station + " · " + site?.city}
                {editable && !site?.online ? " · 离线" : ""}
              </span>
              <span className="ml-auto">
                {r.error
                  ? guestReasons[r.error]
                  : r.pending
                    ? "待回 " + r.pending + " 份"
                    : plan.todayDue
                      ? "已采齐"
                      : "今日暂无任务"}
              </span>
              {r.failedQuestion && <p className="w-full text-xs text-[var(--ink-2)]">{r.failedQuestion}</p>}
            </div>
          );
        })}
      </div>
      <details>
        <summary>查看计划原题和逐日缺口</summary>
        <div className="max-h-60 overflow-auto pt-2">
          {plan.daily.questions.map((q) => (
            <p key={q}>{q}</p>
          ))}
          {plan.history
            .slice()
            .reverse()
            .map((d) => (
              <p className="tabular-nums" key={d.day}>
                {d.day}　有效 {d.count} / {d.due}　未采 {d.due - d.count}
              </p>
            ))}
        </div>
      </details>
    </section>
  );
}
