"use client";

import React, { useEffect, useState } from "react";
import { Check, Loader2, PlugZap, X } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import type { TextEngineConfig } from "@/types/geo";

export function LlmHubModal() {
  const {
    llmModalOpen,
    setLlmModalOpen,
    engines,
    primaryEngineId,
    setPrimaryEngineId,
    updateEngine,
  } = useGeoStore();

  const [marketFilter, setMarketFilter] = useState<"domestic" | "global">("domestic");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [customModelMode, setCustomModelMode] = useState<Record<string, boolean>>({});
  const [envConfiguredIds, setEnvConfiguredIds] = useState<string[]>([]);
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    if (!llmModalOpen) return;
    fetch("/api/geo/env-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.envConfiguredIds)) {
          setEnvConfiguredIds(d.envConfiguredIds);
        }
      })
      .catch(() => undefined);
  }, [llmModalOpen]);

  if (!llmModalOpen) return null;

  const isEngineConfigured = (e: TextEngineConfig) =>
    e.id === "ollama"
      ? Boolean(e.enabledForProbe && e.baseUrl.trim())
      : Boolean(e.apiKey.trim()) || envConfiguredIds.includes(e.id);

  const visibleEngines = engines.filter((e) =>
    marketFilter === "domestic" ? e.market === "domestic" : e.market === "global"
  );

  const handleTest = async (engine: TextEngineConfig) => {
    setTestingId(engine.id);
    try {
      const res = await fetch("/api/geo/test-engine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ engine }),
      });
      const data = await res.json();
      setTestFeedback((prev) => ({
        ...prev,
        [engine.id]: { ok: Boolean(data.ok), msg: data.message || "测试完成" },
      }));
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [engine.id]: {
          ok: false,
          msg: err instanceof Error ? err.message : "连接异常",
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-black/[0.1] bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-black/[0.08] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#0f172a]">
              多文字大模型与 AI 搜索引擎配置中心
            </h2>
            <p className="mt-0.5 text-xs text-[#6b7487]">
              填入任意一个或多个大模型 Key 即自动切换为真实在线 GEO 探测（未填 Key 的引擎自动保持本地 Demo 模拟）
            </p>
          </div>
          <button
            onClick={() => setLlmModalOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6b7487] hover:bg-[#f1f5f9] hover:text-[#111827]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Primary Consultant Selector + Market Filter */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.08] bg-[#f8fafc] px-6 py-3">
          <div className="inline-flex rounded-lg border border-black/[0.08] bg-white p-0.5">
            <button
              onClick={() => setMarketFilter("domestic")}
              className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ${
                marketFilter === "domestic"
                  ? "bg-[#0f172a] text-white"
                  : "text-[#4b5565] hover:text-[#111827]"
              }`}
            >
              国内 AI 引擎（豆包 / DeepSeek / 通义 / Kimi / 元宝 / GLM / 文心 / Ollama）
            </button>
            <button
              onClick={() => setMarketFilter("global")}
              className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ${
                marketFilter === "global"
                  ? "bg-[#0f172a] text-white"
                  : "text-[#4b5565] hover:text-[#111827]"
              }`}
            >
              海外引擎（ChatGPT / Gemini / Claude / Perplexity / Grok / OpenRouter）
            </button>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#4b5565]">
            <span>主控顾问与撰稿引擎</span>
            <select
              value={primaryEngineId}
              onChange={(e) => setPrimaryEngineId(e.target.value)}
              className="h-8 rounded-lg border border-black/[0.12] bg-white px-2.5 text-xs font-medium text-[#111827] outline-none focus:border-[#1d4ed8]"
            >
              {engines.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}（{isEngineConfigured(e) ? "Live" : "Demo"}）
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Engine Cards List */}
        <div className="flex-1 space-y-3 overflow-y-auto p-6">
          {visibleEngines.map((eng) => {
            const hasEnvKey = envConfiguredIds.includes(eng.id);
            const configured = isEngineConfigured(eng);
            const canTest = Boolean(eng.apiKey.trim()) || hasEnvKey || eng.id === "ollama";
            const fb = testFeedback[eng.id];
            return (
              <div
                key={eng.id}
                className="rounded-xl border border-black/[0.08] bg-[#fafbfc] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        configured ? "bg-[#16a34a]" : "bg-[#cbd5e1]"
                      }`}
                    />
                    <span className="text-sm font-medium text-[#0f172a]">{eng.name}</span>
                    <span className="font-mono text-[11px] text-[#6b7487]">{eng.protocol}</span>
                    {hasEnvKey && !eng.apiKey.trim() && (
                      <span className="rounded bg-[#f0fdf4] px-2 py-0.5 font-mono text-[10px] font-medium text-[#15803d]">
                        .env.local 已配置
                      </span>
                    )}
                    {eng.supportsCitations && (
                      <span className="rounded bg-[#eef2ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                        返回真实引用源
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#4b5565]">
                      <input
                        type="checkbox"
                        checked={eng.enabledForProbe}
                        onChange={(e) =>
                          updateEngine(eng.id, { enabledForProbe: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-[#1d4ed8]"
                      />
                      <span>参与多引擎探测</span>
                    </label>

                    <button
                      onClick={() => handleTest(eng)}
                      disabled={testingId === eng.id || !canTest}
                      className="flex h-7 items-center gap-1 rounded-md border border-black/[0.1] bg-white px-2.5 text-xs text-[#111827] transition-colors duration-150 hover:bg-[#f1f5f9] disabled:opacity-40"
                    >
                      {testingId === eng.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5 text-[#6b7487]" strokeWidth={1.5} />
                      )}
                      <span>测试连通</span>
                    </button>
                  </div>
                </div>

                <p className="mt-1 text-xs text-[#6b7487]">{eng.note}</p>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#6b7487]">Base URL</span>
                    <input
                      value={eng.baseUrl}
                      onChange={(e) => updateEngine(eng.id, { baseUrl: e.target.value })}
                      className="h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-xs text-[#111827] outline-none focus:border-[#1d4ed8]"
                    />
                  </label>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#6b7487]">模型 / Endpoint ID</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCustomModelMode((prev) => ({
                            ...prev,
                            [eng.id]: !(prev[eng.id] || !eng.availableModels.includes(eng.model)),
                          }))
                        }
                        className="text-[11px] text-[#1d4ed8] hover:underline"
                      >
                        {customModelMode[eng.id] || !eng.availableModels.includes(eng.model)
                          ? "选预设"
                          : "手动输入"}
                      </button>
                    </div>
                    {customModelMode[eng.id] || !eng.availableModels.includes(eng.model) ? (
                      <input
                        value={eng.model}
                        onChange={(e) => updateEngine(eng.id, { model: e.target.value })}
                        placeholder={
                          eng.id === "doubao"
                            ? "模型名或火山方舟 ep-xxxx"
                            : "输入自定义模型 ID"
                        }
                        className="h-8 w-full rounded-lg border border-[#1d4ed8]/40 bg-white px-2.5 font-mono text-xs text-[#111827] outline-none focus:border-[#1d4ed8]"
                      />
                    ) : (
                      <select
                        value={eng.model}
                        onChange={(e) => updateEngine(eng.id, { model: e.target.value })}
                        className="h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2 font-mono text-xs text-[#111827] outline-none focus:border-[#1d4ed8]"
                      >
                        {eng.availableModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <label className="space-y-1">
                    <span className="text-[11px] text-[#6b7487]">
                      API Key（仅存本机浏览器）
                    </span>
                    <input
                      type="password"
                      value={eng.apiKey}
                      onChange={(e) => updateEngine(eng.id, { apiKey: e.target.value })}
                      placeholder={eng.id === "ollama" ? "本地无需密钥" : "sk-... / Key"}
                      className="h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-xs text-[#111827] outline-none focus:border-[#1d4ed8]"
                    />
                  </label>
                </div>

                {fb && (
                  <div
                    className={`mt-2.5 rounded-lg px-3 py-1.5 text-xs ${
                      fb.ok
                        ? "bg-[#f0fdf4] text-[#15803d]"
                        : "bg-[#fef2f2] text-[#dc2626]"
                    }`}
                  >
                    {fb.msg}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-black/[0.08] bg-[#f8fafc] px-6 py-3.5">
          <span className="text-xs text-[#6b7487]">
            所有引擎均可独立开关，也可在 <code className="font-mono text-[#111827]">.env.local</code> 持久化配置
          </span>
          <button
            onClick={() => {
              setSavedFlash(true);
              setTimeout(() => {
                setSavedFlash(false);
                setLlmModalOpen(false);
              }, 300);
            }}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-[#0f172a] px-4 text-xs font-medium text-white hover:bg-[#1e293b]"
          >
            {savedFlash ? <Check className="h-4 w-4" strokeWidth={1.75} /> : null}
            <span>{savedFlash ? "已保存" : "保存并生效"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
