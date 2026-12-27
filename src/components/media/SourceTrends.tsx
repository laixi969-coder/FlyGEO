"use client";

import { useMemo, useState } from "react";
import { creatorSites, pressSites, type Creator, type Listing } from "@/data/press";
import snapshot from "@/data/surveySnapshot.json";
import prices from "@/data/pressSnapshot.json";
import { surveyCoverageCsv, surveySummary } from "@/lib/geo/surveyCoverage";
import { surveyQuestions, surveyTopics } from "@/data/domesticSurvey";
import { DOMESTIC_PLATFORMS } from "@/lib/geo/consumerEvidence";
import { guestReasons, type Failure } from "@/lib/geo/guestMonitor";
import { platformLabel } from "@/lib/geo/firstPlacement";
import { frequentRivals, offerLabel, sourceCsv, sourceTrends, type SourceSample } from "@/lib/geo/sourceTrends";
import { downloadBlob } from "@/lib/geo/exportText";

const select = "fg-input h-9 min-w-0 w-full text-sm";
const link = "font-medium text-[var(--accent)] hover:underline";
const labels = { official_web: "官网", official_app: "应用", api: "API" };
const unique = (items: string[]) => [...new Set(items.filter(Boolean))];
const day = (iso: string) => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 10);
const catalogue = prices.items as Listing[];

export function SourceTrends({
  local,
  choose,
  articleId,
}: {
  local: SourceSample[];
  choose: (site: Creator) => void;
  articleId: string;
}) {
  const [expanded, expand] = useState(false);
  const [scope, setScope] = useState<"brand" | "survey">();
  const survey = scope ? scope === "survey" : !local.length;
  const [uploaded, load] = useState<SourceSample[]>();
  const [error, report] = useState("");
  const sampleSet = uploaded ?? (snapshot.samples as SourceSample[]);
  const stops = uploaded ? [] : snapshot.statuses;
  const samples = survey ? sampleSet : local;
  async function loadFile(file: File) {
    try {
      if (file.size > 16 * 1024 * 1024) throw Error("行业抽样文件不能超过 16 MB。");
      const rows = surveySummary(JSON.parse((await file.text()).replace(/^\uFEFF/, "")));
      if (!rows.length) throw Error("文件中无近 30 天的有效行业回答。");
      load(rows);
      reset();
      report("");
    } catch (e) {
      report(e instanceof Error && !(e instanceof SyntaxError) ? e.message : "无法解析行业抽样文件。");
    }
  }
  const [keyword, setKeyword] = useState(""),
    [platform, setPlatform] = useState(""),
    [rival, setRival] = useState("");
  const [term, setTerm] = useState(""),
    [onlyRepeated, filter] = useState(false);
  function reset() {
    setKeyword("");
    setPlatform("");
    setRival("");
    setTerm("");
    filter(false);
  }
  const eligible = useMemo(
    () =>
      samples.filter(
        (s) =>
          (!keyword || s.keyword === keyword) &&
          (!platform || s.platform === platform) &&
          [s.question, s.scene, s.keyword].join(" ").toLowerCase().includes(term.trim().toLowerCase()),
      ),
    [samples, keyword, platform, term],
  );
  const competitors = unique(eligible.flatMap((s) => s.sources.flatMap((c) => c.rivals.map((x) => x.name))));
  const rows = useMemo(() => sourceTrends(eligible, catalogue, rival), [eligible, rival]);
  const recurring = rows.filter((r) => frequentRivals(r).length);
  const list = onlyRepeated ? recurring : rows;
  return (
    <details
      onToggle={(e) => expand(e.currentTarget.open)}
      className="min-w-0 rounded-xl border border-[var(--border)] text-sm"
    >
      <summary className="cursor-pointer px-4 py-3 font-semibold">
        跨题信源排行 · {survey ? "行业实测" : "本品牌"} {samples.length} 条回答 · 查看竞品与报价
      </summary>
      {expanded && (
        <section aria-label="跨题信源排行" className="space-y-3 px-4 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            {(["brand", "survey"] as const).map((v) => (
              <button
                key={v}
                aria-pressed={survey === (v === "survey")}
                className={
                  (survey === (v === "survey") ? "fg-btn-primary" : "fg-btn-secondary") + " h-8 px-3 text-sm"
                }
                onClick={() => {
                  setScope(v);
                  reset();
                }}
              >
                {v === "survey" ? "行业实测" : "本品牌近 30 天"}
              </button>
            ))}
            <span className="text-xs text-[var(--ink-3)]">
              {survey
                ? (uploaded ? "本机抽样 · 近 30 天" : day(snapshot.at) + " · 匿名访客样本") +
                  "，仅供选题，不用于扣款或计算本品牌提升。"
                : "只统计当前品牌的有效记录，按品牌档案识别竞品。"}
            </span>
          </div>
          {survey && (
            <div className="flex flex-wrap justify-between gap-2 text-xs">
              <span>
                题库已取得回答 {unique(sampleSet.map((s) => s.question)).length} / {surveyQuestions.length} 题 ·
                平台与问题组合 {sampleSet.length} / {surveyQuestions.length * DOMESTIC_PLATFORMS.length}
              </span>
              <button
                className={link}
                onClick={() =>
                  downloadBlob(
                    surveyCoverageCsv(sampleSet, stops),
                    "行业题库与七平台缺口.csv",
                    "text/csv;charset=utf-8",
                  )
                }
              >
                导出全部原题与缺口
              </button>
              <label className={link + " cursor-pointer focus-within:underline"}>
                载入本机行业抽样
                <input
                  aria-label="载入本机行业抽样"
                  className="sr-only"
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void loadFile(f);
                  }}
                />
              </label>
              {uploaded && (
                <button
                  className={link}
                  onClick={() => {
                    load(undefined);
                    reset();
                    report("");
                  }}
                >
                  还原内置样本
                </button>
              )}
              {error && (
                <span className="w-full text-[var(--warn)]" role="alert">
                  {error}
                </span>
              )}
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <select
              className={select}
              aria-label="筛选行业或核心词"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value);
                setRival("");
              }}
            >
              <option value="">全部行业与核心词</option>
              {unique(samples.map((s) => s.keyword)).map((k) => (
                <option key={k} value={k}>
                  {survey ? surveyTopics.find((t) => t.keyword === k)?.industry + " · " : ""}
                  {k}
                </option>
              ))}
            </select>
            <select
              className={select}
              aria-label="筛选采样平台"
              value={platform}
              onChange={(e) => {
                setPlatform(e.target.value);
                setRival("");
              }}
            >
              <option value="">全部平台</option>
              {DOMESTIC_PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.webName || p.name} ·{" "}
                  {samples.filter((s) => s.platform === p.id && (!keyword || s.keyword === keyword)).length} 条
                </option>
              ))}
            </select>
            <select
              className={select}
              aria-label="筛选关联竞品"
              value={rival}
              onChange={(e) => setRival(e.target.value)}
            >
              <option value="">全部竞品与来源</option>
              {competitors.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            <input
              type="search"
              aria-label="筛选场景或原题"
              className={select}
              placeholder="搜场景、长尾词或原题"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setRival("");
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>
              {unique(eligible.map((s) => s.question)).length} 道题 · {eligible.length} 条回答 · {rows.length}{" "}
              个来源站点 · {recurring.length} 个反复关联竞品
            </strong>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={onlyRepeated} onChange={(e) => filter(e.target.checked)} />
                只看重复关联
              </label>
              <button className={link} onClick={reset}>
                清除筛选
              </button>
              <button
                className={link + " disabled:opacity-50"}
                disabled={!list.length}
                onClick={() =>
                  downloadBlob(
                    sourceCsv(list),
                    (survey ? "行业实测" : "本品牌") + "-信源明细.csv",
                    "text/csv;charset=utf-8",
                  )
                }
              >
                导出明细
              </button>
            </div>
          </div>
          <div className="space-y-1 text-xs leading-5 text-[var(--ink-3)]">
            {survey && (
              <p>
                {DOMESTIC_PLATFORMS.map((p) => {
                  const status = stops.find((x) => x.platform === p.id)?.status;
                  return (
                    (p.webName || p.name) +
                    " " +
                    sampleSet.filter((s) => s.platform === p.id).length +
                    " 条" +
                    (status ? "（" + (guestReasons[status as Failure] || "暂停") + "）" : "")
                  );
                }).join(" · ")}
              </p>
            )}
            <p>
              同一竞品在同一站点至少关联两道不同原题才标为重复。来源标题点名、同句链接或行内引用可建立关联，提及不代表推荐。免费按自有账号无媒体采购费计算。付费目录更新于{" "}
              {day(prices.at)}，供应商的收录宣传未经验证。同域不保证新稿获引。
            </p>
          </div>
          {!list.length ? (
            <div className="rounded-lg bg-[var(--panel-2)] p-3">
              {!survey && !local.length ? (
                <span>
                  尚无国内同题回答。
                  <a className={link} href="/probes">
                    采集或导入回答 →
                  </a>
                </span>
              ) : onlyRepeated ? (
                "所选范围尚无同一竞品跨题关联。"
              ) : (
                "所选范围暂无可核验来源。"
              )}
            </div>
          ) : (
            <div className="max-h-[30rem] divide-y divide-[var(--border)] overflow-y-auto rounded-xl border border-[var(--border)]">
              {list.map((row) => (
                <div className="min-w-0 p-3 [overflow-wrap:anywhere]" key={row.host}>
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                    <div>
                      <strong>{row.host}</strong>
                      <p className="text-xs leading-5 text-[var(--ink-3)]">
                        {row.questions.size} 题 · {row.examples.length} 条回答 ·{" "}
                        {[...row.platforms].map(platformLabel).join("、")}
                      </p>
                      {frequentRivals(row).map(([name, qs]) => (
                        <span
                          key={name}
                          className="mr-2 inline-block rounded-md bg-[var(--accent-soft)] px-2 py-1 text-xs"
                        >
                          {name} · {qs.size} 题
                        </span>
                      ))}
                    </div>
                    <div className="flex min-w-0 max-w-full flex-col items-start gap-1 text-xs">
                      {row.creator && (
                        <button className={link} onClick={() => choose(row.creator!)}>
                          {creatorSites[row.creator].name} · 自有账号 ¥0 →
                        </button>
                      )}
                      {row.prices.map((m) => (
                        <a
                          key={m.site + m.name}
                          className={link}
                          target="_blank"
                          rel="noreferrer"
                          href={m.detail || pressSites[m.site].catalog}
                        >
                          {offerLabel(m)} ↗
                        </a>
                      ))}
                      {!row.creator && !row.prices.length && (
                        <span className="text-[var(--ink-3)]">
                          未匹配刊位 ·{" "}
                          <a
                            className={link}
                            href={
                              "/media?" +
                              new URLSearchParams({ provider: "matrix", article: articleId, outlet: row.host }) +
                              "#publish"
                            }
                          >
                            查实时库 →
                          </a>
                        </span>
                      )}
                    </div>
                  </div>
                  <details className="mt-1 text-xs leading-5">
                    <summary className="cursor-pointer">查看原题与关联依据</summary>
                    {row.examples.map(({ sample: s, source: c }, i) => (
                      <div className="mt-1 rounded-lg bg-[var(--panel-2)] p-2" key={i}>
                        <p>
                          {platformLabel(s.platform)} · {labels[s.channel]} · {c.cards} 条来源 ·{" "}
                          {[s.keyword, s.scene].filter(Boolean).join(" · ")}
                        </p>
                        <strong>{s.question}</strong>
                        <p>
                          {c.rivals.length
                            ? c.rivals.map((x) => x.name + " · " + x.attitude + " · " + x.basis).join(" / ")
                            : "未确认与具体竞品的关联"}
                        </p>
                      </div>
                    ))}
                  </details>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </details>
  );
}
