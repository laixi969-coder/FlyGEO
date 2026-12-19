"use client";
import { useState, useEffect } from "react";
import { ArrowRight } from "lucide-react";
import { PlanEstimate, type EstimatePlan } from "@/components/PlanEstimate";
import { namesBrand, type CheckInput } from "@/lib/geo/quickCheck";
import styles from "./check.module.css";
export type Session = {
  token: string;
  signup?: boolean;
  engines: string[];
  workspace: boolean;
  cost: number;
  plans: EstimatePlan[];
};
export function ReportActions({
  input,
  session,
  consult,
  booked,
  track,
  summary,
  quotes,
  example = false,
  busy = false,
}: {
  input: CheckInput;
  session?: Session;
  consult: () => void;
  booked: boolean;
  track: (event: string) => void;
  summary: string;
  quotes: string;
  example?: boolean;
  busy?: boolean;
}) {
  const [intent, setIntent] = useState(0);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem("flygeo-check-plan") || "null");
      if (
        saved &&
        Number.isInteger(saved.models) &&
        saved.models >= 1 &&
        saved.models <= 8 &&
        [1, 3, 5].includes(saved.repeats)
      )
        setPlan({ models: saved.models, repeats: saved.repeats });
      const last = sessionStorage.getItem("flygeo-check-intent");
      if (last === "1" || last === "2") setIntent(+last);
    } catch {}
  }, []);
  const [include, setInclude] = useState(false);
  const [copied, setCopied] = useState("");
  const [plan, setPlan] = useState({ models: 1, repeats: 1 });
  const plain = [
    new Date().toLocaleDateString("zh-CN"),
    input.brand + " · " + input.region + (example ? " · 虚构示例" : " · 品牌快检"),
    input.question,
    summary,
    include ? quotes : "",
    "仅反映本次样本，请核对原文。",
  ]
    .filter(Boolean)
    .join("\n\n");
  function enroll() {
    if (example) return consult();
    if (input.question.trim().length < 6 || namesBrand(input.question, input.brand))
      return setCopied("请填写至少 6 个字的客户问题，并移除品牌名。");
    try {
      sessionStorage.setItem(
        "flygeo-onboard",
        JSON.stringify({
          brand: input.brand,
          service: input.service,
          region: input.region,
          question: input.question,
          token: session?.token,
          ...plan,
        }),
      );
      track("monitor");
      location.assign(session?.workspace ? "/onboard" : "/login?from=check");
    } catch {
      setCopied("浏览器未允许暂存，请开启标签页存储后再试。");
    }
  }
  return (
    <section className={styles.paths} aria-label="选择下一步">
      <div className={styles.tabs}>
        {["请顾问解读", "自己持续监测", "给团队或客户看"].map((s, i) => (
          <button
            key={s}
            type="button"
            aria-pressed={i === intent}
            onClick={() => {
              setIntent(i);
              setCopied("");
              try {
                sessionStorage.setItem("flygeo-check-intent", String(i));
              } catch {}
              if (i === 2) track(example ? "sample" : "share");
            }}
          >
            {s}
          </button>
        ))}
      </div>
      {intent === 0 && (
        <div className={styles.row}>
          <p>
            {example
              ? "用自己的品牌和问题预约，顾问会帮你核对原话和下一步。"
              : "带上这条问题和已有回答，选择需要顾问核对的内容。"}
          </p>
          <button className={styles.primary} disabled={busy} onClick={consult}>
            {example ? "填写我的品牌" : booked ? "查看预约" : "预约免费解读"} <ArrowRight size={17} />
          </button>
        </div>
      )}
      {intent === 1 && (
        <div className={styles.stack}>
          {session?.plans && (
            <PlanEstimate
              cost={session.cost}
              plans={session.plans}
              single
              initialPlan={plan}
              onChange={(models, repeats) => {
                setPlan({ models, repeats });
                try {
                  sessionStorage.setItem("flygeo-check-plan", JSON.stringify({ models, repeats }));
                } catch {}
              }}
            />
          )}
          <p>
            {example
              ? "示例仅供参考，先拟一条自己的问题。"
              : "确认后将品牌和这条问题带入工作台，不会自动调用模型或扣费。"}
          </p>
          <button className={styles.primary} disabled={busy} onClick={enroll}>
            {example
              ? "用我的品牌拟题"
              : session?.workspace
                ? "加入监测题库"
                : session?.signup
                  ? "登录或免费开户"
                  : "登录并继续"}{" "}
            <ArrowRight size={17} />
          </button>
        </div>
      )}
      {intent === 2 && (
        <div className={styles.stack}>
          {quotes && (
            <label>
              <input
                type="checkbox"
                checked={include}
                onChange={(e) => {
                  setInclude(e.target.checked);
                  setCopied("");
                }}
              />{" "}
              附上回答原文
            </label>
          )}
          <div className={styles.shareText}>{plain}</div>
          <div className={styles.row}>
            <button
              className={styles.primary}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(plain);
                  setCopied("已复制摘要");
                } catch {
                  setCopied("请选中上方摘要复制。");
                }
              }}
            >
              复制摘要
            </button>
            <button
              className={styles.link}
              onClick={() => {
                document.body.dataset.printSummary = "true";
                try {
                  window.print();
                } finally {
                  delete document.body.dataset.printSummary;
                }
              }}
            >
              打印或存为 PDF
            </button>
          </div>
        </div>
      )}
      {copied && <p role="status">{copied}</p>}
    </section>
  );
}
