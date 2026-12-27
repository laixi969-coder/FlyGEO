"use client";
import { useState } from "react";
import { factTopics, type EditorialFact } from "@/types/geo";
import { currentFacts, validFact } from "@/lib/geo/editorialFacts";
import { beijingDay } from "@/lib/geo/clientReport";

export function FactRegister({
  rows,
  onChange,
}: {
  rows: EditorialFact[];
  onChange: (rows: EditorialFact[]) => void;
}) {
  const [topic, choose] = useState<EditorialFact["topic"]>(factTopics[0]);
  const latest = currentFacts(rows);
  const row = latest.find((r) => r.topic === topic);
  const [message, setMessage] = useState("");
  return (
    <details className="border-t border-[var(--border)] pt-3">
      <summary className="cursor-pointer text-sm font-medium">
        月度事实库 · 已登记 {latest.length}/{factTopics.length} 类
      </summary>
      <p className="my-3 leading-5 text-[var(--ink-2)]">
        每类保留一版现行口径和历次记录。仅本月批准的相关表述可用于生成，来源编号留在工作台。请先核对出处和使用权。
      </p>
      <div className="flex flex-wrap gap-2">
        {factTopics.map((name) => (
          <button
            type="button"
            key={name}
            className={topic === name ? "fg-btn-primary px-3 py-2" : "fg-btn-secondary px-3 py-2"}
            onClick={() => {
              choose(name);
              setMessage("");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <form
        key={topic + rows.length}
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const next = {
            topic,
            statement: String(data.get("statement")).trim(),
            source: String(data.get("source")).trim(),
            approved: data.has("approved"),
            reviewedAt: new Date().toISOString(),
          };
          if (!validFact(next)) return setMessage("请填写可核对的出处和正文，移除授权链接或内部提示。");
          onChange([...rows, next]);
          setMessage("已加入档案草稿，请在页首保存。");
        }}
      >
        <label className="block">
          {topic} · 标准表述
          <textarea
            defaultValue={row?.statement}
            required
            name="statement"
            maxLength={1200}
            rows={3}
            className="fg-input mt-1 w-full"
          />
        </label>
        <label className="block">
          出处及版本
          <input
            name="source"
            defaultValue={row?.source}
            required
            minLength={3}
            maxLength={300}
            className="fg-input mt-1 w-full"
            placeholder="公开资料网址或文件编号及页码"
          />
        </label>
        <label className="flex gap-2">
          <input type="checkbox" name="approved" />
          已核实并授权本月用于相关内容生成
        </label>
        <button className="fg-btn-secondary px-3 py-2" type="submit">
          登记新版本
        </button>{" "}
        <span role="status">{message}</span>
      </form>
      <p className="mt-2">不勾选授权并登记新版本，可停用上一版。</p>
      {rows
        .filter((r) => r.topic === topic)
        .reverse()
        .map((r, i) => (
          <details key={i} className="mt-2 break-words">
            <summary className="cursor-pointer">
              {beijingDay(r.reviewedAt)} · {r.approved ? "当月授权" : "停用"} · {r.source}
            </summary>
            {r.statement}
          </details>
        ))}
    </details>
  );
}
