"use client";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { cases } from "./examples";
import { MeadowHero } from "./MeadowHero";
import { ReportActions, type Session } from "./ReportActions";
import s from "./check.module.css";

export function Showcase({
  start,
  track,
  session,
  recover,
  remove,
}: {
  start: () => void;
  track: (v: string) => void;
  session?: Session;
  recover?: () => void;
  remove: () => void;
}) {
  const [choice, setChoice] = useState(0);
  const [after, setAfter] = useState(false);
  const c = cases[choice];
  const rows = after ? c.after : c.before;
  const mentioned = rows.filter((a) => a[0] !== "未提及").length,
    recommended = rows.filter((a) => a[0] === "明确推荐").length;
  const note = after ? c.reason : c.check;
  return (
    <>
      <section className={s.hero}>
        <MeadowHero />
        <div className={s.wrap}>
          <h1>
            客户没提品牌名，
            <br />
            <span>AI 会推荐你吗？</span>
          </h1>
          <p>对照 AI 原话，分清提及和推荐。</p>
          <button className={s.primary} onClick={start}>
            {session && !session.engines.length ? "先拟一个客户问题" : "用我的品牌试试"}{" "}
            <ArrowRight size={18} />
          </button>
          <small>
            {!session
              ? "无需注册，先确认问题"
              : session.engines.length
                ? "本次可测 " + session.engines.join("、") + " · 确认后再发送"
                : "模型实测暂未开放，可查看示例或预约解读"}
          </small>
        </div>
      </section>
      <div className={s.wrap}>
        {recover && (
          <div className={s.row}>
            <button onClick={recover} className={s.link}>
              查看上次报告
            </button>
            <button className={s.link} onClick={remove}>
              移除本地入口
            </button>
          </div>
        )}
        <div className={s.bar}>
          <div className={s.tabs} aria-label="选择行业">
            {cases.map((v, i) => (
              <button
                key={v.label}
                aria-pressed={choice === i}
                onClick={() => {
                  setChoice(i);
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
              {c.brand} · {after ? "发布后第 7 天" : "客户这样问"}
            </span>
            <h2>{c.q}</h2>
            <div className={s.result}>
              <b>{mentioned} / 2 份提及</b>
              <b>{recommended} / 2 份明确推荐</b>
            </div>
            <small>{after ? "沿用相同模型、问句、抽样和检索设置。" : "同一问题，两个模型各回答一次。"}</small>
            {after && <p className="mt-3">{c.action}</p>}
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
                  <summary>为什么这样判？</summary>
                  <small>
                    {v === "提及"
                      ? "出现了品牌名，但没有明确建议选择它。"
                      : v === "未提及"
                        ? "这份回答里没有出现品牌名。换个时间或问法，结果可能不同。"
                        : "原话明确推荐了该品牌，请同时核对适用条件。"}
                  </small>
                </details>
              </article>
            ))}
          </div>
        </div>
        <section className={s.follow}>
          <div className={s.row}>
            <div>
              <span className={s.kicker}>{after ? "同题复测" : "下一步建议"}</span>
              <h3>{after ? c.outcome : note}</h3>
            </div>
            <button
              className={s.link}
              onClick={() => {
                setAfter(!after);
                track("sample");
                document.querySelector("." + s.bar)?.scrollIntoView({ block: "start" });
              }}
            >
              {after ? "返回发布前" : "看同一问题的复测"} <ArrowRight size={16} />
            </button>
          </div>
          {after && <p>{note} 仅凭两次回答无法判断因果。</p>}
          <ReportActions
            key={choice + String(after)}
            input={{ ...c, question: c.q }}
            session={session}
            track={track}
            summary={
              after ? c.outcome : mentioned + " / 2 份提及，" + recommended + " / 2 份明确推荐。" + note
            }
            quotes={rows.map(([v, t], i) => (i ? "模型乙" : "模型甲") + " · " + v + "　" + t).join("\n")}
            example
            consult={start}
            booked={false}
          />
        </section>
      </div>
    </>
  );
}
