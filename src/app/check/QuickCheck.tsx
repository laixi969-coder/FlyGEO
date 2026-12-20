"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight, CircleDot, LoaderCircle, Printer, Target } from "lucide-react";
import { api } from "@/lib/business/client";
import { buildEntityMatcher } from "@/lib/geo/diagnostics";
import {
  namesBrand,
  decisionQuotes,
  suggestQuestion,
  summarizeCheck,
  type CheckInput,
  type CheckReport,
  type CheckSlot,
} from "@/lib/geo/quickCheck";
import { MeadowHero } from "./MeadowHero";
import { Showcase } from "./Showcase";
import { ReportActions, type Session } from "./ReportActions";
import styles from "./check.module.css";

type Step = "intro" | "confirm" | "report" | "form" | "contact" | "done";
const blank = { brand: "", service: "", region: "", question: "" };
const post = <T,>(action: string, body: object = {}) => api<T>("/api/check", { action, ...body });
const message = (e: unknown) => (e instanceof Error ? e.message : "网络异常，请稍后再试。");
const hostLabel = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

function findBrandHighlight(text: string, brand: string): [number, number] | null {
  const matcher = buildEntityMatcher([brand]);
  if (!matcher) return null;
  // Skip URLs so highlighting stays consistent with prose-only verdict detection.
  const masked = text.replace(/https?:\/\/[^\s)<>\]"']+/gi, (m) => " ".repeat(m.length));
  const hit = matcher.exec(masked);
  return hit ? [hit.index, hit.index + hit[0].length] : null;
}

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
  const highlight = a && a.verdict !== "未提及" ? findBrandHighlight(a.text, brand) : null;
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
              {!highlight ? (
                a.text
              ) : (
                <>
                  {a.text.slice(0, highlight[0])}
                  <mark>{a.text.slice(highlight[0], highlight[1])}</mark>
                  {a.text.slice(highlight[1])}
                </>
              )}
            </blockquote>
            {a.sources.length ? (
              <div className={styles.links}>
                回答相关链接（内容待核实）
                {a.sources.map((url, i) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer">
                    {i + 1}. {hostLabel(url)} ↗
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
  const [navScrolled, setNavScrolled] = useState(false);
  const viewed = useRef<HTMLHeadingElement>(null);
  const heroSentinelRef = useRef<HTMLDivElement>(null);
  const brandInput = useRef<HTMLInputElement>(null);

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
  const sessionGen = useRef(0);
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
      sessionGen.current++;
      setSession((prev) => ({ ...savedSession, ...prev, token: savedSession.token }));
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
  const go = (to: Step, push = true) => {
    setError("");
    if (push && to !== step)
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

  async function visit(commit = true) {
    const gen = ++sessionGen.current;
    const params = new URLSearchParams(location.search);
    const next = await post<Session>("visit", {
      source: params.get("utm_source") || params.get("from"),
      entry: params.get("entry"),
      device: matchMedia("(max-width:680px)").matches ? "mobile" : "desktop",
    });
    if (commit && gen === sessionGen.current) setSession(next);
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
      else if ((next === "confirm" || next === "form") && (report || booked)) void reset(next, false);
      else if (next === "confirm" && form.question) setStep("confirm");
      else if (next === "form" || next === "contact" || (next === "done" && booked)) setStep(next);
      else setStep("intro");
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [report, form.question, busy, step, booked]);

  const isLanding = step === "intro";

  useEffect(() => {
    if (!isLanding) {
      setNavScrolled(false);
      return;
    }
    const sentinel = heroSentinelRef.current;
    if (!sentinel) return;
    const io = new IntersectionObserver(
      ([entry]) => setNavScrolled(!entry.isIntersecting),
      { threshold: 0 },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [isLanding]);

  async function reset(to: Step, push = true) {
    if (busy) return;
    setBusy(true);
    try {
      if (report || booked || !session) await visit();
      setReport(undefined);
      setRequests([]);
      setConcern("");
      setSlotErrors({});
      setBooked(false);
      go(to, push);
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
      const current = report || booked ? await visit(false) : session;
      const result = await post<CheckReport>("start", {
        token: current.token,
        ...form,
        confirmedEngines: session.engines,
      });
      if (current !== session) setSession(current);
      setBooked(false);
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

  const workspaceHref = session?.workspace ? "/" : "/login";

  function showExamples() {
    if (!isLanding) go("intro");
    requestAnimationFrame(() => {
      const examples = document.getElementById("check-examples");
      examples?.focus({ preventScroll: true });
      examples?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  function focusCheckForm() {
    if (!isLanding) {
      go("intro");
      requestAnimationFrame(() => brandInput.current?.focus());
      return;
    }
    brandInput.current?.closest("section")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => brandInput.current?.focus({ preventScroll: true }), 260);
  }

  function handleBrandSubmit(e: React.FormEvent) {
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
    if (report || booked) void reset("confirm");
    else go("confirm");
  }

  const formHint = !session
    ? "无需注册，确认问题后再检测。"
    : session.engines.length
      ? "不提品牌名，确认后再问" + session.engines.join("、") + "。"
      : "实测暂未开放，可先拟题或预约解读。";

  return (
    <div className={isLanding ? `${styles.page} ${styles.landing}` : styles.page}>
      {isLanding ? (
        <header
          className={
            navScrolled
              ? `${styles.topBarFloating} ${styles.topBarScrolled}`
              : styles.topBarFloating
          }
        >
          <div className={styles.topBarInner}>
            <a href="/check" className={styles.logo}>
              <span className={styles.logoMark} aria-hidden="true">
                <Target size={19} strokeWidth={1.8} />
              </span>
              FlyGEO
            </a>

            <nav className={styles.navLinks} aria-label="页面导航">
              <a href="#how-it-works" className={styles.navLink}>
                为什么搜不到你
              </a>
              <a href="#what-we-check" className={styles.navLink}>
                诊断能解决什么
              </a>
              <button type="button" className={styles.navLink} disabled={busy} onClick={showExamples}>
                示例诊断单
              </button>
            </nav>

            <div className={styles.topActions}>
              {navScrolled && (
                <button type="button" className={styles.navCta} onClick={focusCheckForm}>
                  立即免费测一次
                </button>
              )}
              <a className={styles.login} href={workspaceHref}>
                客户工作台 <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </div>
          </div>
        </header>
      ) : (
        <div className={styles.wrap}>
          <header className={styles.topBar}>
            <a href="/check" className={styles.logo}>
              <span className={styles.logoMark} aria-hidden="true">
                <Target size={19} strokeWidth={1.8} />
              </span>
              FlyGEO
            </a>
            <div className={styles.topActions}>
              <button type="button" className={styles.navLink} disabled={busy} onClick={showExamples}>
                诊断示例
              </button>
              <a className={styles.login} href={workspaceHref}>
                客户工作台 <ChevronRight size={16} aria-hidden="true" />
              </a>
            </div>
          </header>
        </div>
      )}

      <main tabIndex={-1} ref={main}>
        {isLanding && (
          <>
            <div
              ref={heroSentinelRef}
              style={{ position: "absolute", top: 0, height: 48, width: 1 }}
              aria-hidden="true"
            />

            <section className={styles.heroStage} aria-label="免费 AI 品牌检测">
              <MeadowHero />
              <div className={styles.heroCopy}>
                <h1 className={styles.heroTitle}>
                  客户问 AI 选哪家时，<em>正在把生意推给竞品吗？</em>
                </h1>
                <p className={styles.heroLead}>
                  输入品牌与业务，<span>1 分钟看清主流 AI 到底推荐了谁。</span>
                </p>
              </div>

              <div className={styles.heroDock}>
                <form className={styles.checkForm} aria-label="免费 AI 品牌诊断" onSubmit={handleBrandSubmit}>
                  <div className={styles.formHeader}>
                    <h2>免费 AI 品牌实测</h2>
                    <button className={styles.link} type="button" disabled={busy} onClick={showExamples}>
                      查看示例诊断单 <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </div>
                  <div className={styles.fields}>
                    {(
                      [
                        ["brand", "品牌名称", "如青岚空间"],
                        ["service", "主营业务", "办公室装修"],
                        ["region", "目标地区", "厦门或全国"],
                      ] as const
                    ).map(([k, label, hint]) => (
                      <label key={k} className={styles.fieldLabel}>
                        {label}
                        <input
                          ref={k === "brand" ? brandInput : undefined}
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
                  <button
                    className={styles.detectButton}
                    type="submit"
                    disabled={busy}
                    aria-describedby="check-note"
                  >
                    {edited ? "继续编辑我的问题" : "看看客户会怎么问"}{" "}
                    <ArrowRight size={18} aria-hidden="true" />
                  </button>
                  <p id="check-note" className={styles.formNote} role="status">
                    {formHint}
                  </p>
                  {savedSession && (
                    <div className={styles.formFoot}>
                      <button type="button" onClick={recover} disabled={busy} className={styles.link}>
                        查看上次报告
                      </button>
                      <button type="button" disabled={busy} className={styles.link} onClick={() => remember()}>
                        移除本地入口
                      </button>
                    </div>
                  )}
                  {alert && <div style={{ marginTop: 14 }}>{alert}</div>}
                </form>
              </div>
            </section>

            <section id="how-it-works" className={styles.method}>
              <div className={styles.methodHeader}>
                <h2 className={styles.sectionHeading}>
                  产品不差，<span>为什么 AI 不提你？</span>
                </h2>
                <div className={styles.methodMeta}>
                  <p className={styles.sectionLead}>
                    客户直接问 AI 买哪家，你的品牌不在回答里，商机就没了。
                  </p>
                  <div className={styles.painSummaryBar}>
                    <strong>只看真实模型原话</strong>
                    <span>不编分数，不猜排名</span>
                  </div>
                </div>
              </div>

              <ol className={styles.steps}>
                <li>
                  <span className={styles.stepIndex}>01</span>
                  <div>
                    <span className={styles.painTag}>AI 到底怎么介绍你</span>
                    <h3>用客户真实问法直接摸底</h3>
                    <p>不点名自家品牌，还原买家看到的第一屏答案。</p>
                  </div>
                </li>
                <li>
                  <span className={styles.stepIndex}>02</span>
                  <div>
                    <span className={styles.painTag}>为什么总推荐同行</span>
                    <h3>分清推荐、提及还是缺席</h3>
                    <p>高亮品牌位置，直接揪出同屏抢单的竞品名单。</p>
                  </div>
                </li>
                <li>
                  <span className={styles.stepIndex}>03</span>
                  <div>
                    <span className={styles.painTag}>发了稿还是没收录</span>
                    <h3>顺着引用源精准补缺口</h3>
                    <p>核对 AI 参考的来源链接，一眼看出缺了哪块资料。</p>
                  </div>
                </li>
              </ol>
            </section>

            <section id="what-we-check" className={styles.diagnosis}>
              <div className={styles.diagnosisCopy}>
                <h2 className={styles.sectionHeading}>
                  一份能直接<span>开工的诊断单</span>
                </h2>
                <p className={styles.sectionLead}>不搞黑箱评分，把原话、竞品和缺口一次摊开。</p>

                <div className={styles.deliverableGrid}>
                  <div>
                    <strong>丢单原因一眼看清</strong>
                    <span>展开回答原文，高亮品牌位置。</span>
                  </div>
                  <div>
                    <strong>抢单对手是谁</strong>
                    <span>自动抽出同屏出现的同行名单。</span>
                  </div>
                  <div>
                    <strong>AI 信了哪些网页</strong>
                    <span>汇总引用域名，定向补齐内容。</span>
                  </div>
                  <div>
                    <strong>汇报一键存 PDF</strong>
                    <span>展开全部原话，直接打印传阅。</span>
                  </div>
                </div>

                <div className={styles.diagnosisMeta}>
                  <p>每句结论均标明实测模型与时间，本页 24 小时随时找回。</p>
                  <a href={workspaceHref} className={styles.reportLink}>
                    想持续追踪排名与发稿复测？进入客户工作台 <ArrowRight size={16} aria-hidden="true" />
                  </a>
                </div>
              </div>

              <Showcase start={focusCheckForm} track={track} session={session} />
            </section>

            <section className={styles.closingBand}>
              <h2 className={styles.sectionHeading}>
                别等客户问完竞品，<span>才查一次 AI</span>
              </h2>
              <p className={styles.sectionLead}>填上品牌与业务，1 分钟免费看清 AI 原话。</p>
              <div className={styles.closingActions}>
                <button type="button" className={styles.primary} onClick={focusCheckForm}>
                  立即免费检测品牌 <ArrowRight size={18} aria-hidden="true" />
                </button>
                <a href={workspaceHref} className={styles.secondary}>
                  登录客户工作台 <ArrowUpRight size={18} aria-hidden="true" />
                </a>
              </div>
            </section>
          </>
        )}

        {!isLanding && (
          <div className={`${styles.wrap} ${styles.workflowMain}`}>
            {step === "form" && (
              <div className={styles.narrow}>
                <span className={styles.kicker}>第 1 步 / 2 · 品牌资料</span>
                <h1>客户问「哪家靠谱」，AI 会推荐你吗？</h1>
                <p>先模拟新客户提问，确认后再发给 AI。</p>
                <form
                  aria-label="免费 AI 品牌诊断"
                  className={`${styles.panel} ${styles.formPanel}`}
                  onSubmit={handleBrandSubmit}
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
                          ref={k === "brand" ? brandInput : undefined}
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
                  <button className={styles.primary} disabled={busy} aria-describedby="check-note">
                    {edited ? "继续编辑我的问题" : "看看客户会怎么问"} <ArrowRight size={18} />
                  </button>
                  <small id="check-note" role="status">
                    {formHint}
                  </small>
                  {savedSession && (
                    <div className={styles.row}>
                      <button type="button" onClick={recover} disabled={busy} className={styles.link}>
                        查看上次报告
                      </button>
                      <button type="button" disabled={busy} className={styles.link} onClick={() => remember()}>
                        移除本地入口
                      </button>
                    </div>
                  )}
                </form>
              </div>
            )}

            {step === "confirm" && (
              <div className={styles.narrow}>
                <button
                  className={styles.link}
                  disabled={busy}
                  onClick={() => go(formFirst ? "form" : "intro")}
                >
                  ← 修改品牌资料
                </button>
                <span className={styles.kicker}>第 2 步 / 2 · 确认问题</span>
                <h1>客户做决定前，最在意什么？</h1>
                <p>可换成客户原话，加上预算、交期等条件。请勿填写个人信息或商业秘密。</p>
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
                  <p className={styles.meta}>不提「{form.brand}」，看看新客户能否找到你。</p>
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
                        <p role="status">实测暂未开放，可预约解读或查看虚构示例。</p>
                        <button type="button" className={styles.link} onClick={showExamples}>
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
                    <h2>AI 怎么回答客户</h2>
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
                        <h3>客户还可能比较谁？</h3>
                        <p>{summary.others.join("、") || "未识别出其他名称，请核对原文。"}</p>
                        {summary.others.length > 0 && <small>名称来自原文，是否为同行请核实。</small>}
                      </div>
                    )}
                  </section>
                  <aside className={styles.aside}>
                    {summary.answers.length > 0 ? (
                      <>
                        <h2>先做什么？</h2>
                        <p>{summary.advice}</p>
                        <small>快检未核实官网资料，请以实际业务为准。</small>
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
                        "\n" +
                        a.text,
                    )
                    .join("\n\n")}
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
