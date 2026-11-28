"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FilePenLine,
  Globe2,
  ListChecks,
  MessageSquareWarning,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radar,
  Settings2,
  SlidersHorizontal,
} from "lucide-react";
import { useGeoStore } from "@/store/useGeoStore";
import { LlmHubModal } from "@/components/modals/LlmHubModal";

function FlyGeoMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
      <rect width="24" height="24" rx="5" fill="#0f172a" />
      <circle cx="12" cy="12" r="6.5" stroke="#f8fafc" strokeWidth="1.4" />
      <circle cx="12" cy="12" r="3" stroke="#93c5fd" strokeWidth="1.3" />
      <circle cx="12" cy="12" r="1.2" fill="#f8fafc" />
    </svg>
  );
}

interface GeoShellProps {
  children: React.ReactNode;
  hideSidebar?: boolean;
}

export function GeoShell({ children, hideSidebar = false }: GeoShellProps) {
  const pathname = usePathname();
  const {
    sidebarCollapsed,
    setSidebarCollapsed,
    setLlmModalOpen,
    engines,
    brands,
    activeBrandId,
    setActiveBrandId,
  } = useGeoStore();

  const [envIds, setEnvIds] = useState<string[]>([]);

  useEffect(() => {
    fetch("/api/geo/env-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.envConfiguredIds)) setEnvIds(d.envConfiguredIds);
      })
      .catch(() => undefined);
  }, []);

  const liveCount = engines.filter((e) =>
    e.id === "ollama"
      ? e.enabledForProbe
      : Boolean(e.apiKey.trim()) || envIds.includes(e.id)
  ).length;
  const enabledProbeCount = engines.filter((e) => e.enabledForProbe).length;

  const navGroups = [
    {
      label: "雷达",
      items: [
        { href: "/", label: "品牌雷达总览", icon: Activity },
        { href: "/probes", label: "探测与监测题库", icon: Radar },
      ],
    },
    {
      label: "解读",
      items: [
        { href: "/competitors", label: "竞品声量格局", icon: BarChart3 },
        { href: "/sources", label: "AI 信源图谱", icon: Globe2 },
        { href: "/reputation", label: "全网口碑雷达", icon: MessageSquareWarning },
      ],
    },
    {
      label: "行动",
      items: [
        { href: "/actions", label: "GEO 行动中心", icon: ListChecks },
        { href: "/content", label: "稿件工坊与核对台", icon: FilePenLine },
        { href: "/audit", label: "官网与抖音体检", icon: ClipboardCheck },
      ],
    },
    {
      label: "效果",
      items: [
        { href: "/effect", label: "效果验证与月报", icon: CheckCircle2 },
      ],
    },
    {
      label: "知识库",
      items: [
        { href: "/library", label: "品牌事实卡", icon: Database },
        { href: "/skills", label: "GEO 技能库", icon: SlidersHorizontal },
        { href: "/new-brand", label: "品牌建档顾问", icon: BookOpen },
      ],
    },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#f5f7fa] text-[#111827]">
      {!hideSidebar && (
        <aside
          className={`flex shrink-0 flex-col border-r border-black/[0.08] bg-white transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            sidebarCollapsed ? "w-16" : "w-60"
          }`}
        >
          {/* Logo */}
          <div className="flex h-14 items-center justify-between px-4">
            <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
              <FlyGeoMark />
              {!sidebarCollapsed && (
                <div className="flex items-baseline gap-1.5 truncate">
                  <span className="text-[15px] font-semibold tracking-tight text-[#0f172a]">
                    FlyGEO
                  </span>
                  <span className="font-mono text-[11px] text-[#6b7487]">Studio</span>
                </div>
              )}
            </Link>
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              title={sidebarCollapsed ? "展开导航" : "收起导航"}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6b7487] transition-colors duration-150 hover:bg-[#f1f5f9] hover:text-[#111827]"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          </div>

          {/* Active Brand Selector */}
          {!sidebarCollapsed && brands.length > 0 && (
            <div className="px-3 pb-3">
              <label className="block space-y-1">
                <span className="px-1 text-[11px] text-[#6b7487]">当前监测品牌</span>
                <select
                  value={activeBrandId}
                  onChange={(e) => setActiveBrandId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-black/[0.1] bg-[#f8fafc] px-2.5 text-xs font-medium text-[#111827] outline-none focus:border-[#1d4ed8]"
                >
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}（{b.market === "global" ? "海外" : "国内"}）
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {/* Nav Groups */}
          <nav className="flex-1 overflow-y-auto px-3 py-1">
            {navGroups.map((group, gi) => (
              <div key={group.label} className={gi > 0 ? "mt-6" : ""}>
                {!sidebarCollapsed && (
                  <div className="mb-1.5 px-2.5 text-xs text-[#6b7487]">{group.label}</div>
                )}
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active =
                      item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors duration-150 ${
                          active
                            ? "bg-[#eef2ff] font-medium text-[#1d4ed8]"
                            : "text-[#4b5565] hover:bg-[#f5f7fa] hover:text-[#111827]"
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-[#1d4ed8]" : "text-[#6b7487]"
                          }`}
                          strokeWidth={1.5}
                        />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* Footer LLM Status */}
          <div className="border-t border-black/[0.08] p-3">
            <button
              onClick={() => setLlmModalOpen(true)}
              className="flex h-9 w-full items-center justify-between rounded-lg border border-black/[0.08] bg-[#f8fafc] px-2.5 text-xs transition-colors duration-150 hover:bg-[#eef2ff]"
            >
              <span className="flex items-center gap-2 truncate">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    liveCount > 0 ? "bg-[#16a34a]" : "bg-[#94a3b8]"
                  }`}
                />
                {!sidebarCollapsed && (
                  <span className="truncate text-[#4b5565]">
                    {liveCount > 0 ? `${liveCount} 个引擎在线` : "本地 Demo 模式"}
                  </span>
                )}
              </span>
              {!sidebarCollapsed && (
                <Settings2 className="h-3.5 w-3.5 text-[#6b7487]" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </aside>
      )}

      {/* Content Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-black/[0.08] bg-white px-6">
          <div className="flex items-center gap-3">
            {hideSidebar && (
              <Link href="/" className="flex items-center gap-2.5">
                <FlyGeoMark />
                <span className="text-[15px] font-semibold text-[#0f172a]">FlyGEO</span>
              </Link>
            )}
            <span className="hidden font-mono text-xs text-[#6b7487] tabular-nums sm:inline">
              已启用探测引擎：{enabledProbeCount} 个
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setLlmModalOpen(true)}
              className="flex h-9 items-center gap-2 rounded-lg border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#111827] transition-colors duration-150 hover:bg-[#f8fafc]"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveCount > 0 ? "bg-[#16a34a]" : "bg-[#94a3b8]"
                }`}
              />
              <span>文字大模型配置</span>
              <span className="font-mono text-[11px] text-[#6b7487] tabular-nums">
                {liveCount > 0 ? `${liveCount} Live` : "Demo"}
              </span>
            </button>

            <Link
              href="/new-brand"
              className="flex h-9 items-center gap-1.5 rounded-lg bg-[#0f172a] px-3.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1e293b]"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              <span>新建品牌建档</span>
            </Link>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>

      <LlmHubModal />
    </div>
  );
}
