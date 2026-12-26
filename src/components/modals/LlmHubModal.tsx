"use client";
import { savedLocally } from "@/store/workspaceStorage";

import { productFetch } from "@/lib/business/client";
import { readUsageJson } from "@/lib/geo/usageLedger";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Download, Globe, Loader2, PlugZap, Plus, Trash2, Upload, X } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import { getActiveCreatorGateways, getActiveMediaGateways } from "@/data/gatewayTemplates";
import type { MediaAccount, RetrievalMode, TextEngineConfig, WebSearchProvider } from "@/types/geo";
import { hasModelId, isEngineConfigured, usesArkBotId, usesProviderOrigin, nativeSearchPreset, requestsProbeSearch } from "@/data/engines";
import { EngineModelPicker } from "./EngineModelPicker";
import { Api5118ConfigCard } from "@/components/admin/Api5118ConfigCard";
import { ScopeDot } from "@/components/ui/ScopeMark";

function ApiKeyField({ engine, onCommit }: { engine: TextEngineConfig; onCommit: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const update = useGeoStore((s) => s.updateEngine);
  const commit = (value: string) => {
    const apiKey = value.trim();
    if (apiKey !== engine.apiKey) {
      update(engine.id, { apiKey });
      if (apiKey && !usesArkBotId(engine)) void useGeoStore.getState().syncEngineModels(engine.id);
    }
    setDraft(null);
    onCommit();
  };
  return (
    <label className="min-w-0 space-y-1">
      <span className="text-xs font-semibold text-[var(--ink-1)]">API Key</span>
      <input type="password" autoComplete="off" spellCheck={false} value={draft ?? engine.apiKey}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        onPaste={(e) => {
          const value = e.clipboardData.getData("text");
          if (value.trim()) { e.preventDefault(); commit(value); }
        }}
        placeholder={engine.id === "ollama" ? "本地模型可留空" : `粘贴 ${engine.shortName} 的 API Key`}
        className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-white px-2.5 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]" />
    </label>
  );
}

export function LlmHubModal({ asPage = false, initialProvider = "" }: { asPage?: boolean; initialProvider?: string }) {
  const {
    llmModalOpen,
    setLlmModalOpen,
    engines,
    envConfiguredIds,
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
  const [selectedProvider, setSelectedProvider] = useState(initialProvider);
  const [newAccPlatform, setNewAccPlatform] = useState<MediaAccount["platform"]>("知乎");
  const [newAccName, setNewAccName] = useState("");
  const [newAccId, setNewAccId] = useState("");
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [testFeedback, setTestFeedback] = useState<Record<string, { engine: TextEngineConfig; ok: boolean; msg: string }>>({});
  const [editingConnection, setEditingConnection] = useState("");
  const [lastEdited, setLastEdited] = useState("");
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    if (asPage || !llmModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLlmModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [asPage, llmModalOpen, setLlmModalOpen]);

  if (!asPage && !llmModalOpen) return null;

  const enabledEngines = engines.filter((e) => e.enabledForProbe);
  const hasWebProbe = enabledEngines.some(requestsProbeSearch);
  const hasNoneProbe = enabledEngines.some((e) => !requestsProbeSearch(e));

  const handleExportBackup = () => {
    const json = exportWorkspaceBackup();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flygeo-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice("已导出品牌、问句与原文。备份含业务资料，请妥善保管。");
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data?.brands) || !data.brands.length) throw Error("未找到可恢复的品牌。");
      const list = [
        ["brands", "品牌"],
        ["prompts", "问题"],
        ["probes", "原文"],
        ["articles", "稿件"],
        ["actionItems", "行动"],
        ["reputations", "口碑"],
        ["questionSources", "原话来源"],
        ["keywordAssets", "关键词"],
        ["keywordImportBatches", "导入批次"],
        ["customSkills", "技能"],
      ]
        .filter(([key]) => Array.isArray(data[key]))
        .map(([key, label]) => label + " " + data[key].length);
      if (data.siteAudits) list.push("体检 " + Object.keys(data.siteAudits).length);
      const legacy = data.brands.some((b: { alertWebhook?: unknown }) => b?.alertWebhook)
        ? "旧备份含通知配置，将跳过该字段。请按敏感文件保管。\n"
        : "";
      if (
        !confirm(
          legacy +
            "将替换当前工作区以下内容，建议先导出备份。\\n" +
            list.join(" · ") +
            "\\n保留本机模型与通知配置。确认导入？",
        )
      )
        return;
      const res = importWorkspaceBackup(text);
      if (res.ok) await savedLocally();
      setBackupNotice(res.message);
    } catch (e) {
      setBackupNotice(
        e instanceof SyntaxError ? "备份格式无效。" : e instanceof Error ? e.message : "导入失败",
      );
    }
  };

  const providers = asPage ? engines.filter((e) => e.id !== "doubao-web") : engines;
  const providerId = selectedProvider || (asPage && primaryEngineId === "doubao-web" ? "doubao" : primaryEngineId);
  const selectedEngine = providers.find((e) => e.id === providerId) || providers[0];
  const visibleEngines = asPage ? [selectedEngine] : engines.filter((e) => e.market === marketFilter);
  const Heading = asPage ? "h1" : "h2";

  const handleTest = async (initial: TextEngineConfig) => {
    let engine = initial;
    setTesting((prev) => ({ ...prev, [engine.id]: true }));
    try {
      const state = useGeoStore.getState();
      if (!state.modelCatalogs[engine.id] && !state.modelSyncStatus[engine.id]?.error && !usesArkBotId(engine)) {
        await state.syncEngineModels(engine.id);
      }
      const latest = useGeoStore.getState().engines.find((e) => e.id === initial.id);
      if (!latest || latest.apiKey !== initial.apiKey || latest.baseUrl !== initial.baseUrl) return;
      engine = latest;
      if (!hasModelId(engine)) throw new Error("此账户尚无可测试的文字模型。");
      const res = await productFetch("/api/geo/test-engine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ engine }),
      });
      const data = await readUsageJson(res);
      setTestFeedback((prev) => ({
        ...prev,
        [engine.id]: { engine, ok: res.ok && Boolean(data.ok), msg: data.message || "测试完成" },
      }));
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [engine.id]: {
          engine,
          ok: false,
          msg: err instanceof Error ? err.message : "连接异常",
        },
      }));
    } finally {
      setTesting((prev) => ({ ...prev, [engine.id]: false }));
    }
  };

  return (
    <div
      className={asPage ? "mx-auto w-full max-w-3xl px-4 py-5 sm:px-6 sm:py-7" : "fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink-1)]/45 p-4 backdrop-blur-[2px]"}
      role={asPage ? undefined : "dialog"}
      aria-label={asPage ? undefined : "模型与集成设置"}
      aria-modal={asPage ? undefined : true}
    >
      <div className={asPage ? "fg-card flex w-full min-w-0 flex-col overflow-hidden" : "flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-lg)]"}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
          <div>
            <Heading className="text-lg font-semibold text-[var(--ink-1)]">
              {asPage ? "模型 API 设置" : "多文字大模型与 AI 搜索引擎配置中心"}
            </Heading>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">
              粘贴 API Key 后会自动保存，并从服务商目录选好模型。需要时可以在下方更换。
            </p>
          </div>
          {!asPage && <button
            onClick={() => setLlmModalOpen(false)}
            aria-label="关闭配置窗口"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>}
        </div>

        {/* Primary Consultant Selector + Market Filter */}
        {asPage ? (
          <label className="block space-y-1.5 px-4 pt-4 text-sm font-medium text-[var(--ink-1)] sm:px-6">
            <span>模型服务商</span>
            <select
              value={selectedEngine.id}
              onChange={(e) => { setSelectedProvider(e.target.value); setSavedFlash(false); }}
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-sm"
            >
              {providers.map((engine) => <option key={engine.id} value={engine.id}>{engine.name}</option>)}
            </select>
          </label>
        ) : (<div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--panel-2)] px-6 py-3">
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
                  {e.name}（{isEngineConfigured(e, envConfiguredIds) ? "Live" : "Demo"}）
                </option>
              ))}
            </select>
          </label>
        </div>)}

        {/* Engine Cards List OR External Search / Publish Integrations */}
        <div className={asPage ? "space-y-3 p-4 sm:px-6" : "flex-1 space-y-3 overflow-y-auto p-6"}>
          {!asPage && marketFilter === "integrations" ? (
            <div className="space-y-5 text-xs">
              {/* 1. Web Search & Enterprise Registry Lookup */}
              <div className="fg-card space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--ink-1)]">
                      建档联网检索 & 关键词雷达搜索源
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">
                      DeepSeek API Key 可用于 <code className="font-mono">/v1/tools/search</code> 与 <code className="font-mono">/v1/tools/fetch</code>。也可配置博查、Tavily 或 Serper。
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

                {/* 5118 Official API Integration */}
                <div className="mt-3 border-t border-[var(--border)] pt-3">
                  <Api5118ConfigCard compact />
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
              {!asPage && (!hasWebProbe || !hasNoneProbe) && enabledEngines.length > 0 && (
                <div className="rounded-xl border border-[var(--warn)]/25 bg-[var(--warn-soft)] px-4 py-2.5 text-xs text-[var(--warn)]">
                  <strong>跨模型诊断建议：</strong>
                  当前启用引擎{!hasWebProbe ? "全部为「不联网」侧，缺少联网检索引擎" : "全部为「联网检索」侧，缺少纯内参对照引擎"}
                  。同时勾选联网引擎与不联网引擎后，可比较两侧的回答。
                </div>
              )}

              {visibleEngines.map((eng) => {
            const hasEnvKey = envConfiguredIds.includes(eng.id) && usesProviderOrigin(eng);
            const configured = isEngineConfigured(eng, envConfiguredIds);
            const canTest = hasModelId(eng) && Boolean(eng.baseUrl.trim()) && (Boolean(eng.apiKey.trim()) || hasEnvKey || eng.id === "ollama");
            const previous = testFeedback[eng.id];
            const fb = previous && previous.engine.model === eng.model && previous.engine.baseUrl === eng.baseUrl &&
              previous.engine.apiKey === eng.apiKey ? previous : undefined;
            const finishConnectionEdit = () => { setEditingConnection(""); setLastEdited(eng.id); };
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
                    {!asPage && !nativeSearchPreset(eng) && <button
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
                    </button>}
                    {!asPage && <span className="font-mono text-[11px] text-[var(--ink-3)]">{eng.protocol}</span>}
                    {hasEnvKey && !eng.apiKey.trim() && (
                      <span className="rounded bg-[var(--up-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--up)]">
                        .env.local 已配置
                      </span>
                    )}
                    {!asPage && eng.supportsCitations && (
                      <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                        返回引用源
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    {(!asPage || eng.id === "ollama") && <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ink-2)]">
                      <input
                        type="checkbox"
                        checked={eng.enabledForProbe}
                        onChange={(e) =>
                          updateEngine(eng.id, { enabledForProbe: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span>参与多引擎探测</span>
                    </label>}

                    <button
                      onClick={() => handleTest(eng)}
                      disabled={testing[eng.id] || !canTest}
                      className="flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-white px-2.5 text-xs text-[var(--ink-1)] transition-colors duration-150 hover:bg-[var(--panel-2)] disabled:opacity-40"
                    >
                      {testing[eng.id] ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
                      )}
                      <span>测试连通</span>
                    </button>
                  </div>
                </div>

                {!asPage && <p className="mt-1 text-xs text-[var(--ink-3)]">{eng.note}</p>}
                {nativeSearchPreset(eng) && (
                  <label className="mt-2 flex items-start gap-2 text-xs leading-5 text-[var(--ink-2)]">
                    <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={requestsProbeSearch(eng)}
                      disabled={!eng.apiKey.trim()} onChange={event => updateEngine(eng.id, {
                        retrievalMode: event.target.checked ? "web" : "none", probeWebSearch: event.target.checked,
                      })} />
                    <span>启用原生联网探测（仅自有密钥，服务商可能另收费）
                      <span className="block text-[var(--ink-3)]">适用于该连接的页面探测和复测，含追加模型。实际是否搜索及引用以响应为准。</span>
                    </span>
                  </label>
                )}

                <div className={asPage ? "mt-3 grid gap-3" : "mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"}>
                  <ApiKeyField engine={eng} onCommit={finishConnectionEdit} />
                  {!asPage && <label className="space-y-1">
                    <span className="text-xs font-semibold text-[var(--ink-1)]">Base URL</span>
                    <input
                      key={eng.baseUrl}
                      defaultValue={eng.baseUrl}
                      onFocus={() => setEditingConnection(eng.id)}
                      onBlur={(e) => { updateEngine(eng.id, { baseUrl: e.currentTarget.value.trim() }); finishConnectionEdit(); }}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-white px-2.5 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                    />
                    <span className="text-xs text-[var(--ink-3)]">更换服务地址的域名、协议或端口后，请重新填写密钥。</span>
                  </label>}

                  <div className={asPage ? "min-w-0" : "min-w-0 sm:col-span-2"}>
                    {eng.id === "hunyuan" && eng.baseUrl.startsWith("https://api.hunyuan.cloud.tencent.com/") && (
                      <p className="mb-2 text-xs text-[var(--ink-2)]">粘贴新的腾讯 TokenHub Key 后，将自动切换至 TokenHub。</p>
                    )}
                    <EngineModelPicker engine={eng} hasEnvKey={hasEnvKey}
                      autoSync={editingConnection !== eng.id && (asPage ? !llmModalOpen : lastEdited === eng.id)} />
                  </div>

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
            {asPage && (
              <div className="pt-2">
                <Api5118ConfigCard />
              </div>
            )}
            </>
          )}
        </div>

        {/* Footer with Safe Backup Export/Import */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--panel-2)] px-6 py-3.5">
          {asPage ? (
            <div className="flex flex-wrap gap-4 text-xs font-medium text-[var(--accent)]">
              <button type="button" onClick={() => setLlmModalOpen(true)}>更多模型与集成设置</button>
              <Link href="/probes">前往监测题库</Link>
            </div>
          ) : (<div className="flex flex-wrap items-center gap-2">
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
                排除模型密钥和群机器人地址，仍含品牌资料、原文及核验备注。
              </span>
            )}
          </div>)}
          {!asPage && <button
            onClick={() => {
              setSavedFlash(true);
              setTimeout(() => {
                setSavedFlash(false);
                if (!asPage) setLlmModalOpen(false);
              }, asPage ? 1500 : 300);
            }}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            {savedFlash ? <Check className="h-4 w-4" strokeWidth={1.75} /> : null}
            <span>{savedFlash ? "已保存" : "保存并生效"}</span>
          </button>}
        </div>
      </div>
    </div>
  );
}
