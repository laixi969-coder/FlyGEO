"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { cases } from "./examples";
import { ReportActions, type Session } from "./ReportActions";
import s from "./check.module.css";

export function Showcase({
  start,
  track,
  session,
}: {
  start: () => void;
  track: (v: string) => void;
  session?: Session;
}) {
  const [choice, setChoice] = useState(0);
  const [after, setAfter] = useState(false);
  const c = cases[choice];
  const rows = after ? c.after : c.before;
  const mentioned = rows.filter((a) => a[0] !== "未提及").length;
  const recommended = rows.filter((a) => a[0] === "明确推荐").length;
  const note = after ? c.reason : c.check;
  const headline = after ? c.outcome : c.impact;

  return (
    <div className={s.sampleCard} id="check-examples" aria-label="诊断示例" tabIndex={-1}>
      <div className={s.sampleBar}>
        <div className={s.sampleTabs} role="group" aria-label="按首次诊断结果查看示例">
          <span>初测</span>
          {cases.map((v, i) => (
            <button
              key={v.label}
              type="button"
              aria-pressed={choice === i}
              onClick={() => {
                setChoice(i);
                setAfter(false);
                track("sample");
              }}
            >
              {v.label}
            </button>
          ))}
        </div>
        <span className={s.sampleFlag}>虚构示例</span>
      </div>

      <div key={choice + String(after)} className={s.sampleBody} aria-live="polite">
        <div className={s.sampleHead}>
          <div>
            <span className={s.sampleBrand}>
              {c.brand} · {after ? "发布后第 7 天复测" : c.service}
            </span>
            <h3 className={s.sampleTitle}>{headline}</h3>
            <p className={s.sampleQuestion}>客户问「{c.q}」</p>
            <div className={s.sampleStats}>
              <b>{mentioned} / 2 份提及</b>
              <b>{recommended} / 2 份明确推荐</b>
            </div>
            {after && <small className={s.sampleSubnote}>{c.action}同题、同模型、同设置复测。</small>}
          </div>
          <button
            type="button"
            className={s.sampleOpen}
            onClick={() => {
              setAfter(!after);
              track("sample");
            }}
          >
            {after ? "返回初测" : "看更新后回答"} <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>

        <div className={s.sampleSlots}>
          {rows.map(([v, t, source], i) => (
            <article className={s.sampleSlot} key={i}>
              <div className={s.sampleSlotRow}>
                <h4>{i ? "模型乙" : "模型甲"}</h4>
                <span className={v === "未提及" ? s.sampleBadgeMiss : s.sampleBadgeHit}>{v}</span>
              </div>
              {after && (
                <p className={s.sampleDiff}>
                  发布前 · {c.before[i][0]}　{c.before[i][1]}
                </p>
              )}
              <p className={s.sampleQuote}>
                {t.split(c.brand).map((part, j) => (
                  <span key={j}>
                    {j > 0 && <mark>{c.brand}</mark>}
                    {part}
                  </span>
                ))}
              </p>
              {source && <small className={s.sampleSource}>{source}</small>}
              <details
                className={s.sampleReason}
                onToggle={(e) => {
                  if (e.currentTarget.open) track("sample");
                }}
              >
                <summary>看判断依据</summary>
                <small>
                  {v === "提及"
                    ? "提到品牌名，没明确建议选它。"
                    : v === "未提及"
                      ? "这份回答里没有出现品牌名。"
                      : "原话明确推荐了该品牌，请核对适用条件。"}
                </small>
              </details>
            </article>
          ))}
        </div>

        <div className={s.sampleFollow}>
          <div className={s.sampleFollowHead}>
            <div>
              <span className={s.sampleBrand}>{after ? "接下来查什么" : "官网先补什么"}</span>
              <p className={s.sampleFollowNote}>{note}</p>
            </div>
          </div>
          {after && <small className={s.sampleSubnote}>两次测试无法证明更新带来了变化。</small>}
          <ReportActions
            key={choice + String(after)}
            input={{ ...c, question: c.q }}
            session={session}
            track={track}
            summary={headline + "\n" + mentioned + " / 2 份提及，" + recommended + " / 2 份明确推荐。\n" + note}
            quotes={rows.map(([v, t], i) => (i ? "模型乙" : "模型甲") + " · " + v + "　" + t).join("\n")}
            example
            consult={start}
            booked={false}
          />
        </div>
      </div>
    </div>
  );
}
