"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BriefcaseBusiness,
  Building2,
  ChevronRight,
  CircleDot,
  FileText,
  LoaderCircle,
  MapPin,
  Printer,
  Target,
} from "lucide-react";
import { api } from "@/lib/business/client";
import {
  namesBrand,
  suggestQuestion,
  summarizeCheck,
  type CheckInput,
  type CheckReport,
  type CheckSlot,
} from "@/lib/geo/quickCheck";
import { OpticalSignalField } from "@/components/landing/OpticalSignalField";
import styles from "./check.module.css";

type Step = "intro" | "confirm" | "report" | "sample" | "contact" | "done";
type Session = { token: string; engines: string[] };
const blank = { brand: "", service: "", region: "", question: "" };
const example: CheckReport = {
  brand: "青岚空间",
  service: "办公室装修",
  region: "厦门",
  question: suggestQuestion("办公室装修", "厦门"),
  slots: [
    {
      id: "a",
      name: "模型甲",
      attempts: 1,
      answer: {
        engine: "模型甲",
        model: "示例",
        at: 0,
        verdict: "提及",
        text: "可以先了解屿川和森屿，比较同类案例。也有青岚空间的相关信息，但资料不够，暂时无法判断是否适合。",
        others: ["屿川", "森屿"],
        sources: [],
        search: "检索状态未核验",
      },
    },
    {
      id: "b",
      name: "模型乙",
      attempts: 1,
      answer: {
        engine: "模型乙",
        model: "示例",
        at: 0,
        verdict: "未提及",
        text: "可以比较屿川与禾谷，向两家公司索取近期案例、报价范围和交付周期。",
        others: ["屿川", "禾谷"],
        sources: [],
        search: "检索状态未核验",
      },
    },
  ],
};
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
          <details open={index >= 0}>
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

export function QuickCheck() {
  const [step, setStep] = useState<Step>("intro");
  const [session, setSession] = useState<Session>();
  const [form, setForm] = useState<CheckInput>(blank);
  const [report, setReport] = useState<CheckReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  const [purpose, setPurpose] = useState("免费解读");
  const [booked, setBooked] = useState(false);
  const [navScrolled, setNavScrolled] = useState(false);
  const loaded = useRef(false);
  const brandInputRef = useRef<HTMLInputElement>(null);
  const heroSentinelRef = useRef<HTMLDivElement>(null);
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
      setSession(savedSession);
      setForm({ brand, region, service, question });
      setReport({ ...state.report, slots: slots.map((s) => (s.answer ? s : { ...s, failed: true })) });
      setBooked(state.booked);
      setSlotErrors({});
      go("report");
      void post("view", { token: savedSession.token }).catch(() => {});
    } catch (e) {
      remember();
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const main = useRef<HTMLElement>(null);
  const reportData = step === "sample" ? example : report;
  const go = (to: Step) => {
    setError("");
    setStep(to);
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  };
  const change = (key: keyof CheckInput, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  async function visit() {
    const params = new URLSearchParams(location.search);
    const next = await post<Session>("visit", { source: params.get("utm_source") || params.get("from") });
    setSession(next);
    return next;
  }

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (stored?.token && Array.isArray(stored.engines)) setSavedSession(stored);
    } catch {
      /* Nothing to restore. */
    }
    void visit().catch((e) => setError(message(e)));
  }, []);

  // Scroll-spy for floating navbar via IntersectionObserver (zero scroll-event jank)
  useEffect(() => {
    if (step !== "intro") {
      setNavScrolled(false);
      return;
    }
    const sentinel = heroSentinelRef.current;
    if (!sentinel) return;
    const io = new IntersectionObserver(
      (entries) => {
        setNavScrolled(!entries[0]?.isIntersecting);
      },
      { threshold: 0 },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [step]);

  async function reset(to: Step) {
    if (busy) return;
    setBusy(true);
    try {
      if (report || booked || !session) await visit();
      setReport(undefined);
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
          if (result.slot.answer) void post("view", base).catch(() => {});
        } catch (e) {
          try {
            const state = await post<{ report?: CheckReport }>("read", base);
            const saved = state.report?.slots.find((x) => x.id === slot.id);
            if (saved) replace(saved);
            if (saved?.answer) {
              void post("view", base).catch(() => {});
              return;
            }
          } catch {}
          setSlotErrors((prev) => ({ ...prev, [slot.id]: message(e) }));
        }
      }),
    );
  }

  async function start() {
    if (busy || !session) return;
    if (namesBrand(form.question, form.brand)) {
      setError("问题里含有品牌名，请删掉后再检测。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await post<CheckReport>("start", {
        token: session.token,
        ...form,
        confirmedEngines: session.engines,
      });
      setForm({
        brand: result.brand,
        service: result.service,
        region: result.region,
        question: result.question,
      });
      remember(session);
      setReport(result);
      go("report");
      await run(
        session,
        result.slots.filter((x) => !x.answer),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const focusCheckForm = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(() => brandInputRef.current?.focus(), 360);
  };

  const summary = summarizeCheck(reportData?.slots ?? []);
  const sample = step === "sample";
  const hasAnswer = !!report?.slots.some((s) => s.answer);
  const alert = error ? (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  ) : null;

  const isLanding = step === "intro";

  return (
    <div className={`${styles.page} ${isLanding ? styles.landing : ""}`}>
      {isLanding ? (
        <header className={`${styles.topBarFloating} ${navScrolled ? styles.topBarScrolled : ""}`}>
          <div className={styles.topBarInner}>
            <a href="/check" className={styles.logo}>
              <span className={styles.logoMark} aria-hidden="true">
                <Target size={19} strokeWidth={1.8} />
              </span>
              FlyGEO
            </a>

            <nav className={styles.navPill} aria-label="页面导航">
              <a href="#how-it-works" className={styles.navLink}>
                为什么搜不到你
              </a>
              <a href="#what-we-check" className={styles.navLink}>
                诊断能解决什么
              </a>
              <button type="button" className={styles.navLink} onClick={() => go("sample")} style={{ border: "none", background: "transparent", minHeight: 36 }}>
                示例诊断单
              </button>
              <button type="button" className={styles.navPillCta} onClick={focusCheckForm}>
                立即免费测一次
              </button>
            </nav>

            <a className={styles.login} href="/">
              客户工作台 <ChevronRight size={16} aria-hidden="true" />
            </a>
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
            <a className={styles.login} href="/">
              客户工作台 <ChevronRight size={16} aria-hidden="true" />
            </a>
          </header>
        </div>
      )}

      <main tabIndex={-1} ref={main}>
        {isLanding && (
          <>
            <div ref={heroSentinelRef} style={{ position: "absolute", top: 0, height: 48, width: 1 }} aria-hidden="true" />

            {/* ── Act 1: MotionSites-Inspired Full-Bleed Scenic Hero + Three.js Optical Signal Field ── */}
            <section className={styles.heroStage} aria-label="免费 AI 品牌检测">
              <div className={styles.heroBackdrop}>
                <img
                  src="/images/hero-arch.jpg"
                  alt="极简清水混凝土与金属立面建筑实景"
                  className={styles.heroImage}
                />
              </div>
              <div className={styles.heroScrim} aria-hidden="true" />
              <OpticalSignalField className={styles.heroCanvas} tone="light" />

              <div className={styles.heroInner}>
                <p className={styles.heroBadge}>
                  <span className={styles.heroBadgeDot} aria-hidden="true" />
                  免费 AI 品牌实测
                </p>
                <h1 className={styles.heroTitle}>
                  客户问 AI 选哪家时，<em>正在把生意推给竞品吗？</em>
                </h1>
                <p className={styles.heroLead}>
                  输入品牌与业务，1 分钟看清主流 AI 到底推荐了谁。
                </p>

                <form
                  className={styles.checkForm}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const brand = form.brand.trim(),
                      service = form.service.trim(),
                      region = form.region.trim();
                    if (brand.length < 2 || !service || !region) {
                      setError("请填写完整信息，品牌名至少两个字。");
                      return;
                    }
                    setForm({ brand, service, region, question: suggestQuestion(service, region) });
                    go("confirm");
                  }}
                >
                  <div className={styles.fields}>
                    {(
                      [
                        ["brand", "品牌名称", "如青岚空间", Building2],
                        ["service", "主营业务", "办公室装修", BriefcaseBusiness],
                        ["region", "目标地区", "厦门或全国", MapPin],
                      ] as const
                    ).map(([key, label, placeholder, Icon]) => (
                      <label key={key} className={styles.fieldLabel}>
                        {label}
                        <span className={styles.inputWrap}>
                          <Icon size={18} aria-hidden="true" />
                          <input
                            ref={key === "brand" ? brandInputRef : undefined}
                            value={form[key]}
                            onChange={(e) => change(key, e.target.value)}
                            required
                            minLength={key === "brand" ? 2 : 1}
                            maxLength={key === "region" ? 24 : 48}
                            placeholder={placeholder}
                          />
                        </span>
                      </label>
                    ))}
                    <button className={styles.primary}>
                      生成检测问题 <ArrowRight size={19} aria-hidden="true" />
                    </button>
                  </div>

                  <div className={styles.formFoot}>
                    <span className={styles.formNote}>
                      {session && !session.engines.length
                        ? "模型实测暂未开放，可先生成问题或预约解读。"
                        : "无需注册，确认问题后再向 AI 提问。"}
                    </span>
                    <button type="button" className={styles.example} onClick={() => go("sample")}>
                      <FileText size={17} aria-hidden="true" /> 查看示例诊断单{" "}
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </div>

                  {savedSession && (
                    <div className={styles.formFoot}>
                      <button type="button" className={styles.link} onClick={recover} disabled={busy}>
                        查看上次报告
                      </button>
                      <button
                        type="button"
                        className={styles.link}
                        disabled={busy}
                        onClick={() => remember()}
                      >
                        移除本地入口
                      </button>
                    </div>
                  )}

                  {alert && <div style={{ marginTop: 14 }}>{alert}</div>}
                </form>
              </div>
            </section>

            {/* ── Act 2: Full-Bleed Architectural Spiral Backdrop · Real GEO Scenarios ── */}
            <section id="how-it-works" className={`${styles.sceneBand} ${styles.painBand}`}>
              <div className={styles.sceneBackdrop}>
                <img
                  src="/images/band-spiral.jpg"
                  alt="现代清水混凝土环形中庭与螺旋楼梯建筑实景"
                  loading="lazy"
                />
              </div>
              <div className={styles.painScrim} aria-hidden="true" />

              <div className={`${styles.wrap} ${styles.sceneContent}`}>
                <div className={styles.painLayout}>
                  <div className={styles.painIntroCard}>
                    <h2 className={styles.sectionHeading}>产品不差，为什么 AI 不提你？</h2>
                    <p className={styles.sectionLead}>
                      客户直接问 AI 买哪家，你的品牌不在回答里，商机就没了。
                    </p>
                    <div className={styles.painSummaryBar}>
                      <strong>只看真实模型原话</strong>
                      <span>不编分数，不猜排名</span>
                    </div>
                  </div>

                  <ol className={styles.painStack}>
                    <li className={styles.painCard}>
                      <span className={styles.stepIndex}>01</span>
                      <div>
                        <span className={styles.painTag}>AI 到底怎么介绍你</span>
                        <h3>用客户真实问法直接摸底</h3>
                        <p>不点名自家品牌，还原买家看到的第一屏答案。</p>
                      </div>
                    </li>
                    <li className={styles.painCard}>
                      <span className={styles.stepIndex}>02</span>
                      <div>
                        <span className={styles.painTag}>为什么总推荐同行</span>
                        <h3>分清推荐、提及还是缺席</h3>
                        <p>高亮品牌位置，直接揪出同屏抢单的竞品名单。</p>
                      </div>
                    </li>
                    <li className={styles.painCard}>
                      <span className={styles.stepIndex}>03</span>
                      <div>
                        <span className={styles.painTag}>发了稿还是没收录</span>
                        <h3>顺着引用源精准补缺口</h3>
                        <p>核对 AI 参考的来源链接，一眼看出缺了哪块资料。</p>
                      </div>
                    </li>
                  </ol>
                </div>
              </div>
            </section>

            {/* ── Act 3: Full-Bleed Dark Glass Tower Facade Backdrop · Actionable Diagnosis Bento ── */}
            <section id="what-we-check" className={`${styles.sceneBand} ${styles.deepBand}`}>
              <div className={styles.sceneBackdrop}>
                <img
                  src="/images/band-glass.jpg"
                  alt="现代几何玻璃幕墙写字楼立面与暖光窗格实景"
                  loading="lazy"
                />
              </div>
              <div className={styles.deepScrim} aria-hidden="true" />

              <div className={`${styles.wrap} ${styles.sceneContent}`}>
                <div className={styles.bentoGrid}>
                  <div className={styles.bentoMain}>
                    <div>
                      <h2>一份能直接开工的诊断单</h2>
                      <p>不搞黑箱评分，把原话、竞品和缺口一次摊开。</p>
                    </div>

                    <div className={styles.deliverableGrid}>
                      <div className={styles.deliverableItem}>
                        <strong>丢单原因一眼看清</strong>
                        <span>展开回答原文，高亮品牌位置。</span>
                      </div>
                      <div className={styles.deliverableItem}>
                        <strong>抢单对手是谁</strong>
                        <span>自动抽出同屏出现的同行名单。</span>
                      </div>
                      <div className={styles.deliverableItem}>
                        <strong>AI 信了哪些网页</strong>
                        <span>汇总引用域名，定向补齐内容。</span>
                      </div>
                      <div className={styles.deliverableItem}>
                        <strong>汇报一键存 PDF</strong>
                        <span>展开全部原话，直接打印传阅。</span>
                      </div>
                    </div>

                    <button type="button" className={styles.deepButton} onClick={() => go("sample")}>
                      看一份示例诊断单 <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  </div>

                  <div className={styles.bentoSide}>
                    <div className={styles.bentoCard}>
                      <div>
                        <h3>每句结论都有原文撑腰</h3>
                        <p>标明实测模型与时间，本页 24 小时随时找回。</p>
                      </div>
                    </div>

                    <div className={styles.bentoCard}>
                      <div>
                        <h3>想持续抢回 AI 推荐位？</h3>
                        <p>用工作台管事实卡、追多引擎排名、发稿自动复测。</p>
                      </div>
                      <a href="/" className={styles.deepLink}>
                        进入客户工作台 <ArrowRight size={16} aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ── Act 4: Full-Bleed Architectural Glass Skylight Backdrop · Closing CTA ── */}
            <section className={`${styles.sceneBand} ${styles.closingBand}`}>
              <div className={styles.sceneBackdrop}>
                <img
                  src="/images/band-atrium.jpg"
                  alt="仰视现代建筑对称钢结构玻璃天窗实景"
                  loading="lazy"
                />
              </div>
              <div className={styles.closingScrim} aria-hidden="true" />

              <div className={`${styles.wrap} ${styles.sceneContent}`}>
                <div className={styles.closingInner}>
                  <h2 className={styles.sectionHeading}>别等客户问完竞品，才查一次 AI</h2>
                  <p className={styles.sectionLead}>
                    填上品牌与业务，1 分钟免费看清 AI 原话。
                  </p>
                  <div className={styles.closingActions}>
                    <button type="button" className={styles.primary} onClick={focusCheckForm}>
                      立即免费检测品牌 <ArrowRight size={18} aria-hidden="true" />
                    </button>
                    <a href="/" className={styles.secondary}>
                      登录客户工作台
                    </a>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}

        {!isLanding && (
          <div className={`${styles.wrap} ${styles.workflowMain}`}>
            {step === "confirm" && (
              <div className={styles.narrow}>
                <button className={styles.link} disabled={busy} onClick={() => go("intro")}>
                  ← 修改品牌资料
                </button>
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
                      onChange={(e) => change("question", e.target.value)}
                    />
                  </label>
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
                        <p role="status">当前暂未开放模型实测。你可以带着这个问题预约解读，或查看虚构示例。</p>
                        <button className={styles.primary} disabled={busy}>
                          预约免费解读
                        </button>
                        <button type="button" className={styles.link} onClick={() => go("sample")}>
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
              </div>
            )}

            {reportData && (step === "report" || sample) && (
              <div>
                <div className={styles.row}>
                  <p className={styles.kicker}>
                    {reportData.brand} · {sample ? "虚构示例，非实测" : "品牌快检"}
                  </p>
                  {!busy && !sample && hasAnswer && (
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
                <h1 aria-live="polite">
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
                  <section className={styles.panel}>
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
                    {sample ? (
                      <button
                        className={styles.primary}
                        style={{ width: "100%" }}
                        onClick={() => go(form.question ? "confirm" : "intro")}
                      >
                        检测我的品牌 <ArrowRight size={18} />
                      </button>
                    ) : (
                      <>
                        <button
                          className={styles.primary}
                          style={{ width: "100%" }}
                          disabled={busy}
                          onClick={() => (booked ? go("done") : consult())}
                        >
                          {booked ? "已提交预约" : "预约免费解读"}
                        </button>
                        <details>
                          <summary>需要更完整的诊断？</summary>
                          <p>
                            按多个购买场景对比模型回答，人工核对描述，整理有原文依据的优化清单。服务范围和费用由顾问确认。
                          </p>
                          {!booked && (
                            <button
                              className={styles.link}
                              disabled={busy}
                              onClick={() => {
                                setPurpose("深度诊断");
                                go("contact");
                              }}
                            >
                              咨询深度诊断 →
                            </button>
                          )}
                        </details>
                      </>
                    )}
                  </aside>
                </div>
                {!sample && (
                  <button className={styles.link} disabled={busy} onClick={() => void reset("confirm")}>
                    ← 修改问题，重新检测
                  </button>
                )}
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
                      await post("book", { token: session.token, ...form, contact, purpose, consent: true });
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
          <CircleDot size={16} aria-hidden="true" /> FlyGEO
          <span>本标签页可在 24 小时内找回最近一次快检，关闭前请保存报告。</span>
        </footer>
      </div>
    </div>
  );
}
