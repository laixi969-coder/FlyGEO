"use client";

import { useEffect, useId, useState } from "react";
import { RefreshCw } from "lucide-react";
import { usesArkBotId, usesProviderOrigin } from "@/data/engines";
import { useGeoStore } from "@/store/useGeoStore";
import type { TextEngineConfig } from "@/types/geo";

const refreshInterval = 60 * 60 * 1000;
const fieldClass = "h-9 w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-white px-2 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]";

export function EngineModelPicker({ engine, hasEnvKey, autoSync }: {
  engine: TextEngineConfig;
  hasEnvKey: boolean;
  autoSync: boolean;
}) {
  const { id, baseUrl, apiKey, model } = engine;
  const fieldId = useId();
  const [filter, setFilter] = useState("");
  const catalog = useGeoStore((s) => s.modelCatalogs[id]);
  const status = useGeoStore((s) => s.modelSyncStatus[id]);
  const sync = useGeoStore((s) => s.syncEngineModels);
  const update = useGeoStore((s) => s.updateEngine);
  const bot = usesArkBotId(engine);
  const hasAddress = /^https?:\/\//i.test(baseUrl.trim()) && URL.canParse(baseUrl);
  const needsKey = usesProviderOrigin(engine) && id !== "openrouter" && id !== "ollama" && !apiKey.trim() && !hasEnvKey;
  const canSync = hasAddress && !needsKey && !bot;
  const models = catalog?.ids ?? engine.availableModels;
  const searchable = !bot && models.length > 25;
  const query = searchable ? filter.trim().toLowerCase() : "";
  const visibleModels = query ? models.filter((value) => value.toLowerCase().includes(query)) : models;
  const syncedAt = catalog?.syncedAt ?? 0;

  useEffect(() => {
    if (!autoSync || !canSync || status?.loading || status?.error) return;
    const delay = Math.max(300, syncedAt + refreshInterval - Date.now());
    const timer = window.setTimeout(() => { void sync(id); }, delay);
    return () => window.clearTimeout(timer);
  }, [id, baseUrl, apiKey, autoSync, canSync, syncedAt, status?.loading, status?.error, sync]);

  if (bot) return <p className="text-xs text-[var(--ink-2)]">已有应用 · {model || "未配置"}</p>;

  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={fieldId} className="text-xs font-semibold text-[var(--ink-1)]">
          当前模型
        </label>
        <button type="button" onClick={() => { void sync(id); }} disabled={!canSync || status?.loading}
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline disabled:cursor-default disabled:text-[var(--ink-3)]">
          <RefreshCw aria-hidden="true" className={`h-3 w-3 ${status?.loading ? "animate-spin" : ""}`} />
          {status?.loading ? "同步中…" : "同步模型"}
        </button>
      </div>
      {searchable && <input type="search" aria-label="筛选模型 ID" placeholder="输入名称筛选模型 ID"
        value={filter} onChange={(e) => setFilter(e.target.value)} className={fieldClass} />}
      <select id={fieldId} value={model} disabled={!models.length && !model}
        onChange={(e) => update(id, { model: e.target.value })} className={fieldClass}>
        {!model && <option value="">{catalog ? "暂无可用模型" : "等待自动匹配"}</option>}
        {model && !visibleModels.includes(model) && <option value={model}>{model}（当前已选）</option>}
        {visibleModels.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
      <p className="text-xs text-[var(--ink-3)]" role="status">
        {catalog ? `服务商目录 · ${models.length} 个模型 · ${new Date(catalog.syncedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 同步`
          : needsKey ? "填写 API Key 后自动匹配" : "内置预设 · 尚未同步"}
      </p>
      {catalog && models.length === 0 && <p className="text-xs text-[var(--ink-2)]">此账户暂未返回可用的文字模型。请在服务商开通模型后重新同步。</p>}
      {query && visibleModels.length === 0 && <p className="text-xs text-[var(--ink-2)]">没有匹配的模型 ID。</p>}
      {status?.error && <p role="alert" className="text-xs text-[var(--down)]">{status.error}</p>}
    </div>
  );
}
