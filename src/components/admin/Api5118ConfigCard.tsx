"use client";

import { productFetch } from "@/lib/business/client";
import { readUsageJson } from "@/lib/geo/usageLedger";
import React, { useEffect, useState } from "react";
import { CheckCircle2, Database, Loader2, PlugZap, XCircle } from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";

const ENDPOINT_PRESETS = [
  {
    label: "默认：海量长尾词挖掘（/word/getlongtail）",
    url: "https://apis.5118.com/word/getlongtail",
  },
  {
    label: "需求图谱关联脑图（/naotu/related）",
    url: "https://apis.5118.com/naotu/related",
  },
];

interface Api5118ConfigCardProps {
  compact?: boolean;
  onAudit?: (action: string, detail: string) => void;
  onNotice?: (msg: string) => void;
}

export function Api5118ConfigCard({
  compact = false,
  onAudit,
  onNotice,
}: Api5118ConfigCardProps) {
  const { integrations, updateIntegrations } = useGeoStore();
  const [envConfigured, setEnvConfigured] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [testSeed, setTestSeed] = useState("咖啡机");

  useEffect(() => {
    productFetch("/api/geo/env-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.api5118EnvConfigured === "boolean") {
          setEnvConfigured(d.api5118EnvConfigured);
        }
      })
      .catch(() => undefined);
  }, []);

  const localKey = (integrations.api5118Key || "").trim();
  const isConfigured = Boolean(localKey || envConfigured);

  const handleKeyChange = (val: string) => {
    updateIntegrations({ api5118Key: val });
    setTestResult(null);
  };

  const handleEndpointChange = (val: string) => {
    updateIntegrations({ api5118Endpoint: val });
    setTestResult(null);
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await productFetch("/api/geo/keyword-mining", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "5118",
          seedKeyword: testSeed.trim() || "咖啡机",
          api5118Mode: integrations.api5118Endpoint?.includes("naotu") ? "naotu" : "longtail",
          integrations,
        }),
      });
      const data = await readUsageJson(res);
      if (!res.ok) {
        setTestResult({ ok: false, msg: data.error || `连通测试失败（HTTP ${res.status}）` });
      } else {
        const count = Array.isArray(data.items) ? data.items.length : 0;
        const msg = `连接成功！种子词「${testSeed.trim() || "咖啡机"}」返回 ${count} 条 5118 分解关键词。`;
        setTestResult({ ok: true, msg });
        onAudit?.("测试 5118 开放平台 API", msg);
        onNotice?.(msg);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        msg: err instanceof Error ? err.message : "网络异常，无法连接 apis.5118.com",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className={compact ? "space-y-3 text-xs" : "fg-card space-y-4 p-5 text-xs"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-[var(--ink-1)]">
              5118 营销大数据开放平台 API（关键词 / 长尾词 / 需求图谱）
            </h3>
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--ink-3)]">
            在 5118 官网「API 商城 → 我的 API」购买并获取 <code className="font-mono">Authorization</code> API Key 后填入下方（也可在服务端 <code className="font-mono">.env.local</code> 中配置 <code className="font-mono">API_5118_KEY</code>）。全站「关键词雷达 / 品类导入 / 监测题库」将立即生效。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-medium ${
              isConfigured
                ? "bg-[var(--up-soft)] text-[var(--up)]"
                : "bg-[var(--panel-2)] text-[var(--ink-3)]"
            }`}
          >
            {localKey
              ? "已配置 Key"
              : envConfigured
                ? "已由 .env.local 注入"
                : "未配置（开源拓词仍可用）"}
          </span>
          <span className="rounded-md bg-[var(--panel-2)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ink-3)]">
            apis.5118.com
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="font-medium text-[var(--ink-2)]">5118 API Key（Authorization）</span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={integrations.api5118Key || ""}
            onChange={(e) => handleKeyChange(e.target.value)}
            onBlur={() => {
              if (integrations.api5118Key?.trim()) {
                onAudit?.("配置 5118 API Key", "已更新 5118 开放平台 Authorization Key");
                onNotice?.("已保存 5118 API Key");
              }
            }}
            placeholder={
              envConfigured
                ? "已检测到 .env.local API_5118_KEY（留空即使用环境变量）"
                : "粘贴 5118 API Key（如：XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX）"
            }
            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
          />
        </label>

        <label className="block space-y-1">
          <span className="font-medium text-[var(--ink-2)]">
            官方接口地址（仅限 apis.5118.com，留空按模式自动切换）
          </span>
          <input
            value={integrations.api5118Endpoint || ""}
            onChange={(e) => handleEndpointChange(e.target.value)}
            placeholder="https://apis.5118.com/word/getlongtail"
            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)] focus:bg-[var(--bg)]"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--ink-3)]">快速填入官方端点：</span>
          {ENDPOINT_PRESETS.map((preset) => (
            <button
              key={preset.url}
              type="button"
              onClick={() => handleEndpointChange(preset.url)}
              className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                integrations.api5118Endpoint === preset.url
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--panel-2)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              {preset.label}
            </button>
          ))}
          {integrations.api5118Endpoint && (
            <button
              type="button"
              onClick={() => handleEndpointChange("")}
              className="text-[11px] text-[var(--ink-3)] hover:text-[var(--ink-1)]"
            >
              恢复默认
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <input
            value={testSeed}
            onChange={(e) => setTestSeed(e.target.value)}
            placeholder="测试种子词"
            className="h-8 w-28 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2 text-xs outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            disabled={testing || !isConfigured}
            onClick={handleTest}
            className="fg-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45"
          >
            {testing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlugZap className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
            )}
            <span>{testing ? "测试中..." : "测试 5118 连通"}</span>
          </button>
        </div>
      </div>

      {testResult && (
        <div
          className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
            testResult.ok
              ? "bg-[var(--up-soft)] text-[var(--up)]"
              : "bg-[var(--down-soft)] text-[var(--down)]"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{testResult.msg}</span>
        </div>
      )}
    </section>
  );
}
