"use client";
import { useState } from "react";
import type { PricingPlan } from "@/types/geo";
export type EstimatePlan = Pick<PricingPlan, "name" | "monthlyPrice" | "engineLimit">;
export function PlanEstimate({
  cost,
  plans,
  single = false,
  initialPlan,
  onChange,
}: {
  cost: number;
  plans: EstimatePlan[];
  single?: boolean;
  initialPlan?: { models: number; repeats: number };
  onChange?: (models: number, repeats: number) => void;
}) {
  const [questions, setQuestions] = useState(1);
  const [models, setModels] = useState(initialPlan?.models ?? 1);
  const [repeats, setRepeats] = useState(initialPlan?.repeats ?? 1);
  const calls = questions * models * repeats;
  const plan = plans
    .filter((p) => p.engineLimit >= models)
    .sort((a, b) => a.monthlyPrice - b.monthlyPrice)[0];
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {!single && (
          <label>
            问题数{" "}
            <input
              type="number"
              className="fg-input w-24"
              min={1}
              max={2000}
              value={questions || ""}
              onChange={(e) => setQuestions(Math.min(2000, Math.max(0, Math.floor(Number(e.target.value)))))}
              onBlur={() => setQuestions((n) => n || 1)}
            />
          </label>
        )}
        <label>
          模型数{" "}
          <select
            className="fg-input"
            value={models}
            onChange={(e) => {
              setModels(+e.target.value);
              onChange?.(+e.target.value, repeats);
            }}
          >
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          每题抽样{" "}
          <select
            className="fg-input"
            value={repeats}
            onChange={(e) => {
              setRepeats(+e.target.value);
              onChange?.(models, +e.target.value);
            }}
          >
            {[1, 3, 5].map((n) => (
              <option key={n} value={n}>
                {n} 次
              </option>
            ))}
          </select>
        </label>
      </div>
      <p aria-live="polite">
        {questions} 题 × {models} 个模型 × {repeats} 次，平台密钥每次 {cost} 点。<strong>最多预扣 {calls * cost} 点</strong>
        ，共 {calls} 份计划回答。{calls > 2000 && "单轮上限 2,000 份，请分批提交。"}
      </p>
      <p className="text-[13px]">
        {plan
          ? "按模型数可选" + plan.name + "（¥" + plan.monthlyPrice + "/月）。"
          : "当前方案未覆盖此规模，请联系顾问。"}
        自助免费账户需自带密钥，由服务商计费，不扣平台点数。平台密钥按成功样本结算，失败退回。
      </p>
    </div>
  );
}
