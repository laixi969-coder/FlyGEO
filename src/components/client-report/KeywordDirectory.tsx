"use client";
import { useMemo, useState } from "react";
import { downloadBlob } from "@/lib/geo/exportText";
import { directoryCsv, directoryIndex, type DirectoryRow } from "@/lib/geo/keywordDirectory";
import { questionKey } from "@/lib/geo/userQuestions";
import s from "./KeywordDirectory.module.css";

export function printDirectory(
  brand: string,
  period: string,
  directory: ReturnType<typeof directoryIndex>,
  cover?: string,
) {
  const { items, facets } = directory;
  const frame = document.createElement("iframe");
  frame.title = cover ? "打印完整效果报告" : "打印完整词表";
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.head.innerHTML =
    '<title>FlyGEO 关键词与提问</title><style>@page{size:A4 landscape;margin:13mm}@page overview{size:A4 portrait;margin:0}img{page:overview;break-after:page;display:block;width:210mm;height:296mm;object-fit:contain}body{font:10pt/1.55 "PingFang SC","Microsoft Yahei",sans-serif;color:#123832}h1{font-size:18pt}table{width:100%;border-collapse:collapse;table-layout:fixed}tr{break-inside:avoid}th,td{text-align:left;vertical-align:top;padding:6pt;border-bottom:1px solid #bacec9;overflow-wrap:anywhere;white-space:pre-wrap}th{border-block:2px solid #126a5e}th:nth-child(3){width:28%}th:nth-child(5){width:22%}</style>';
  const h = doc.createElement("h1"),
    p = doc.createElement("p"),
    table = doc.createElement("table");
  h.textContent = brand + "　/　关键词与提问清单";
  p.textContent =
    period +
    " · 全部 " +
    items.length +
    " 行。共 " +
    facets.keyword.size +
    " 个关键词，" +
    facets.tail.size +
    " 个长尾词，" +
    facets.scene.size +
    " 个场景词，" +
    facets.voice.size +
    " 道问题有原话记录。记录数不可推算搜索量。";
  const header = table.createTHead().insertRow();
  for (const label of ["关键词 / 核心词", "长尾词 / 场景词", "提问原文", "来源 / 意图", "监测状态 / 实测"]) {
    const th = doc.createElement("th");
    th.textContent = label;
    header.append(th);
  }
  const body = table.createTBody();
  for (const { row: r, scenes, form } of items) {
    const tr = body.insertRow();
    for (const cell of [
      [r.raw, r.core].filter(Boolean).join("\n") || "—",
      (r.longTail || "—") +
        "\n场景 · " +
        (scenes.join("、") || "—") +
        (scenes.length && r.scene === undefined ? "（提取）" : ""),
      r.text || "—",
      (form.tags.length ? form.tags.join(" · ") + "\n" : "") +
        r.source +
        (r.originalCount ? " · " + r.originalCount + " 条记录" : "") +
        "\n" +
        r.intent +
        (r.derived ? "\n原题提取" + r.derived : ""),
      r.status + "\n" + r.observations,
    ])
      tr.insertCell().textContent = cell;
  }
  doc.body.append(h, p, table);
  setTimeout(() => frame.remove(), 60000);
  if (!cover) {
    frame.contentWindow?.print();
    return;
  }
  const image = doc.createElement("img");
  image.onload = () => frame.contentWindow?.print();
  image.src = cover;
  doc.body.prepend(image);
}

const modes = {
  all: "全部问法",
  keyword: "关键词",
  tail: "长尾词",
  scene: "场景词",
  voice: "用户常问",
  short: "短问",
  casual: "口语",
  followUp: "需上文",
  extra: "词库补充",
};
type Mode = keyof typeof modes;

export function KeywordDirectory({
  rows,
  brand,
  period,
  inspect,
}: {
  rows: DirectoryRow[];
  brand: string;
  period: string;
  inspect: (text: string) => void;
}) {
  const directory = useMemo(() => directoryIndex(rows), [rows]);
  const { items, facets } = directory;
  const [mode, setMode] = useState<Mode>("all");
  const [field, setField] = useState("");
  const [query, setQuery] = useState("");
  const [all, showAll] = useState(false);
  const [limit, setLimit] = useState(30);
  const [error, setError] = useState(false);
  const word = questionKey(query);
  const options = mode === "keyword" || mode === "tail" || mode === "scene" ? [...facets[mode]] : [];
  const matching = items.filter(({ row, scenes, keywords, search, form }) => {
    if (!search.includes(word)) return false;
    if (mode === "short" || mode === "casual" || mode === "followUp") return form[mode];
    if (mode === "voice") return row.originalCount > 0;
    if (mode === "extra") return row.status === "词库补充";
    if (mode === "keyword") return field ? keywords.includes(field) : keywords.length;
    if (mode === "tail") return field ? row.longTail === field : !!row.longTail;
    if (mode === "scene") return field ? scenes.includes(field) : scenes.length;
    return true;
  });
  if (mode === "voice") matching.sort((a, b) => b.row.originalCount - a.row.originalCount);
  const counts = {
    all: facets.questions.size,
    keyword: facets.keyword.size,
    tail: facets.tail.size,
    scene: facets.scene.size,
    voice: facets.voice.size,
    short: facets.short.size,
    casual: facets.casual.size,
    followUp: facets.followUp.size,
    extra: items.filter((i) => i.row.status === "词库补充").length,
  };
  function reset() {
    showAll(false);
    setLimit(30);
  }
  return (
    <section aria-label="关键词与提问清单" className={s.wrap}>
      <div className={s.heading}>
        <h2>关键词与提问清单</h2>
        <div>
          <button
            disabled={!items.length}
            onClick={() => downloadBlob(directoryCsv(rows), "FlyGEO-全部关键词与提问.csv", "text/csv;charset=utf-8")}
          >
            导出全部 CSV
          </button>
          <button
            disabled={!items.length}
            onClick={() => {
              try {
                printDirectory(brand, period, directory);
                setError(false);
              } catch {
                setError(true);
              }
            }}
          >
            打印完整词表 / PDF
          </button>
        </div>
      </div>
      <p>{period}。词和问法分别去重计数，同一问题可对应多个词。用户常问按已收录原话记录数排序，不能推算搜索热度。</p>
      <div className={s.tabs}>
        {(Object.keys(modes) as Mode[]).map((k) =>
          k === "extra" && !counts.extra ? null : (
            <button
              key={k}
              aria-pressed={mode === k}
              onClick={() => {
                setMode(k);
                setField("");
                setQuery("");
                reset();
              }}
            >
              {modes[k]} <b>{counts[k]}</b>
            </button>
          ),
        )}
      </div>
      <div className={s.controls}>
        <input
          type="search"
          aria-label="搜索全部用词和提问"
          value={query}
          placeholder="搜关键词、场景或问题原文"
          onChange={(e) => {
            setQuery(e.target.value);
            reset();
          }}
        />
        {!!options.length && (
          <select
            aria-label={"按" + modes[mode] + "查看"}
            value={field}
            onChange={(e) => {
              setField(e.target.value);
              reset();
            }}
          >
            <option value="">
              全部{modes[mode]}（{options.length}）
            </option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        )}
        <span>
          匹配 {matching.length} / {items.length} 行
        </span>
        {matching.length > 30 && (
          <button
            onClick={() => {
              setLimit(30);
              showAll(!all);
            }}
          >
            {all ? "收起" : "展开全部 " + matching.length + " 行"}
          </button>
        )}
      </div>
      {error && <p role="alert">无法调起打印，请先导出 CSV。</p>}
      {["short", "casual", "followUp"].includes(mode) && (
        <p>
          短问按去掉空格和标点后不超过 10
          个字符识别。口语和需上文根据常见表达标注，可能重叠。短问可以独立成立。缺少对象的追问保留原话，单列观察。
        </p>
      )}
      {mode === "voice" && <p>单条记录也列出。没有原话依据的 AI 拓展、模板和人工题只在其他视图显示。</p>}
      {!matching.length ? (
        <p className={s.empty}>
          {mode === "voice" && !counts.voice
            ? "尚无关联的用户原话。录入并核对咨询、销售或站内搜索记录后，这里会显示对应问题。"
            : "暂无符合条件的记录。未提取到的词可在监测题库补录。"}
        </p>
      ) : (
        <>
          <div className={s.head}>
            <span>关键词 / 长尾词</span>
            <span>场景词</span>
            <span>提问原文与依据</span>
            <span>取样结果</span>
          </div>
          {(all ? matching : matching.slice(0, limit)).map(({ row: r, scenes, index, form }) => (
            <div className={s.row} key={index}>
              <div>
                {r.raw && <small>原词 · {r.raw}</small>}
                <strong>{r.core || (!r.raw ? "待补核心词" : "")}</strong>
                <small>长尾 · {r.longTail || "待补"}</small>
                {r.derived && <small>原题提取{r.derived}</small>}
              </div>
              <div>
                <small>{r.scene === undefined ? "场景 · 原文提取" : "场景 · 人工标注"}</small>
                <span>{scenes.join("、") || "待补"}</span>
              </div>
              <div>
                <b>{r.text || "尚未关联问法"}</b>
                <small>
                  {form.tags.length > 0 && form.tags.join(" · ") + "　"}
                  {r.source}
                  {r.originalCount > 0 ? " · " + r.originalCount + " 条原话记录" : ""}
                  {r.intent ? " · " + r.intent : ""}
                </small>
              </div>
              <div>
                <small>{r.status}</small>
                {r.observations}
                {r.status !== "词库补充" && <button onClick={() => inspect(r.text)}>查看题目与证据 ↗</button>}
              </div>
            </div>
          ))}
          {!all && matching.length > limit && (
            <button className={s.more} onClick={() => setLimit(limit + 30)}>
              继续查看 · 剩余 {matching.length - limit} 行
            </button>
          )}
        </>
      )}
      <p>
        导出和打印包含这份清单的全部行，不受当前筛选影响。场景词从原题和长尾词提取，也可人工标注。推荐分母排除待判断。
      </p>
    </section>
  );
}
