"use client";

import { useMemo, useState } from "react";
import { useMonitor } from "../shell/GuestMonitor";
import { MonitorControls, MonitorSummary } from "./MonitorControls";
import { useGeoStore } from "@/store/useGeoStore";
import type { BrandProfile, ConsumerPlatformId } from "@/types/geo";
import { surfaces, type Surface } from "@/lib/geo/impact";
import { beijingDay } from "@/lib/geo/clientReport";
import { enterpriseReview, type EnterpriseReview } from "@/lib/geo/enterpriseReview";
import { consumerPlatforms, consumerEntry } from "@/lib/geo/consumerEvidence";
import { reviewDocument, reviewPackage } from "@/lib/geo/reviewDelivery";
import { parseDailyPlan } from "@/lib/geo/samplingPlan";
import { downloadBlob } from "@/lib/geo/exportText";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";

function Plan({ review: r, platforms }: { review: EnterpriseReview; platforms: ConsumerPlatformId[] }) {
  const available = r.bank.filter((q) => !q.issue);
  const [through, until] = useState(r.today);
  const [checked, setChecked] = useState(false);
  const [skip, setSkip] = useState<string[]>([]);
  const questions = available.filter((q) => !skip.includes(q.text)).map((q) => q.text);
  const count = questions.length * platforms.length;
  const disabled = !checked || !count || count > 2000 || through < r.today || through > "2099-12-31";
  return (
    <details className="rounded-lg border border-[var(--border)] p-3 text-sm">
      <summary>
        生成每日官网计划 · {available.length} / {r.bank.length} 道可选 · {platforms.length} 家平台
      </summary>
      <p className="my-2 text-[var(--ink-2)]">
        计划仅含当前品牌核准的自然原题、所选官网和截止日，单日上限 2,000
        项。使用隔离访客窗口。仅导出文件不会启动采样。
      </p>
      <div className="max-h-64 overflow-auto border-y border-[var(--border)] py-2">
        {r.bank.map((q) => (
          <label className="flex items-start gap-2 py-1" key={q.text}>
            <input
              type="checkbox"
              className="mt-1"
              disabled={!!q.issue}
              checked={!q.issue && !skip.includes(q.text)}
              onChange={(e) => {
                setChecked(false);
                setSkip(e.target.checked ? skip.filter((v) => v !== q.text) : [...skip, q.text]);
              }}
            />
            <span>
              {q.text} {q.issue && <small className="text-[var(--ink-3)]"> · {q.issue}</small>}
            </span>
          </label>
        ))}
      </div>
      <div className="my-3 flex flex-wrap items-center gap-3">
        <label>
          运行至　
          <input
            type="date"
            min={r.today}
            max="2099-12-31"
            value={through}
            onChange={(e) => {
              until(e.target.value);
              setChecked(false);
            }}
          />
        </label>
        <label>
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />{" "}
          已核对所选平台和原题，不含客户身份或隐私
        </label>
        <button
          className="fg-btn-secondary px-3 py-2"
          disabled={disabled}
          onClick={() =>
            downloadBlob(
              JSON.stringify(parseDailyPlan({ version: 2, platforms, questions, through }), null, 2),
              "flygeo-daily.json",
              "application/json",
            )
          }
        >
          导出每日 {count} 项
        </button>
      </div>
      <MonitorControls daily={{ version: 2, platforms, questions, through }} disabled={disabled} />
      <details>
        <summary>独立运行导出文件</summary>
        <p>在实际部署设备的 FlyGEO 目录预检。请将示例城市和出口代号改为当地登记值。未核实地点时删去这两项。</p>
        <code className="my-2 block break-all rounded-md bg-[var(--panel-2)] p-3 text-xs">
          npm run sample:consumer -- --daily flygeo-daily.json --city 成都 --station cd-a --at 09:00
        </code>
        <p>
          确认后追加 <code>--run</code>{" "}
          并保留进程。按北京时间运行，若当天已过设定时间则立即开始。验证、登录和限流会暂停。到{" "}
          <a href="/probes#consumer-sampling" className="text-[var(--accent)]">
            官网采样
          </a>{" "}
          导入各地 observations.json。
        </p>
      </details>
    </details>
  );
}

export function EnterprisePanel({
  brand,
  surface: initial,
  now,
}: {
  brand: BrandProfile;
  surface: Surface;
  now: number;
}) {
  const [surface, onSurface] = useState<Surface>(initial);
  const brands = useGeoStore((s) => s.brands),
    owners = useGeoStore((s) => s.brandOwners),
    tenants = useGeoStore((s) => s.adminTenants);
  const prompts = useGeoStore((s) => s.prompts),
    probes = useGeoStore((s) => s.probes),
    mediaOrders = useGeoStore((s) => s.mediaOrders),
    articles = useGeoStore((s) => s.articles);
  const today = beijingDay(now),
    max = today.slice(0, 7);
  const [month, chooseMonth] = useState(max);
  const [year, num] = month.split("-").map(Number);
  const [quarter, chooseQuarter] = useState(false);
  const [extra, compare] = useState<string[]>([]);
  const [filter, search] = useState("");
  const [riskOnly, risks] = useState(false);
  const plan = useMonitor().data?.plan;
  const [selection, select] = useState<ConsumerPlatformId[]>();
  const [defaults] = useState<ConsumerPlatformId[]>(() =>
    consumerPlatforms
      .filter(
        (site) =>
          ["doubao", "qwen", "deepseek"].includes(site.id) ||
          probes.some((p) => p.brandId === brand.id && p.providerMode === "live" && consumerEntry(p) === site.id),
      )
      .map((site) => site.id),
  );
  const customer = typeof document !== "undefined" && document.documentElement.dataset.customer;
  const owner = owners[brand.id] || (customer && customer !== "staff" ? customer : undefined);
  const sameOwner = (b: BrandProfile) =>
    !!owner && (owners[b.id] || customer) === owner && b.id !== brand.id && b.id !== DEMO_BRAND_ID;
  const peers = brands.filter(sameOwner);
  const company = tenants.find((v) => v.id === owner)?.companyName;
  const platforms = selection ?? (surface === "official_web" ? plan?.daily.platforms : undefined) ?? defaults;
  const pairs = useMemo(() => {
    const scope = { month, quarter, surface, platforms, now };
    return [brand, ...brands.filter((v) => sameOwner(v) && extra.includes(v.id))].map((b) => ({
      brand: b,
      review: enterpriseReview(
        { brand: b, company, prompts, probes, articles, mediaOrders, plan: b.id === brand.id ? plan : undefined },
        scope,
      ),
    }));
  }, [
    plan,
    brand,
    brands,
    owner,
    owners,
    customer,
    company,
    prompts,
    probes,
    articles,
    mediaOrders,
    extra,
    platforms,
    now,
    month,
    quarter,
    surface,
  ]);
  const doc = useMemo(() => reviewDocument(pairs.map((p) => p.review)), [pairs]);
  const r = pairs[0].review;
  const file = "FlyGEO-" + r.span.label + "-" + surfaces[surface];
  const matches = (riskOnly ? r.risks : r.rows).filter((p) =>
    (p.text + " " + p.entry + " " + p.location).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  function exportAll() {
    const bytes = reviewPackage(pairs);
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file + ".zip";
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <section aria-label="企业复盘与交接" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3>企业复盘与交接</h3>
          <p className="text-[var(--ink-2)]">独立使用自然月或季度。请核对统计入口和题库范围。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="fg-btn-secondary px-3 py-2"
            onClick={() => downloadBlob(doc, file + ".html", "text/html;charset=utf-8")}
          >
            下载复盘报告
          </button>
          <button className="fg-btn-primary px-3 py-2 text-sm" onClick={exportAll}>
            导出内部交接包
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="企业复盘入口" value={surface} onChange={(e) => onSurface(e.target.value as Surface)}>
          {Object.entries(surfaces).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="复盘周期"
          value={quarter ? "quarter" : "month"}
          onChange={(e) => chooseQuarter(e.target.value === "quarter")}
        >
          <option value="month">月报</option>
          <option value="quarter">季报</option>
        </select>
        <select
          aria-label="复盘年份"
          value={year}
          onChange={(e) => {
            const next = e.target.value + month.slice(4);
            chooseMonth(next > max ? max : next);
          }}
        >
          {Array.from({ length: Number(max.slice(0, 4)) - 1999 }, (_, i) => {
            const y = Number(max.slice(0, 4)) - i;
            return (
              <option key={y} value={y}>
                {y} 年
              </option>
            );
          })}
        </select>
        <select
          aria-label={quarter ? "复盘季度" : "复盘月份"}
          value={quarter ? Math.ceil(num / 3) : num}
          onChange={(e) => {
            const n = Number(e.target.value);
            chooseMonth(year + "-" + String(quarter ? n * 3 - 2 : n).padStart(2, "0"));
          }}
        >
          {Array.from({ length: quarter ? 4 : 12 }, (_, i) => {
            const m = year + "-" + String((quarter ? 3 * i : i) + 1).padStart(2, "0");
            return (
              <option key={i} disabled={m > max} value={i + 1}>
                {quarter ? "第 " + (i + 1) + " 季度" : i + 1 + " 月"}
              </option>
            );
          })}
        </select>
        <span>
          {r.span.from} 至 {r.span.to}
        </span>
      </div>
      {surface !== "api" && (
        <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-[13px]">
          {consumerPlatforms.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={platforms.includes(p.id)}
                disabled={platforms.length === 1 && platforms.includes(p.id)}
                onChange={(e) =>
                  select(e.target.checked ? [...platforms, p.id] : platforms.filter((v) => v !== p.id))
                }
              />{" "}
              {p.name}
            </label>
          ))}
        </fieldset>
      )}
      {peers.length > 0 && (
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1 text-xs">追加同客户品牌 · 题库和分母独立，下载包含勾选品牌</legend>
          {peers.map((b) => (
            <label key={b.id}>
              <input
                type="checkbox"
                checked={extra.includes(b.id)}
                onChange={(e) => compare(e.target.checked ? [...extra, b.id] : extra.filter((id) => id !== b.id))}
              />{" "}
              {b.name}
            </label>
          ))}
        </fieldset>
      )}
      <p className="text-xs text-[var(--ink-2)]">
        内部文件包含原题。交接包另含逐答核对、日表、关键词策略、同页引用追踪、本月智能体知识和事实库。与客户分享前请审核，现有客户链接保持原范围。
      </p>
      {surface === "official_web" && brand.id !== DEMO_BRAND_ID && (
        <>
          <MonitorSummary />
          {plan &&
            (platforms.length !== plan.daily.platforms.length ||
              platforms.some((id) => !plan.daily.platforms.includes(id))) && (
              <p className="text-xs">
                所选平台与本次托管范围不同，报告未附计划完成率。{" "}
                <button className="underline" onClick={() => select(plan.daily.platforms)}>
                  按托管平台看报告
                </button>
              </p>
            )}
          <Plan
            review={r}
            platforms={platforms}
            key={JSON.stringify([brand.id, platforms, r.bank.map((q) => [q.text, q.issue])])}
          />
        </>
      )}
      <details className="text-sm">
        <summary>
          回看{brand.name}原答 · {r.rows.length} 份，其中风险 {r.risks.length} 份
        </summary>
        <div className="my-3 flex flex-wrap items-center gap-4">
          <input
            type="search"
            placeholder="搜索原题、入口或采集点"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
          <label>
            <input type="checkbox" checked={riskOnly} onChange={(e) => risks(e.target.checked)} /> 仅看风险
          </label>
        </div>
        <div className="max-h-72 overflow-auto">
          {matches.map((p) => (
            <a
              className="block border-t border-[var(--border)] py-2"
              key={p.id}
              href={"/probes#answer-" + encodeURIComponent(p.id)}
            >
              {p.day} · {p.entry} · {p.location} {p.text}　
              <span className="text-[var(--accent)]">
                {p.risk || p.verdict} {p.position && " · 列表第 " + p.position + " 位"} →
              </span>
            </a>
          ))}
          {!matches.length && "没有匹配的原答。"}
        </div>
      </details>
      <iframe
        title="企业复盘报告预览"
        sandbox=""
        srcDoc={doc}
        className="h-[75vh] min-h-[480px] w-full rounded-xl border border-[var(--border)]"
      />
      <p>
        <a href="/library" className="text-[var(--accent)]">
          核对事实、产品和竞品 →
        </a>
        　　{" "}
        <a href="/probes#question-bank" className="text-[var(--accent)]">
          补全监测题库 →
        </a>
      </p>
    </section>
  );
}
