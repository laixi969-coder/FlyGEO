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
  const mentioned = rows.filter((a) => a[0] !== "未提及").length,
    recommended = rows.filter((a) => a[0] === "明确推荐").length;
  const note = after ? c.reason : c.check;
  const headline = after ? c.outcome : c.impact;
  return (
    <section className={s.wrap} id="check-examples" aria-label="诊断示例" tabIndex={-1}>
      <div className={s.bar}>
        <div className={s.tabs} role="group" aria-label="按首次诊断结果查看示例">
          <span>初测</span>
          {cases.map((v, i) => (
            <button
              key={v.label}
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
        <small>虚构示例</small>
      </div>
      <div key={choice + String(after)} className={s.sheet} aria-live="polite">
        <section>
          <span className={s.kicker}>
            {c.brand} · {after ? "发布后第 7 天复测" : c.service}
          </span>
          <h2>{headline}</h2>
          <p>客户问「{c.q}」</p>
          <div className={s.result}>
            <b>{mentioned} / 2 份提及</b>
            <b>{recommended} / 2 份明确推荐</b>
          </div>
          {after && <small>{c.action}同题、同模型、同设置复测。</small>}
        </section>
        <div>
          {rows.map(([v, t, source], i) => (
            <article className={s.answer} key={i}>
              <strong>{i ? "模型乙" : "模型甲"}</strong> <span className={s.tag}>{v}</span>
              {after && (
                <p className={s.meta}>
                  发布前 · {c.before[i][0]}　{c.before[i][1]}
                </p>
              )}
              <p>
                {t.split(c.brand).map((part, j) => (
                  <span key={j}>
                    {j > 0 && <mark>{c.brand}</mark>}
                    {part}
                  </span>
                ))}
              </p>
              {source && <small>{source}</small>}
              <details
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
      </div>
      <section className={s.follow}>
        <div className={s.row}>
          <div>
            <span className={s.kicker}>{after ? "接下来查什么" : "官网先补什么"}</span>
            <h3>{note}</h3>
          </div>
          <button
            className={s.link}
            onClick={() => {
              setAfter(!after);
              track("sample");
              document.getElementById("check-examples")?.scrollIntoView();
            }}
          >
            {after ? "返回初测" : "看更新后的回答"} <ArrowRight size={16} />
          </button>
        </div>
        {after && <small>两次测试无法证明更新带来了变化。</small>}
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
      </section>
    </section>
  );
}
