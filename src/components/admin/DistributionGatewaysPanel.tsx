"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Plus,
  Send,
  Star,
  Trash2,
  XCircle,
} from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import {
  GATEWAY_PRESETS,
  getActiveCreatorGateways,
  getActiveMediaGateways,
  getGatewayPresetMeta,
} from "@/data/gatewayTemplates";
import type {
  DistributionGateway,
  GatewayAuthMode,
  GatewayPresetType,
  GatewayScope,
  MediaChannel,
} from "@/types/geo";

const SCOPE_LABELS: Record<GatewayScope, string> = {
  media: "仅媒体发稿",
  creator: "仅达人建联",
  both: "发稿 + 达人通用",
};

const AUTH_LABELS: Record<GatewayAuthMode, string> = {
  bearer: "Bearer Token",
  api_key_header: "自定义 Header Key",
  basic: "Basic Auth (账号/密码)",
  hmac_sign: "HMAC-SHA256 签名",
  none: "无额外鉴权（URL自带凭证）",
};

const MASKED_SECRET = "__FLYGEO_REDACTED__";

const CHANNEL_TYPES: Array<MediaChannel["channelType"]> = ["新闻媒体", "自媒体", "海外媒体"];

export function DistributionGatewaysPanel({
  onNotice,
}: {
  onNotice?: (msg: string) => void;
}) {
  const {
    distributionGateways,
    addDistributionGateway,
    updateDistributionGateway,
    deleteDistributionGateway,
    setDefaultDistributionGateway,
    appendAdminAuditLog,
  } = useGeoStore();

  const [newPreset, setNewPreset] = useState<GatewayPresetType>("cn_meijiehezi");
  const [newName, setNewName] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    if (distributionGateways[0]) init[distributionGateways[0].id] = true;
    return init;
  });
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [testingId, setTestingId] = useState<string | null>(null);

  const activeMediaCount = getActiveMediaGateways(distributionGateways).length;
  const activeCreatorCount = getActiveCreatorGateways(distributionGateways).length;

  const toggleExpand = (id: string) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleAddGateway = () => {
    const meta = getGatewayPresetMeta(newPreset);
    const sameCount = distributionGateways.filter((g) => g.preset === newPreset).length;
    const resolvedName =
      newName.trim() || `${meta.shortLabel} #${sameCount + 1}`;
    const created = addDistributionGateway({
      name: resolvedName,
      preset: newPreset,
      scope: meta.defaultScope,
      enabled: false,
      isDefault: false,
      endpointUrl: meta.defaultEndpointUrl || "",
      authMode: meta.defaultAuthMode,
      apiKey: "",
      apiSecret: "",
      authHeaderName: "X-API-Key",
      defaultChannelTypes: [...meta.defaultChannelTypes],
      publishStatus: newPreset === "wordpress" || newPreset === "ghost" ? "publish" : undefined,
      note: meta.docHint,
    });
    setExpandedIds((prev) => ({ ...prev, [created.id]: true }));
    setNewName("");
    appendAdminAuditLog("新增 API 网关", `${resolvedName}（${meta.shortLabel}）`);
    onNotice?.(
      meta.defaultEndpointUrl
        ? `已新增网关「${resolvedName}」（已预填默认提交地址），填入密钥并开启启用即可`
        : `已新增网关「${resolvedName}」，填写 URL/密钥并开启启用开关即可生效`
    );
  };

  const handleTestGateway = async (gw: DistributionGateway) => {
    if (!gw.endpointUrl?.trim()) {
      onNotice?.(`请先填写「${gw.name}」的接口或 Webhook 地址`);
      return;
    }
    setTestingId(gw.id);
    try {
      const res = await fetch("/api/geo/publish-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gateway: gw,
          testOnly: true,
        }),
      });
      const data = await res.json();
      const ok = Boolean(data.ok);
      const message = String(data.message || (ok ? "连通测试成功" : "连通测试失败"));
      updateDistributionGateway(gw.id, {
        lastTestedAt: new Date().toISOString(),
        lastTestOk: ok,
        lastTestMessage: message,
      });
      appendAdminAuditLog("测试 API 网关", `${gw.name}：${ok ? "通过" : "失败"} (${message})`);
      onNotice?.(`${gw.name}：${message}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "网络请求失败";
      updateDistributionGateway(gw.id, {
        lastTestedAt: new Date().toISOString(),
        lastTestOk: false,
        lastTestMessage: msg,
      });
      onNotice?.(`测试失败：${msg}`);
    } finally {
      setTestingId(null);
    }
  };

  const toggleChannelType = (gw: DistributionGateway, chType: MediaChannel["channelType"]) => {
    const current = gw.defaultChannelTypes || [];
    const next = current.includes(chType)
      ? current.filter((t) => t !== chType)
      : [...current, chType];
    updateDistributionGateway(gw.id, { defaultChannelTypes: next });
  };

  return (
    <div className="space-y-4">
      {/* Intro & Quick Add */}
      <section className="fg-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <PlugZap className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.7} />
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">
                发稿与达人履约多网关 API 配置中心（支持无限添加多个）
              </h2>
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--ink-3)]">
              部署完成后无需改代码，直接在此填写各平台 API / Webhook 密钥并开启即可生效。国内 6 大发稿平台（<strong>媒介盒子、软文街、媒介集市、178软文网、聚媒、媒体管家</strong>）均已单独罗列，支持分别填写接口与参考均价，后续可根据实际报价随时设为默认或择一启用；同时支持海外 PR 联发、自有 WordPress / Ghost 及飞书 / 企微 / 钉钉履约派单。
            </p>
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-1 text-[var(--ink-2)]">
              已启用发稿网关：<strong className="text-[var(--accent)]">{activeMediaCount}</strong>
            </span>
            <span className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-1 text-[var(--ink-2)]">
              已启用达人网关：<strong className="text-[var(--up)]">{activeCreatorCount}</strong>
            </span>
          </div>
        </div>

        {/* Add New Gateway Bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel-2)]/60 p-3 text-xs">
          <span className="font-medium text-[var(--ink-2)]">新增接入网关：</span>
          <select
            value={newPreset}
            onChange={(e) => setNewPreset(e.target.value as GatewayPresetType)}
            className="h-8 min-w-[260px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
          >
            <optgroup label="一、国内发稿平台 API（独立配置 · 比价择优）">
              {GATEWAY_PRESETS.filter((p) => p.category === "国内发稿平台 API").map((p) => (
                <option key={p.preset} value={p.preset}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="二、海外 PR 联发 API">
              {GATEWAY_PRESETS.filter((p) => p.category === "海外 PR 联发 API").map((p) => (
                <option key={p.preset} value={p.preset}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="三、自有站点直发（零媒介费）">
              {GATEWAY_PRESETS.filter((p) => p.category === "自有站点直发").map((p) => (
                <option key={p.preset} value={p.preset}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="四、达人建联 / 人工履约 Webhook">
              {GATEWAY_PRESETS.filter((p) => p.category === "履约派单 / 达人 Webhook").map((p) => (
                <option key={p.preset} value={p.preset}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          </select>

          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="自定义名称（如：软文街备用通道 / 华东达人群）"
            className="h-8 w-64 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
          />

          <button
            type="button"
            onClick={handleAddGateway}
            className="fg-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新增 API 网关</span>
          </button>
        </div>
      </section>

      {/* Gateway List */}
      <div className="space-y-3">
        {distributionGateways.length === 0 ? (
          <div className="fg-card py-10 text-center text-xs text-[var(--ink-3)]">
            暂无 API 网关，请在上方选择模板点击「新增 API 网关」
          </div>
        ) : (
          distributionGateways.map((gw) => {
            const meta = getGatewayPresetMeta(gw.preset);
            const isExpanded = Boolean(expandedIds[gw.id]);
            const hasUrl = Boolean(gw.endpointUrl?.trim());
            const isLive = gw.enabled && hasUrl;
            const secretVisible = Boolean(showSecrets[gw.id]);
            const isWebhookPreset =
              gw.preset === "feishu_webhook" ||
              gw.preset === "wecom_webhook" ||
              gw.preset === "dingtalk_webhook";
            const isCmsPreset = gw.preset === "wordpress" || gw.preset === "ghost";

            return (
              <div key={gw.id} className="fg-card overflow-hidden">
                {/* Summary Row */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleExpand(gw.id)}
                      className="flex items-center gap-1.5 text-left"
                    >
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4 text-[var(--ink-3)]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[var(--ink-3)]" />
                      )}
                      <span className="text-sm font-semibold text-[var(--ink-1)]">{gw.name}</span>
                    </button>

                    <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
                      {meta.shortLabel}
                    </span>
                    <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                      {SCOPE_LABELS[gw.scope]}
                    </span>
                    {typeof gw.referenceUnitPrice === "number" && gw.referenceUnitPrice > 0 && (
                      <span className="rounded bg-[var(--panel-2)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink-1)] tabular-nums">
                        参考均价 ¥{gw.referenceUnitPrice}/篇
                      </span>
                    )}
                    {gw.isDefault && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-600">
                        <Star className="h-3 w-3 fill-current" /> 默认
                      </span>
                    )}
                    <span
                      className={`rounded px-2 py-0.5 text-[10.5px] font-medium ${
                        isLive
                          ? "bg-[var(--up-soft)] text-[var(--up)]"
                          : hasUrl && !gw.apiKey?.trim() && !isWebhookPreset
                            ? "bg-amber-500/10 text-amber-600"
                            : hasUrl
                              ? "bg-[var(--panel-2)] text-[var(--ink-3)]"
                              : "bg-amber-500/10 text-amber-600"
                      }`}
                    >
                      {isLive
                        ? "已启用 · 就绪"
                        : hasUrl && !gw.apiKey?.trim() && !isWebhookPreset
                          ? "地址已预填 · 待填密钥"
                          : hasUrl
                            ? "已停用"
                            : "待填接口地址"}
                    </span>
                    {hasUrl && !isExpanded && (
                      <span className="hidden max-w-[280px] truncate font-mono text-[10.5px] text-[var(--ink-3)] xl:inline">
                        {gw.endpointUrl}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {!gw.isDefault && (
                      <button
                        type="button"
                        onClick={() => {
                          setDefaultDistributionGateway(gw.id);
                          appendAdminAuditLog("设为默认网关", gw.name);
                          onNotice?.(`已将「${gw.name}」设为默认网关`);
                        }}
                        className="fg-btn-secondary h-7 px-2.5 text-[11px]"
                      >
                        设为默认
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={testingId === gw.id || !hasUrl}
                      onClick={() => handleTestGateway(gw)}
                      className="fg-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-[11px] disabled:opacity-45"
                    >
                      {testingId === gw.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Send className="h-3 w-3" />
                      )}
                      <span>测试连通</span>
                    </button>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-1 text-[11px] text-[var(--ink-2)]">
                      <input
                        type="checkbox"
                        checked={gw.enabled}
                        onChange={(e) => {
                          updateDistributionGateway(gw.id, { enabled: e.target.checked });
                          appendAdminAuditLog(
                            e.target.checked ? "启用 API 网关" : "停用 API 网关",
                            gw.name
                          );
                        }}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span>启用</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => toggleExpand(gw.id)}
                      className="fg-btn-secondary h-7 px-2.5 text-[11px]"
                    >
                      {isExpanded ? "收起" : "配置 API"}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        deleteDistributionGateway(gw.id);
                        appendAdminAuditLog("删除 API 网关", gw.name);
                        onNotice?.(`已删除网关「${gw.name}」`);
                      }}
                      className="p-1 text-[var(--ink-3)] hover:text-[var(--down)]"
                      aria-label="删除网关"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                {/* Expanded Config Form */}
                {isExpanded && (
                  <div className="space-y-4 border-t border-[var(--border)] bg-[var(--panel-2)]/35 px-5 py-4 text-xs">
                    <p className="text-[11.5px] text-[var(--ink-3)]">
                      {meta.description}。{meta.docHint}
                    </p>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--ink-2)]">网关显示名称</span>
                        <input
                          value={gw.name}
                          onChange={(e) =>
                            updateDistributionGateway(gw.id, { name: e.target.value })
                          }
                          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--ink-2)]">适用业务范围</span>
                        <select
                          value={gw.scope}
                          onChange={(e) =>
                            updateDistributionGateway(gw.id, {
                              scope: e.target.value as GatewayScope,
                            })
                          }
                          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                        >
                          <option value="media">仅媒体发稿（/media）</option>
                          <option value="creator">仅达人合作/寻访（/creators）</option>
                          <option value="both">发稿 + 达人通用</option>
                        </select>
                      </label>

                      {!isWebhookPreset && !isCmsPreset ? (
                        <label className="block space-y-1">
                          <span className="font-medium text-[var(--ink-2)]">鉴权方式</span>
                          <select
                            value={gw.authMode}
                            onChange={(e) =>
                              updateDistributionGateway(gw.id, {
                                authMode: e.target.value as GatewayAuthMode,
                              })
                            }
                            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                          >
                            {(Object.keys(AUTH_LABELS) as GatewayAuthMode[]).map((m) => (
                              <option key={m} value={m}>
                                {AUTH_LABELS[m]}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : isCmsPreset ? (
                        <label className="block space-y-1">
                          <span className="font-medium text-[var(--ink-2)]">文章直发状态</span>
                          <select
                            value={gw.publishStatus || "publish"}
                            onChange={(e) =>
                              updateDistributionGateway(gw.id, {
                                publishStatus: e.target.value as "publish" | "draft",
                              })
                            }
                            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                          >
                            <option value="publish">直接公开发布（Publish）</option>
                            <option value="draft">先存为草稿箱（Draft）</option>
                          </select>
                        </label>
                      ) : (
                        <div className="flex items-end pb-2 text-[11px] text-[var(--ink-3)]">
                          Webhook 协议已内置标准卡片/Markdown 格式化与签名
                        </div>
                      )}

                      <label className="block space-y-1 md:col-span-2 lg:col-span-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[var(--ink-2)]">
                            {meta.endpointLabel}
                          </span>
                          {meta.officialPortalUrl && (
                            <a
                              href={meta.officialPortalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                            >
                              <span>打开官网 / 文档获取密钥</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <input
                          value={gw.endpointUrl}
                          onChange={(e) =>
                            updateDistributionGateway(gw.id, { endpointUrl: e.target.value })
                          }
                          placeholder={meta.endpointPlaceholder}
                          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>

                      <label className="block space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[var(--ink-2)]">
                            {meta.apiKeyLabel}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setShowSecrets((prev) => ({ ...prev, [gw.id]: !prev[gw.id] }))
                            }
                            className="inline-flex items-center gap-1 text-[10.5px] text-[var(--ink-3)] hover:text-[var(--ink-1)]"
                          >
                            {secretVisible ? (
                              <>
                                <EyeOff className="h-3 w-3" /> 隐藏
                              </>
                            ) : (
                              <>
                                <Eye className="h-3 w-3" /> 显示明文
                              </>
                            )}
                          </button>
                        </div>
                        <input
                          type={secretVisible || gw.preset === "wordpress" ? "text" : "password"}
                          value={gw.apiKey === MASKED_SECRET ? "" : gw.apiKey || ""}
                          onChange={(e) =>
                            updateDistributionGateway(gw.id, { apiKey: e.target.value })
                          }
                          placeholder={
                            gw.apiKey === MASKED_SECRET
                              ? "已加密保存（输入新密钥可替换）"
                              : meta.apiKeyPlaceholder
                          }
                          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>

                      {(meta.apiSecretLabel ||
                        gw.authMode === "basic" ||
                        gw.authMode === "hmac_sign") && (
                        <label className="block space-y-1">
                          <span className="font-medium text-[var(--ink-2)]">
                            {meta.apiSecretLabel || "API Secret / 密码"}
                          </span>
                          <input
                            type={secretVisible ? "text" : "password"}
                            value={gw.apiSecret === MASKED_SECRET ? "" : gw.apiSecret || ""}
                            onChange={(e) =>
                              updateDistributionGateway(gw.id, { apiSecret: e.target.value })
                            }
                            placeholder={
                              gw.apiSecret === MASKED_SECRET
                                ? "已加密保存（输入新密钥可替换）"
                                : meta.apiSecretPlaceholder || "选填密钥"
                            }
                            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                          />
                        </label>
                      )}

                      {gw.authMode === "api_key_header" && !isWebhookPreset && !isCmsPreset && (
                        <label className="block space-y-1">
                          <span className="font-medium text-[var(--ink-2)]">自定义 Header 键名</span>
                          <input
                            value={gw.authHeaderName || "X-API-Key"}
                            onChange={(e) =>
                              updateDistributionGateway(gw.id, {
                                authHeaderName: e.target.value,
                              })
                            }
                            placeholder="X-API-Key"
                            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 font-mono text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                          />
                        </label>
                      )}
                    </div>

                    {/* Auto-route channel types for media scope */}
                    {gw.scope !== "creator" && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <span className="font-medium text-[var(--ink-2)]">
                          自动路由匹配的渠道类型：
                        </span>
                        {CHANNEL_TYPES.map((ct) => {
                          const checked = Boolean(gw.defaultChannelTypes?.includes(ct));
                          return (
                            <label
                              key={ct}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-[11px] text-[var(--ink-2)]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleChannelType(gw, ct)}
                                className="h-3.5 w-3.5 accent-[var(--accent)]"
                              />
                              <span>{ct}</span>
                            </label>
                          );
                        })}
                        <span className="text-[11px] text-[var(--ink-3)]">
                          （也可在「媒体发稿渠道改价」中为单个渠道指定绑定的网关）
                        </span>
                      </div>
                    )}

                    {/* Optional extra headers + reference unit price + note */}
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--ink-2)]">
                          参考均价（¥/篇，便于比价选定）
                        </span>
                        <input
                          type="number"
                          min={0}
                          value={gw.referenceUnitPrice ?? ""}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            updateDistributionGateway(gw.id, {
                              referenceUnitPrice: raw === "" ? undefined : Math.max(0, Number(raw) || 0),
                            });
                          }}
                          placeholder="例：35（填后自动展示比价标签）"
                          className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-[11px] text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--ink-2)]">
                          自定义附加请求头 JSON（可选）
                        </span>
                        <input
                          value={gw.extraHeadersJson === MASKED_SECRET ? "" : gw.extraHeadersJson || ""}
                          onChange={(e) =>
                            updateDistributionGateway(gw.id, {
                              extraHeadersJson: e.target.value,
                            })
                          }
                          placeholder={
                            gw.extraHeadersJson === MASKED_SECRET
                              ? "已加密保存（输入新 JSON 可替换）"
                              : '例：{"X-Tenant-Id": "flygeo-01"}'
                          }
                          className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-[11px] text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--ink-2)]">内部备注</span>
                        <input
                          value={gw.note || ""}
                          onChange={(e) =>
                            updateDistributionGateway(gw.id, { note: e.target.value })
                          }
                          placeholder="记录对接商务、阶梯折扣或回传说明"
                          className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[11px] text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>
                    </div>

                    {/* Last Test Result */}
                    {gw.lastTestedAt && (
                      <div
                        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[11.5px] ${
                          gw.lastTestOk
                            ? "bg-[var(--up-soft)] text-[var(--up)]"
                            : "bg-[var(--down-soft)] text-[var(--down)]"
                        }`}
                      >
                        {gw.lastTestOk ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="flex-1">{gw.lastTestMessage}</span>
                        <span className="font-mono text-[10.5px] opacity-80">
                          {new Date(gw.lastTestedAt).toLocaleString("zh-CN", { hour12: false })}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
