"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, BriefcaseBusiness, Building2, ChevronRight, CircleDot, FileText,
  ListChecks, LoaderCircle, MapPin, MessageCircleQuestion, Printer, ScanSearch, Target,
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

function SignalLines() {
  return (
    <svg className={styles.signal} viewBox="0 0 1440 480" preserveAspectRatio="none" fill="none" aria-hidden>
      {Array.from({ length: 32 }, (_, i) => (
        <path
          key={i}
          d={`M-40 ${30 + 10 * i} C200 ${76 + i * 13} 204 ${490 - i * 6} 600 ${398 - 3 * i}
              S1010 ${255 + i * 9} 1190 ${198 + 5 * i} S1360 ${52 + i * 12} 1490 ${28 + 8 * i}`}
          stroke="currentColor"
          strokeOpacity={i === 9 || i === 25 ? 0.52 : 0.16}
        />
      ))}
    </svg>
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
          // The request may have completed before the response was lost.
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
  const summary = summarizeCheck(reportData?.slots ?? []);
  const sample = step === "sample";
  const hasAnswer = !!report?.slots.some((s) => s.answer);
  const alert = error ? (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  ) : null;
  return (
    <div className={`${styles.page} ${step === "intro" ? styles.landing : ""}`}>
      <div className={styles.wrap}>
        <header className={styles.header}>
          <a href="/check" className={styles.logo}>
            <Target aria-hidden />
            FlyGEO
          </a>
          <a className={styles.login} href="/">
            客户工作台 <ChevronRight size={16} />
          </a>
        </header>
        <main tabIndex={-1} ref={main}>
          {step === "intro" && (
            <>
              <div className={styles.hero}>
                <SignalLines />
                <p className={styles.kicker}>免费 AI 品牌检测</p>
                <h1>
                  客户问 AI 时，<em>会推荐你的品牌吗？</em>
                </h1>
                <p className={styles.intro}>模拟客户选购时的提问，看看 AI 提到了谁、如何评价你的品牌。</p>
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
                    {([
                      ["brand", "品牌名称", "如青岚空间", Building2],
                      ["service", "主营业务", "办公室装修", BriefcaseBusiness],
                      ["region", "目标地区", "厦门或全国", MapPin],
                    ] as const).map(([key, label, placeholder, Icon]) => (
                      <label key={key}>
                        {label}
                        <span className={styles.input}>
                          <Icon size={22} aria-hidden />
                          <input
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
                      生成检测问题 <ArrowRight size={22} aria-hidden />
                    </button>
                  </div>
                  <div className={styles.row}>
                    <small>
                      {session && !session.engines.length
                        ? "模型实测暂未开放，可先生成问题或预约解读。"
                        : "无需注册。确认问题后，再向 AI 提问。"}
                    </small>
                    <button type="button" className={styles.example} onClick={() => go("sample")}>
                      <FileText size={19} aria-hidden /> 查看示例报告 <ChevronRight size={17} aria-hidden />
                    </button>
                  </div>
                  {savedSession && (
                    <div className={styles.row}>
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
                  {alert}
                </form>
              </div>
              <section className={styles.explain} aria-label="检测说明">
                {([
                  [MessageCircleQuestion, "客户会怎么问", "根据业务和地区生成问题，模拟客户挑选供应商时的问法。"],
                  [ScanSearch, "AI 推荐了谁", "对照回答原文，区分品牌被提到和被明确推荐。"],
                  [ListChecks, "哪些信息值得核查", "从回答中找出线索，核对业务范围、企业介绍和案例。"],
                ] as const).map(([Icon, title, copy]) => (
                  <div key={title}>
                    <Icon size={34} strokeWidth={1.65} aria-hidden />
                    <div>
                      <h2>{title}</h2>
                      <p>{copy}</p>
                    </div>
                  </div>
                ))}
              </section>
            </>
          )}
          {step === "confirm" && (
            <div className={styles.narrow}>
              <button className={styles.link} disabled={busy} onClick={() => go("intro")}>
                ← 修改品牌资料
              </button>
              <h1>客户会这样问吗？</h1>
              <p>这是根据业务生成的建议问法，也可以换成客户原话。请不要填写个人信息或商业秘密。</p>
              <form
                className={styles.panel}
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
            <div className={styles.report}>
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
                      onClick={() => go(form.question ? "confirm" : "intro")}
                    >
                      检测我的品牌 <ArrowRight size={18} />
                    </button>
                  ) : (
                    <>
                      <button
                        className={styles.primary}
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
                className={styles.panel}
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
              {report && (
                <button className={styles.link} onClick={() => go("report")}>
                  返回本次报告
                </button>
              )}
              <button className={styles.link} disabled={busy} onClick={() => void reset("intro")}>
                开始新的检测 →
              </button>
            </div>
          )}
        </main>
        <footer className={styles.footer}>
          <CircleDot size={16} /> FlyGEO{" "}
          <span>本标签页可在 24 小时内找回最近一次快检，关闭前请保存报告。</span>
        </footer>
      </div>
    </div>
  );
}
