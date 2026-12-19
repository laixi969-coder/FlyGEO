"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronRight, CircleDot, LoaderCircle, Printer, Target } from "lucide-react";
import { api } from "@/lib/business/client";
import {
  namesBrand,
  decisionQuotes,
  suggestQuestion,
  summarizeCheck,
  type CheckInput,
  type CheckReport,
  type CheckSlot,
} from "@/lib/geo/quickCheck";
import { Showcase } from "./Showcase";
import { ReportActions, type Session } from "./ReportActions";
import styles from "./check.module.css";

type Step = "intro" | "confirm" | "report" | "form" | "contact" | "done";
const blank = { brand: "", service: "", region: "", question: "" };
const post = <T,>(action: string, body: object = {}) => api<T>("/api/check", { action, ...body });
const message = (e: unknown) => (e instanceof Error ? e.message : "网络异常，请稍后再试。");

function Evidence({
  slot,
  brand,
  retry,
  busy,
  error,
}: {
  slot: CheckSlot;
  brand: string;
  retry: () => void;
  busy: boolean;
  error?: string;
}) {
  const a = slot.answer;
  const index = a && a.verdict !== "未提及" ? a.text.toLowerCase().indexOf(brand.toLowerCase()) : -1;
  return (
    <article className={styles.evidence}>
      <div className={styles.row}>
        <h3>{slot.name}</h3>
        <span className={styles.tag}>
          {a?.verdict ?? (error || slot.failed ? "未取得回答" : "等待回答…")}
        </span>
      </div>
      {a ? (
        <>
          <p className={styles.meta}>
            {a.at
              ? a.model + " · API · " + new Date(a.at).toLocaleString("zh-CN") + " · " + a.search
              : "虚构示例"}
          </p>
          <details>
            <summary data-evidence>为什么这样判？</summary>
            {decisionQuotes(a.text, brand).map((line, i) => (
              <p key={i}>“{line}”</p>
            ))}
            <small>
              {
                {
                  未提及: "正文未匹配到品牌名，链接中的名称不计。",
                  提及: "有品牌名称，缺乏明确的推荐表述。",
                  明确推荐: "原话把推荐或首选直接指向该品牌。",
                  明确不推荐: "原话包含明确否定该品牌的表述。",
                  待判断: "存在条件、否定或相互矛盾的表述，请人工确认。",
                }[a.verdict]
              }{" "}
              仅依据本次回答判断。
            </small>
          </details>
          <details open>
            <summary>查看回答原文</summary>
            <blockquote>
              {index < 0 ? (
                a.text
              ) : (
                <>
                  {a.text.slice(0, index)}
                  <mark>{a.text.slice(index, index + brand.length)}</mark>
                  {a.text.slice(index + brand.length)}
                </>
              )}
            </blockquote>
            {a.sources.length ? (
              <div className={styles.links}>
                回答相关链接（内容待核实）
                {a.sources.map((url, i) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer">
                    {i + 1}. {new URL(url).hostname} ↗
                  </a>
                ))}
              </div>
            ) : (
              <p className={styles.meta}>未提供可核对的来源链接。</p>
            )}
          </details>
        </>
      ) : error || slot.failed ? (
        <>
          <p>{error || "未返回有效原文，本条未计入结论。"}</p>
          {slot.attempts < 2 ? (
            <button className={styles.link} disabled={busy} onClick={retry}>
              重试 {slot.name}
            </button>
          ) : (
            <small>本次重试次数已用完</small>
          )}
        </>
      ) : null}
    </article>
  );
}

export function QuickCheck({ formFirst = false }: { formFirst?: boolean }) {
  const [step, setStep] = useState<Step>(formFirst ? "form" : "intro");
  const [session, setSession] = useState<Session>();
  const [form, setForm] = useState<CheckInput>(blank);
  const [report, setReport] = useState<CheckReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  const [purpose, setPurpose] = useState("免费解读");
  const [booked, setBooked] = useState(false);
  const [edited, setEdited] = useState(false);
  const [concern, setConcern] = useState("");
  const [requests, setRequests] = useState<string[]>([]);
  const viewed = useRef<HTMLHeadingElement>(null);
  const track = (action: string) => {
    if (session)
      void fetch("/api/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        keepalive: true,
        body: JSON.stringify({ action, token: session.token }),
      }).catch(() => {});
  };
  const loaded = useRef(false);
  const [savedSession, setSavedSession] = useState<Session>();
  const storageKey = "flygeo-check-last";

  const remember = (value?: Session) => {
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* Private browsing can disable storage. */
    }
    setSavedSession(value);
  };

  async function recover() {
    if (!savedSession || busy) return;
    setBusy(true);
    try {
      const state = await post<{ report?: CheckReport; booked: boolean }>("read", {
        token: savedSession.token,
      });
      if (!state.report) throw Error("报告已过期，请重新检测。");
      const { brand, region, service, question, slots } = state.report;
      setSession({ ...savedSession, ...session, token: savedSession.token });
      setEdited(true);
      setForm({ brand, region, service, question });
      setReport({ ...state.report, slots: slots.map((s) => (s.answer ? s : { ...s, failed: true })) });
      setBooked(state.booked);
      setSlotErrors({});
      go("report");
    } catch (e) {
      remember();
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const main = useRef<HTMLElement>(null);
  const reportData = report;
  const go = (to: Step) => {
    setError("");
    if (to !== step)
      history.pushState(
        { ...history.state, flyStep: to },
        "",
        location.pathname + location.search + (to === "intro" ? "" : "#" + to),
      );
    setStep(to);
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  };
  const change = (key: keyof CheckInput, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  async function visit() {
    const params = new URLSearchParams(location.search);
    const next = await post<Session>("visit", {
      source: params.get("utm_source") || params.get("from"),
      entry: params.get("entry"),
      device: matchMedia("(max-width:680px)").matches ? "mobile" : "desktop",
    });
    setSession(next);
    return next;
  }

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    if (formFirst) {
      history.replaceState({ ...history.state, flyStep: "form" }, "", location.href);
    }
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (stored?.token && Array.isArray(stored.engines)) setSavedSession(stored);
    } catch {
      /* Nothing to restore. */
    }
    void visit().catch((e) => setError(message(e)));
  }, []);

  useEffect(() => {
    const back = (e: PopStateEvent) => {
      const next = e.state?.flyStep;
      if (busy) {
        history.pushState({ ...history.state, flyStep: step }, "", "#" + step);
        return;
      }
      setError("");
      if (next === "contact" && booked) setStep("done");
      else if (next === "report" && report) setStep("report");
      else if ((next === "confirm" || next === "form") && (report || booked)) void reset(next);
      else if (next === "confirm" && form.question) setStep("confirm");
      else if (next === "form" || next === "contact" || (next === "done" && booked)) setStep(next);
      else setStep("intro");
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [report, form.question, busy, step, booked]);

  async function reset(to: Step) {
    if (busy) return;
    setBusy(true);
    try {
      if (report || booked || !session) await visit();
      setReport(undefined);
      setRequests([]);
      setConcern("");
      setSlotErrors({});
      setBooked(false);
      go(to);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function consult() {
    if (booked) {
      go("done");
      return;
    }
    if (form.question.trim().length < 6 || namesBrand(form.question, form.brand)) {
      setError("请检查问题内容，避免点名自己的品牌。");
      return;
    }
    setPurpose("免费解读");
    go("contact");
  }

  async function run(s: Session, targets: CheckSlot[], retry = false) {
    const base = { token: s.token };
    await Promise.all(
      targets.map(async (slot) => {
        setSlotErrors((prev) => ({ ...prev, [slot.id]: "" }));
        const replace = (next: CheckSlot) =>
          setReport(
            (prev) => prev && { ...prev, slots: prev.slots.map((x) => (x.id === next.id ? next : x)) },
          );
        replace({ ...slot, failed: false });
        try {
          const result = await post<{ slot: CheckSlot }>("answer", { ...base, target: slot.id, retry });
          replace(result.slot);
        } catch (e) {
          try {
            const state = await post<{ report?: CheckReport }>("read", base);
            const saved = state.report?.slots.find((x) => x.id === slot.id);
            if (saved) replace(saved);
            if (saved?.answer) return;
          } catch {}
          setSlotErrors((prev) => ({ ...prev, [slot.id]: message(e) }));
        }
      }),
    );
  }

  async function start() {
    if (busy || !session) return;
    if (form.question.trim().length < 6) {
      setError("请填写至少 6 个字的客户问题。");
      return;
    }
    if (namesBrand(form.question, form.brand)) {
      setError("问题里含有品牌名，请删掉后再检测。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const current = report || booked ? await visit() : session;
      setBooked(false);
      const result = await post<CheckReport>("start", {
        token: current.token,
        ...form,
        confirmedEngines: session.engines,
      });
      setForm({
        brand: result.brand,
        service: result.service,
        region: result.region,
        question: result.question,
      });
      remember(current);
      setReport(result);
      go("report");
      await run(
        current,
        result.slots.filter((x) => !x.answer),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const summary = summarizeCheck(reportData?.slots ?? []);
  const hasAnswer = !!report?.slots.some((s) => s.answer);
  useEffect(() => {
    const el = viewed.current;
    if (step !== "report" || !el || !session || !hasAnswer || busy) return;
    let visible = false;
    const send = () => {
      if (visible && !document.hidden) track("view");
    };
    const observer = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      send();
    });
    observer.observe(el);
    document.addEventListener("visibilitychange", send);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", send);
    };
  }, [step, session, hasAnswer, busy]);
  const alert = error ? (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  ) : null;

  const isLanding = step === "intro";

  return (
    <div className={styles.page}>
      <header className={isLanding ? styles.topBar + " " + styles.overlay : styles.topBar}>
        <a href="/check" className={styles.logo}>
          <Target size={31} /> FlyGEO
        </a>
        <nav>
          {!isLanding && (
            <button type="button" className={styles.link} onClick={() => go("intro")}>
              行业示例
            </button>
          )}
          {isLanding && (
            <button type="button" className={styles.link} onClick={() => void reset("form")}>
              品牌快检
            </button>
          )}
          <a className={styles.login} href={session?.workspace ? "/" : "/login"}>
            客户工作台 <ChevronRight size={16} />
          </a>
        </nav>
      </header>
      <main tabIndex={-1} ref={main}>
        {isLanding && (
          <>
            <Showcase
              start={() => void reset("form")}
              track={track}
              session={session}
              recover={savedSession ? recover : undefined}
              remove={() => remember()}
            />
            {alert}
          </>
        )}
        {!isLanding && (
          <div className={styles.wrap + " " + styles.workflowMain}>
            {step === "form" && (
              <div className={styles.narrow}>
                <span className={styles.kicker}>第 1 步 / 2 · 品牌资料</span>
                <h1>你的客户在找什么？</h1>
                <p>先拟一条不点名的购买问题。确认前不会向模型发送资料。</p>
                <form
                  className={styles.panel + " " + styles.formPanel}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const brand = form.brand.trim(),
                      service = form.service.trim(),
                      region = form.region.trim();
                    if (brand.length < 2 || !service || !region) {
                      setError("请填全资料，品牌名至少两个字。");
                      return;
                    }
                    setForm({
                      brand,
                      service,
                      region,
                      question: edited ? form.question : suggestQuestion(service, region),
                    });
                    go("confirm");
                  }}
                >
                  <div className={styles.fields}>
                    {(
                      [
                        ["brand", "品牌名称", "如青岚空间"],
                        ["service", "主营业务", "办公室装修"],
                        ["region", "目标地区", "厦门或全国"],
                      ] as const
                    ).map(([k, label, hint]) => (
                      <label key={k}>
                        {label}
                        <input
                          required
                          value={form[k]}
                          placeholder={hint}
                          minLength={k === "brand" ? 2 : 1}
                          maxLength={k === "region" ? 24 : 48}
                          onChange={(e) => change(k, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                  {alert}
                  <button className={styles.primary}>
                    {edited ? "继续编辑我的问题" : "生成检测问题"} <ArrowRight size={18} />
                  </button>
                  <small>
                    {session?.engines.length
                      ? "本次可测 " + session.engines.join("、")
                      : "可先拟题，再预约顾问或加入监测题库。"}
                  </small>
                </form>
              </div>
            )}
            {step === "confirm" && (
              <div className={styles.narrow}>
                <button className={styles.link} disabled={busy} onClick={() => go("form")}>
                  ← 修改品牌资料
                </button>
                <span className={styles.kicker}>第 2 步 / 2 · 确认问题</span>
                <h1>客户会这样问吗？</h1>
                <p>这是根据业务生成的建议问法，也可以换成客户原话。请不要填写个人信息或商业秘密。</p>
                <form
                  className={`${styles.panel} ${styles.formPanel}`}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!session) return;
                    if (session.engines.length) void start();
                    else consult();
                  }}
                >
                  <label>
                    检测问题
                    <textarea
                      rows={4}
                      value={form.question}
                      required
                      minLength={6}
                      maxLength={180}
                      disabled={busy}
                      onChange={(e) => {
                        setEdited(true);
                        change("question", e.target.value);
                      }}
                    />
                  </label>
                  {edited && (
                    <button
                      className={styles.link}
                      type="button"
                      onClick={() => {
                        if (confirm("用新资料生成的问题替换手写内容？")) {
                          setEdited(false);
                          change("question", suggestQuestion(form.service, form.region));
                        }
                      }}
                    >
                      按资料重新拟题
                    </button>
                  )}
                  <p className={styles.meta}>不要在问题中点名「{form.brand}」，以免影响自然推荐测试。</p>
                  {alert}
                  {session ? (
                    session.engines.length ? (
                      <>
                        <div className={styles.row}>
                          <strong>本次实测</strong>
                          <span>{session.engines.join(" · ")}</span>
                        </div>
                        <small>
                          只向所列模型 API
                          发送问题，每个平台一次。结果不代表消费者在官网或应用内看到的全部回答。
                        </small>
                        <button disabled={busy} className={styles.primary}>
                          {busy ? "正在提交…" : "开始免费检测"} <ArrowRight size={18} />
                        </button>
                        <button type="button" className={styles.link} disabled={busy} onClick={consult}>
                          直接申请人工解读
                        </button>
                      </>
                    ) : (
                      <>
                        <p role="status">
                          当前暂未开放模型实测。你可以带着这个问题预约解读，或查看虚构示例。
                        </p>

                        <button type="button" className={styles.link} onClick={() => go("intro")}>
                          查看示例报告
                        </button>
                      </>
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      className={styles.link}
                      onClick={() => void reset("confirm")}
                    >
                      重新连接快检服务
                    </button>
                  )}
                </form>
                {session && !session.engines.length && (
                  <ReportActions
                    input={form}
                    session={session}
                    track={track}
                    booked={booked}
                    busy={busy}
                    consult={consult}
                    summary="待测问题，尚无实测回答。"
                    quotes=""
                  />
                )}
              </div>
            )}

            {reportData && step === "report" && (
              <div>
                <div className={styles.row}>
                  <p className={styles.kicker}>{reportData.brand} · 品牌快检</p>
                  {!busy && hasAnswer && (
                    <button
                      className={styles.link}
                      onClick={() => {
                        const closed = Array.from(
                          document.querySelectorAll<HTMLDetailsElement>("article details:not([open])"),
                        );
                        closed.forEach((d) => (d.open = true));
                        window.print();
                        closed.forEach((d) => (d.open = false));
                      }}
                    >
                      <Printer size={16} />
                      打印或存为 PDF
                    </button>
                  )}
                </div>
                <h1 ref={viewed} aria-live="polite">
                  {busy ? (
                    <>
                      <LoaderCircle className="inline animate-spin" /> 正在获取模型回答
                    </>
                  ) : (
                    summary.title
                  )}
                </h1>
                <p className={styles.quote}>“{reportData.question}”</p>
                <p className={styles.meta}>
                  1 个问题 · 已取得 {summary.answers.length} / {reportData.slots.length} 份回答 ·
                  仅反映本次样本，机器判断请核对原文
                </p>
                {alert}
                <div className={styles.columns}>
                  <section
                    className={styles.panel}
                    onClick={(e) => {
                      const header = (e.target as Element).closest("summary");
                      if (
                        header?.hasAttribute("data-evidence") &&
                        !header.parentElement?.hasAttribute("open")
                      )
                        track("evidence");
                    }}
                  >
                    <h2>模型怎么说</h2>
                    {reportData.slots.map((slot) => (
                      <Evidence
                        key={slot.id}
                        slot={slot}
                        brand={reportData.brand}
                        busy={busy}
                        error={slotErrors[slot.id]}
                        retry={async () => {
                          if (!session || busy) return;
                          setBusy(true);
                          try {
                            await run(session, [slot], true);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      />
                    ))}
                    {summary.answers.length > 0 && (
                      <div className={styles.evidence}>
                        <h3>回答中还出现了谁</h3>
                        <p>{summary.others.join("、") || "未识别出其他候选名称，请查看原文。"}</p>
                        <small>仅提取原文中的候选名称，是否属于同行还需确认。</small>
                      </div>
                    )}
                  </section>
                  <aside className={styles.aside}>
                    {summary.answers.length > 0 ? (
                      <>
                        <h2>先检查一件事</h2>
                        <p>{summary.advice}</p>
                        <small>未对照企业资料，暂时无法判断品牌描述是否准确。</small>
                      </>
                    ) : (
                      <p>
                        {busy
                          ? "各模型分别返回，完成后可查看原文。"
                          : "未取得有效回答。可重试或提交问题，请顾问协助核对。"}
                      </p>
                    )}
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => {
                        setPurpose("深度诊断");
                        go(booked ? "done" : "contact");
                      }}
                      disabled={busy}
                    >
                      咨询深度诊断 →
                    </button>
                  </aside>
                </div>
                <ReportActions
                  input={reportData}
                  session={session}
                  track={track}
                  booked={booked}
                  busy={busy}
                  consult={() => (booked ? go("done") : consult())}
                  summary={summary.title + "。" + (hasAnswer ? summary.advice : "")}
                  quotes={summary.answers
                    .map(
                      (a) =>
                        a.model +
                        " · " +
                        new Date(a.at).toLocaleString("zh-CN") +
                        " · " +
                        a.verdict +
                        "\\n" +
                        a.text,
                    )
                    .join("\\n\\n")}
                />
                <button className={styles.link} disabled={busy} onClick={() => void reset("confirm")}>
                  ← 修改问题，重新检测
                </button>
              </div>
            )}

            {step === "contact" && (
              <div className={styles.narrow}>
                <button
                  className={styles.link}
                  disabled={busy}
                  onClick={() => go(report ? "report" : "confirm")}
                >
                  ← 返回{report ? "报告" : "问题"}
                </button>
                <h1>预约顾问解读</h1>
                <p>
                  {form.brand} · {form.service} · {form.region}
                </p>
                <p className={styles.quote}>{form.question}</p>
                <form
                  className={`${styles.panel} ${styles.formPanel}`}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!session || busy) return;
                    const contact = new FormData(e.currentTarget).get("contact");
                    setBusy(true);
                    setError("");
                    try {
                      await post("book", {
                        token: session.token,
                        ...form,
                        contact,
                        concern: [...requests, concern.trim()].filter(Boolean).join(" · "),
                        purpose,
                        consent: true,
                      });
                      setBooked(true);
                      go("done");
                    } catch (e) {
                      setError(message(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <label>
                    想了解的服务
                    <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                      {["免费解读", "深度诊断", "持续监测"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <fieldset className="flex flex-wrap gap-4 text-sm">
                    <legend className="mb-2">重点核对（可多选）</legend>
                    {["推荐依据", "竞品同时出现", "服务描述是否准确", "发布后如何验收"].map((s) => (
                      <label key={s}>
                        <input
                          type="checkbox"
                          checked={requests.includes(s)}
                          onChange={(e) =>
                            setRequests(e.target.checked ? [...requests, s] : requests.filter((r) => r !== s))
                          }
                        />{" "}
                        {s}
                      </label>
                    ))}
                  </fieldset>
                  {hasAnswer && (
                    <details>
                      <summary>查看将授权的 {summary.answers.length} 份实测回答</summary>
                      {summary.answers.map((a, i) => (
                        <blockquote key={i}>
                          {a.model} · {a.verdict}
                          {"\n"}
                          {a.text}
                        </blockquote>
                      ))}
                    </details>
                  )}
                  <label>
                    想请顾问核对什么（选填）
                    <textarea
                      value={concern}
                      rows={2}
                      maxLength={240}
                      placeholder="如这段回答里的交付周期是否准确"
                      onChange={(e) => setConcern(e.target.value)}
                    />
                  </label>
                  <label>
                    电话、微信号或邮箱
                    <input
                      required
                      name="contact"
                      minLength={5}
                      maxLength={80}
                      placeholder="任选一种联系方式"
                    />
                  </label>
                  <label className={styles.consent}>
                    <input type="checkbox" required />
                    同意顾问仅为本次咨询联系我，并查看品牌资料、问题和已有检测结果。
                  </label>
                  {alert}
                  <button className={styles.primary} disabled={busy || !session}>
                    {busy ? "正在提交…" : "提交预约"}
                  </button>
                  <small>提交不会扣款或开通套餐。</small>
                </form>
              </div>
            )}

            {step === "done" && (
              <div className={styles.narrow}>
                <p className={styles.kicker}>咨询已登记</p>
                <h1>已收到你的预约</h1>
                <p>顾问将根据「{form.brand}」的咨询需求，通过你留下的联系方式跟进。</p>
                {alert}
                <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 20 }}>
                  {report && (
                    <button className={styles.link} onClick={() => go("report")}>
                      返回本次报告
                    </button>
                  )}
                  <button className={styles.link} disabled={busy} onClick={() => void reset("intro")}>
                    开始新的检测 →
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <div className={styles.wrap}>
        <footer className={styles.footer}>
          <strong className="inline-flex items-center gap-2">
            <CircleDot size={16} aria-hidden="true" /> FlyGEO
          </strong>
          <span>本标签页可在 24 小时内找回最近一次快检，关闭前请保存报告。</span>
        </footer>
      </div>
    </div>
  );
}
