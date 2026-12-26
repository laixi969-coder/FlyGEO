"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  domesticReportIds,
  makeClientReport,
  reportIndex,
  reportPlatforms,
  type ReportPlatformId,
} from "@/lib/geo/clientReport";
import type { BrandProfile, MonitorPrompt, ProbeResult } from "@/types/geo";

const all = reportPlatforms.map((p) => p.id);
const globalIds = all.filter((id) => !domesticReportIds.includes(id));

export function DiscoveryByPlatform({
  brand,
  prompts,
  probes,
}: {
  brand: BrandProfile;
  prompts: MonitorPrompt[];
  probes: ProbeResult[];
}) {
  const [ids, setIds] = useState<ReportPlatformId[]>(brand.market === "global" ? globalIds : domesticReportIds);
  const { platforms, questions } = useMemo(
    () => reportIndex(makeClientReport(brand, prompts, probes, [], [], ids)),
    [brand, prompts, probes, ids],
  );
  const answered = platforms.filter((p) => p.natural);
  const pending = platforms.filter((p) => !p.natural);
  const count = (key: "natural" | "mentions" | "recommended") => answered.reduce((sum, p) => sum + p[key], 0);
  const corrections = questions.filter(
    (q) => q.enabled && q.observations.some((s) => s.channel !== "unknown" && s.verdict === "incorrect_info"),
  );
  const urgent =
    corrections.length &&
    prompts.find((p) => p.brandId === brand.id && p.enabled && p.text.trim() === corrections[0].text);
  const caption =
    ids.length === all.length
      ? "全部平台"
      : ids.length === domesticReportIds.length && ids.every((id) => domesticReportIds.includes(id))
        ? "国内平台"
        : ids.length === globalIds.length && ids.every((id) => globalIds.includes(id))
          ? "海外及聚合入口"
          : "自选平台";
  return (
    <section
      aria-label="自然发现分平台统计"
      className="space-y-3 border-t border-[var(--border)] pt-4 text-sm text-[var(--ink-2)]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 className="text-base font-semibold text-[var(--ink-1)]">用户没点名时，哪些平台会推荐？</h2>
        <span className="text-xs">
          客户报表口径 · {caption} {ids.length} 个
        </span>
      </div>
      <details>
        <summary className="w-fit cursor-pointer py-1 font-medium text-[var(--accent)]">选择对照平台</summary>
        <div className="mt-2 rounded-lg bg-[var(--panel-2)] p-3">
          <div className="flex flex-wrap gap-x-5 font-medium text-[var(--accent)]">
            <button className="min-h-10" onClick={() => setIds(domesticReportIds)}>
              国内平台
            </button>
            <button className="min-h-10" onClick={() => setIds(globalIds)}>
              海外及聚合入口
            </button>
            <button className="min-h-10" onClick={() => setIds(all)}>
              全部平台
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-3 md:grid-cols-4 xl:grid-cols-5">
            {reportPlatforms.map((p) => (
              <label key={p.id} className="flex min-h-10 min-w-0 items-center gap-2 break-words">
                <input
                  type="checkbox"
                  checked={ids.includes(p.id)}
                  disabled={ids.length === 1 && ids.includes(p.id)}
                  onChange={(e) => setIds(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{p.name}</span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs">至少保留一个平台。此处选择只影响本表，不改变分享权限。</p>
        </div>
      </details>
      <p role="status" className="leading-6 text-[var(--ink-1)]">
        {answered.length ? (
          <>
            <b>{count("natural")}</b> 份自然问法回答中，<b>{count("mentions")}</b> 份提及品牌，
            <b className="text-[var(--accent)]">{count("recommended")}</b> 份明确推荐。
          </>
        ) : (
          "所选平台还没有渠道明确的自然问法回答。请用不含品牌和产品名的问句取样。"
        )}
      </p>
      {urgent ? (
        <Link
          className="block break-words font-medium text-[var(--down)]"
          href={"/actions?prompt=" + encodeURIComponent(urgent.id)}
        >
          所选平台全部启用题中，有 {corrections.length} 题已人工标错。先处理「{urgent.text}」 →
        </Link>
      ) : null}
      {!!answered.length && (
        <table className="w-full table-fixed text-right text-xs tabular-nums sm:text-sm">
          <thead className="text-[var(--ink-2)]">
            <tr>
              <th scope="col" className="w-[34%] py-2 text-left font-medium">
                平台
              </th>
              <th scope="col" className="font-medium">
                回答数
              </th>
              <th scope="col" className="font-medium">
                提及
              </th>
              <th scope="col" className="w-[25%] font-medium">
                明确推荐
              </th>
            </tr>
          </thead>
          <tbody>
            {answered.map((p) => (
              <tr key={p.id} className="border-t border-[var(--border)]">
                <th
                  scope="row"
                  className="py-2.5 pr-1 text-left font-medium text-[var(--ink-1)] [overflow-wrap:anywhere]"
                >
                  {p.name}
                </th>
                <td>{p.natural}</td>
                <td>
                  {p.mentions}/{p.natural}
                </td>
                <td className="font-semibold text-[var(--ink-1)]">
                  {p.recommended}/{p.natural}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!pending.length && (
        <p className="break-words text-xs leading-5">
          待测自然问法 · {pending.map((p) => p.name).join("、")}{"　"}
          <Link className="text-[var(--accent)]" href="/probes">
            去补测 →
          </Link>
        </p>
      )}
      <p className="text-xs leading-5 text-[var(--ink-3)]">
        只计启用的自然问法，模型 API 按原题取最新一批，官网与应用按独立会话计数。人工核验优先，渠道未知或自定义地址的记录不计。按回答份数统计，API
        结果不能代表用户在官网或应用看到的答案。
      </p>
    </section>
  );
}
