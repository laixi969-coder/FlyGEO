"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Download, Globe, Loader2, PlugZap, Plus, Trash2, Upload, X } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import { getActiveCreatorGateways, getActiveMediaGateways } from "@/data/gatewayTemplates";
import type { MediaAccount, RetrievalMode, TextEngineConfig, WebSearchProvider } from "@/types/geo";
import { ScopeDot } from "@/components/ui/ScopeMark";

export function LlmHubModal() {
  const {
    llmModalOpen,
    setLlmModalOpen,
    engines,
    primaryEngineId,
    setPrimaryEngineId,
    updateEngine,
    integrations,
    updateIntegrations,
    distributionGateways,
    mediaAccounts,
    addMediaAccount,
    deleteMediaAccount,
    exportWorkspaceBackup,
    importWorkspaceBackup,
  } = useGeoStore();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [marketFilter, setMarketFilter] = useState<"domestic" | "global" | "integrations">("domestic");
  const [newAccPlatform, setNewAccPlatform] = useState<MediaAccount["platform"]>("知乎");
  const [newAccName, setNewAccName] = useState("");
  const [newAccId, setNewAccId] = useState("");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [customModelMode, setCustomModelMode] = useState<Record<string, boolean>>({});
  const [envConfiguredIds, setEnvConfiguredIds] = useState<string[]>([]);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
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

  useEffect(() => {
    if (!llmModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLlmModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [llmModalOpen, setLlmModalOpen]);

  if (!llmModalOpen) return null;

  const isEngineConfigured = (e: TextEngineConfig) =>
    e.id === "ollama"
      ? Boolean(e.enabledForProbe && e.baseUrl.trim())
      : Boolean(e.apiKey.trim()) || envConfiguredIds.includes(e.id);

  const enabledEngines = engines.filter((e) => e.enabledForProbe);
  const hasWebProbe = enabledEngines.some((e) => (e.retrievalMode || "none") === "web");
  const hasNoneProbe = enabledEngines.some((e) => (e.retrievalMode || "none") === "none");

  const handleExportBackup = () => {
    const json = exportWorkspaceBackup();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flygeo-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice("已导出全部品牌、事实卡、问句与探测备份（已自动剥离 API Key）");
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = importWorkspaceBackup(text);
    setBackupNotice(res.message);
    e.target.value = "";
  };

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-lg)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--ink-1)]">
              多文字大模型与 AI 搜索引擎配置中心
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">
              填入任意一个或多个大模型 Key 即自动切换为真实在线 GEO 探测（未填 Key 的引擎自动保持本地 Demo 模拟）
            </p>
          </div>
          <button
            onClick={() => setLlmModalOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Primary Consultant Selector + Market Filter */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--panel-2)] px-6 py-3">
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-white p-0.5">
            <button
              onClick={() => setMarketFilter("domestic")}
              className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ${
                marketFilter === "domestic"
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              国内 AI 引擎（豆包 / DeepSeek / 通义 / Kimi / 元宝 / GLM / 文心 / Ollama）
            </button>
            <button
              onClick={() => setMarketFilter("global")}
              className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ${
                marketFilter === "global"
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              海外引擎（ChatGPT / Gemini / Claude / Perplexity）
            </button>
            <button
              onClick={() => setMarketFilter("integrations")}
              className={`h-8 rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ${
                marketFilter === "integrations"
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              联网搜索 / 发稿 API / 媒体账号
            </button>
          </div>

          <label className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
            <span>主控顾问与撰稿引擎</span>
            <select
              value={primaryEngineId}
              onChange={(e) => setPrimaryEngineId(e.target.value)}
              className="h-8 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 text-xs font-medium text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
            >
              {engines.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}（{isEngineConfigured(e) ? "Live" : "Demo"}）
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Engine Cards List OR External Search / Publish Integrations */}
        <div className="flex-1 space-y-3 overflow-y-auto p-6">
          {marketFilter === "integrations" ? (
            <div className="space-y-5 text-xs">
              {/* 1. Web Search & Enterprise Registry Lookup */}
              <div className="fg-card space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--ink-1)]">
                      建档联网检索 & 关键词雷达搜索源
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">
                      填入 DeepSeek API Key 即可原生免费复用 <code className="font-mono">/v1/tools/search</code> 与 <code className="font-mono">/v1/tools/fetch</code>；也可按需补充博查 / Tavily / Serper
                    </p>
                  </div>
                  <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--accent)]">
                    DeepSeek V4 Flash 已内置
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="font-medium text-[var(--ink-2)]">优先搜索通道</span>
                    <select
                      value={integrations.searchProvider}
                      onChange={(e) =>
                        updateIntegrations({ searchProvider: e.target.value as WebSearchProvider })
                      }
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs text-[var(--ink-1)] outline-none"
                    >
                      <option value="auto">自动优选（DeepSeek 原生 → 博查 → Tavily → Serper）</option>
                      <option value="deepseek">DeepSeek 原生 /v1/tools/search</option>
                      <option value="bocha">博查 Bocha 中文联网搜索</option>
                      <option value="tavily">Tavily AI Search</option>
                      <option value="serper">Serper (Google Search)</option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="font-medium text-[var(--ink-2)]">博查 Bocha API Key（可选）</span>
                    <input
                      type="password"
                      value={integrations.bochaApiKey}
                      onChange={(e) => updateIntegrations({ bochaApiKey: e.target.value })}
                      placeholder="sk-xxxx（也支持 .env.local BOCHA_API_KEY）"
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs outline-none focus:border-[var(--accent)]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="font-medium text-[var(--ink-2)]">Tavily API Key（可选）</span>
                    <input
                      type="password"
                      value={integrations.tavilyApiKey}
                      onChange={(e) => updateIntegrations({ tavilyApiKey: e.target.value })}
                      placeholder="tvly-xxxx（也支持 TAVILY_API_KEY）"
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs outline-none focus:border-[var(--accent)]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="font-medium text-[var(--ink-2)]">Serper API Key（可选）</span>
                    <input
                      type="password"
                      value={integrations.serperApiKey}
                      onChange={(e) => updateIntegrations({ serperApiKey: e.target.value })}
                      placeholder="Google 搜索 Key（也支持 SERPER_API_KEY）"
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                </div>
              </div>

              {/* 2. Multi-Gateway Media Publishing & Creator Fulfillment Hub */}
              <div className="fg-card space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--ink-1)]">
                      发稿与达人履约多网关 API（统一在管理后台配置，支持多个）
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">
                      支持同时接入国内聚合发稿（媒介盒子/软文街等）、海外 PR（EIN/Accesswire）、WordPress / Ghost 直发，以及飞书/企微/钉钉履约派单群
                    </p>
                  </div>
                  <Link
                    href="/admin?tab=gateways"
                    onClick={() => setLlmModalOpen(false)}
                    className="fg-btn-primary inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-xs font-medium"
                  >
                    <PlugZap className="h-3.5 w-3.5" />
                    <span>前往后台管理多个 API 网关</span>
                  </Link>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded-md bg-[var(--panel-2)] px-2.5 py-1 text-[var(--ink-2)]">
                    已启用发稿网关：
                    <strong className="ml-1 font-mono text-[var(--accent)]">
                      {getActiveMediaGateways(distributionGateways).length}
                    </strong>
                  </span>
                  <span className="rounded-md bg-[var(--panel-2)] px-2.5 py-1 text-[var(--ink-2)]">
                    已启用达人履约网关：
                    <strong className="ml-1 font-mono text-[var(--up)]">
                      {getActiveCreatorGateways(distributionGateways).length}
                    </strong>
                  </span>
                  {distributionGateways
                    .filter((g) => g.enabled && g.endpointUrl?.trim())
                    .map((g) => (
                      <span
                        key={g.id}
                        className="rounded-md border border-[var(--up)]/25 bg-[var(--up-soft)] px-2 py-0.5 font-medium text-[var(--up)]"
                      >
                        {g.name}
                      </span>
                    ))}
                </div>

                <details className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)]/50 px-3 py-2">
                  <summary className="cursor-pointer text-[11.5px] font-medium text-[var(--ink-2)]">
                    快速单一 Webhook 兜底配置（兼容旧版，推荐使用上方「管理后台多网关」）
                  </summary>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="block space-y-1">
                      <span className="font-medium text-[var(--ink-2)]">渠道商 / 网关名称</span>
                      <input
                        value={integrations.mediaPublishProviderName}
                        onChange={(e) =>
                          updateIntegrations({ mediaPublishProviderName: e.target.value })
                        }
                        placeholder="例：媒介盒子 / 自有 WordPress"
                        className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-medium text-[var(--ink-2)]">POST 接收地址（HTTPS）</span>
                      <input
                        value={integrations.mediaPublishWebhookUrl}
                        onChange={(e) =>
                          updateIntegrations({ mediaPublishWebhookUrl: e.target.value })
                        }
                        placeholder="https://api.example.com/v1/publish"
                        className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 font-mono text-xs outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-medium text-[var(--ink-2)]">Bearer Token（可选）</span>
                      <input
                        type="password"
                        value={integrations.mediaPublishToken}
                        onChange={(e) => updateIntegrations({ mediaPublishToken: e.target.value })}
                        placeholder="Authorization Bearer Token"
                        className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 font-mono text-xs outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                  </div>
                </details>
              </div>

              {/* 3. Own Media Accounts Registry */}
              <div className="fg-card space-y-3 p-4">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ink-1)]">
                    自有媒体账号登记（用于效果归因与回填校验）
                  </h3>
                  <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">
                    登记知乎、百家号、头条号、搜狐号、公众号等自有发布账号，无需交出账号密码
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={newAccPlatform}
                    onChange={(e) => setNewAccPlatform(e.target.value as MediaAccount["platform"])}
                    className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none"
                  >
                    {(["知乎", "微信公众号", "百家号", "头条号", "搜狐号", "小红书", "B站专栏", "CSDN", "网易号", "企鹅号"] as const).map(
                      (p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      )
                    )}
                  </select>
                  <input
                    value={newAccName}
                    onChange={(e) => setNewAccName(e.target.value)}
                    placeholder="账号名称（如：星澜咖啡官方）"
                    className="h-8 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none focus:border-[var(--accent)]"
                  />
                  <input
                    value={newAccId}
                    onChange={(e) => setNewAccId(e.target.value)}
                    placeholder="平台账号 ID（选填）"
                    className="h-8 w-40 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newAccName.trim()) return;
                      addMediaAccount({
                        platform: newAccPlatform,
                        accountName: newAccName.trim(),
                        accountId: newAccId.trim() || "-",
                      });
                      setNewAccName("");
                      setNewAccId("");
                    }}
                    className="fg-btn-primary inline-flex h-8 items-center gap-1 px-3 text-xs font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" /> 登记
                  </button>
                </div>

                {mediaAccounts.length > 0 && (
                  <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                    {mediaAccounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex items-center justify-between px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                            {acc.platform}
                          </span>
                          <span className="font-medium text-[var(--ink-1)]">{acc.accountName}</span>
                          <span className="font-mono text-[11px] text-[var(--ink-3)]">
                            ID: {acc.accountId}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => deleteMediaAccount(acc.id)}
                          className="text-[var(--ink-3)] hover:text-[var(--down)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {(!hasWebProbe || !hasNoneProbe) && enabledEngines.length > 0 && (
                <div className="rounded-xl border border-[var(--warn)]/25 bg-[var(--warn-soft)] px-4 py-2.5 text-xs text-[var(--warn)]">
                  <strong>跨模型诊断建议：</strong>
                  当前启用引擎{!hasWebProbe ? "全部为「不联网」侧，缺少联网检索引擎" : "全部为「联网检索」侧，缺少纯内参对照引擎"}
                  。建议同时勾选至少 1 个联网引擎（如 DeepSeek V4 Flash / Perplexity / 豆包联网 Bot）与 1 个不联网引擎，以便自动区分「联网侧未提及」与「纯内参未提及」。
                </div>
              )}

              {visibleEngines.map((eng) => {
            const hasEnvKey = envConfiguredIds.includes(eng.id);
            const configured = isEngineConfigured(eng);
            const canTest = Boolean(eng.apiKey.trim()) || hasEnvKey || eng.id === "ollama";
            const fb = testFeedback[eng.id];
            const retMode: RetrievalMode = eng.retrievalMode || (eng.supportsCitations ? "web" : "none");
            return (
              <div
                key={eng.id}
                className="rounded-xl border border-[var(--border)] bg-[var(--panel-2)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <ScopeDot live={Boolean(configured)} />
                    <span className="text-sm font-medium text-[var(--ink-1)]">{eng.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateEngine(eng.id, {
                          retrievalMode: retMode === "web" ? "none" : "web",
                        })
                      }
                      title="点击切换联网检索 / 不联网内参标注"
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors duration-150 ${
                        retMode === "web"
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "bg-[var(--panel-2)] text-[var(--ink-2)]"
                      }`}
                    >
                      {retMode === "web" ? <Globe className="h-3 w-3" strokeWidth={1.5} /> : null}
                      <span>{retMode === "web" ? "联网检索侧" : "不联网内参侧"}</span>
                    </button>
                    <span className="font-mono text-[11px] text-[var(--ink-3)]">{eng.protocol}</span>
                    {hasEnvKey && !eng.apiKey.trim() && (
                      <span className="rounded bg-[var(--up-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--up)]">
                        .env.local 已配置
                      </span>
                    )}
                    {eng.supportsCitations && (
                      <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                        返回引用源
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ink-2)]">
                      <input
                        type="checkbox"
                        checked={eng.enabledForProbe}
                        onChange={(e) =>
                          updateEngine(eng.id, { enabledForProbe: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span>参与多引擎探测</span>
                    </label>

                    <button
                      onClick={() => handleTest(eng)}
                      disabled={testingId === eng.id || !canTest}
                      className="flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-white px-2.5 text-xs text-[var(--ink-1)] transition-colors duration-150 hover:bg-[var(--panel-2)] disabled:opacity-40"
                    >
                      {testingId === eng.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
                      )}
                      <span>测试连通</span>
                    </button>
                  </div>
                </div>

                <p className="mt-1 text-xs text-[var(--ink-3)]">{eng.note}</p>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--ink-3)]">Base URL</span>
                    <input
                      value={eng.baseUrl}
                      onChange={(e) => updateEngine(eng.id, { baseUrl: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-white px-2.5 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--ink-3)]">模型 / Endpoint ID</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCustomModelMode((prev) => ({
                            ...prev,
                            [eng.id]: !(prev[eng.id] || !eng.availableModels.includes(eng.model)),
                          }))
                        }
                        className="text-[11px] text-[var(--accent)] hover:underline"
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
                        className="h-8 w-full rounded-lg border border-[var(--accent)]/40 bg-white px-2.5 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                      />
                    ) : (
                      <select
                        value={eng.model}
                        onChange={(e) => updateEngine(eng.id, { model: e.target.value })}
                        className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-white px-2 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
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
                    <span className="text-[11px] text-[var(--ink-3)]">
                      API Key（仅存本机浏览器）
                    </span>
                    <input
                      type="password"
                      value={eng.apiKey}
                      onChange={(e) => updateEngine(eng.id, { apiKey: e.target.value })}
                      placeholder={eng.id === "ollama" ? "本地无需密钥" : "sk-... / Key"}
                      className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-white px-2.5 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                </div>

                {fb && (
                  <div
                    className={`mt-2.5 rounded-lg px-3 py-1.5 text-xs ${
                      fb.ok
                        ? "bg-[var(--up-soft)] text-[var(--up)]"
                        : "bg-[var(--down-soft)] text-[var(--down)]"
                    }`}
                  >
                    {fb.msg}
                  </div>
                )}
              </div>
            );
          })}
            </>
          )}
        </div>

        {/* Footer with Safe Backup Export/Import */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--panel-2)] px-6 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportBackup}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
            >
              <Download className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
              <span>导出备份 JSON</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--panel-2)]"
            >
              <Upload className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
              <span>导入备份</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportBackup}
              className="hidden"
            />
            {backupNotice ? (
              <span className="text-xs text-[var(--accent)]">{backupNotice}</span>
            ) : (
              <span className="hidden text-xs text-[var(--ink-3)] md:inline">
                备份自动剥离 API Key · 支持 <code className="font-mono text-[var(--ink-1)]">.env.local</code>
              </span>
            )}
          </div>
          <button
            onClick={() => {
              setSavedFlash(true);
              setTimeout(() => {
                setSavedFlash(false);
                setLlmModalOpen(false);
              }, 300);
            }}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            {savedFlash ? <Check className="h-4 w-4" strokeWidth={1.75} /> : null}
            <span>{savedFlash ? "已保存" : "保存并生效"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
