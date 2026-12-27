"use client";

import { readPublications } from "@/lib/geo/publisherClient";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { storageStatus,subscribeStorage } from "@/store/workspaceStorage";
import { productFetch } from "@/lib/business/client";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  ScanSearch,
  BarChart3,
  Bell,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  CreditCard,
  Database,
  FilePenLine,
  Flame,
  Globe2,
  ListChecks,
  Menu,
  MessageSquareWarning,
  Newspaper,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radar,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { GuestNotice } from "./GuestMonitor";
import { WorkspaceViewBar } from "./WorkspaceViewBar";
import { syncAccount } from "./CustomerStatement";
import { useGeoStore, type UiTheme } from "@/store/useGeoStore";
import { LlmHubModal } from "@/components/modals/LlmHubModal";
import { isEngineConfigured } from "@/data/engines";
import { ScopeDot } from "@/components/ui/ScopeMark";
import { watchClientReports } from "@/lib/geo/syncClientReport";

function FlyGeoMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <circle cx="16" cy="16" r="9.2" stroke="var(--on-accent)" strokeOpacity="0.9" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="4.6" stroke="var(--on-accent)" strokeOpacity="0.55" strokeWidth="1.3" />
      <circle cx="16" cy="16" r="2" fill="var(--on-accent)" />
      <path
        d="M16 4.5V7.5M27.5 16H24.5M16 27.5V24.5M4.5 16H7.5"
        stroke="var(--on-accent)"
        strokeOpacity="0.85"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface GeoShellProps {
  children: React.ReactNode;
  hideSidebar?: boolean;
}

const THEME_OPTIONS: Array<{ id: UiTheme; label: string; dot: string }> = [
  { id: "instrument", label: "冷石青", dot: "#0f766e" },
  { id: "editorial", label: "暖骨陶", dot: "#b8532a" },
];

const NAV_GROUPS = [
  {
    label: "概要",
    items: [
      { href: "/", label: "品牌概要", icon: Activity },
    ],
  },
  {
    label: "监测",
    items: [
      { href: "/probes", label: "探测与监测题库", icon: Radar },
      { href: "/keywords", label: "关键词雷达", icon: Flame },
    ],
  },
  {
    label: "诊断",
    items: [
      { href: "/competitors", label: "竞品声量格局", icon: BarChart3 },
      { href: "/sources", label: "AI 信源图谱", icon: Globe2 },
      { href: "/audit", label: "官网与抖音体检", icon: ClipboardCheck },
      { href: "/reputation", label: "全网口碑雷达", icon: MessageSquareWarning },
    ],
  },
  {
    label: "行动",
    items: [
      { href: "/actions", label: "GEO 行动中心", icon: ListChecks },
      { href: "/content", label: "稿件工坊与核对台", icon: FilePenLine },
      { href: "/media", label: "媒体发稿", icon: Newspaper },
      { href: "/creators", label: "达人合作", icon: Users },
    ],
  },
  {
    label: "报告",
    items: [{ href: "/effect", label: "效果验证与月报", icon: CheckCircle2 }],
  },
  {
    label: "品牌管理",
    items: [
      { href: "/library", label: "品牌事实卡", icon: Database },
      { href: "/skills", label: "GEO 技能库", icon: SlidersHorizontal },
      { href: "/new-brand", label: "品牌建档顾问", icon: BookOpen },
    ],
  },
  {
    label: "账户与设置",
    items: [
      { href: "/settings/api", label: "API 设置", icon: SlidersHorizontal },
      { href: "/pricing", label: "价格与套餐", icon: CreditCard },
      { href: "/account", label: "账户与账单", icon: Wallet },
      { href: "/inbox", label: "消息中心", icon: Bell },
      { href: "/help", label: "使用手册", icon: BookOpen },
    ],
  },
];

const subscribeBrowser = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

export function GeoShell(props: GeoShellProps) {
  // Browser-local workspaces can differ from the server's demo brand and timestamps.
  const ready = React.useSyncExternalStore(subscribeBrowser, inBrowser, onServer);
  if (!ready) return <main role="status" className="p-6 text-sm text-[var(--ink-3)]">正在读取 FlyGEO 工作区…</main>;
  return <WorkspaceShell {...props} />;
}

function WorkspaceShell({ children, hideSidebar = false }: GeoShellProps) {
  const pathname = usePathname();
  const {
    uiTheme,
    setUiTheme,
    sidebarCollapsed,
    setSidebarCollapsed,
    engines,
    envConfiguredIds,
    setEnvConfiguredIds,
    brands,
    activeBrandId,
    setActiveBrandId,
  } = useGeoStore();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const preview = document.documentElement.dataset.view === "preview";
  const storage = React.useSyncExternalStore(subscribeStorage, storageStatus, () => "loading");
  useEffect(() => {
    if (preview || storage !== "ready" || !activeBrandId || activeBrandId === DEMO_BRAND_ID ||
        (pathname !== "/effect" && pathname !== "/content")) return;
    void readPublications(activeBrandId).catch(() => { /* Keep offline reports usable. */ });
  }, [preview, storage, pathname, activeBrandId]);
  useEffect(() => preview ? undefined : watchClientReports(), [preview]);
  useEffect(() => {
    if (pathname === "/account" || !document.documentElement.dataset.customer) return;
    const refresh = () => { void syncAccount().catch(() => {}); };
    refresh(); window.addEventListener("focus",refresh);
    return () => window.removeEventListener("focus",refresh);
  }, [pathname]);

  useEffect(() => {
    document.documentElement.dataset.theme = uiTheme;
    try {
      if (!preview) localStorage.setItem("flygeo-theme", uiTheme);
    } catch {
      // ignore storage errors
    }
  }, [uiTheme, preview]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

  useEffect(() => {
    const refresh = () => { if (!document.documentElement.dataset.customer) void useGeoStore.persist.rehydrate(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "flygeo-account-change" && document.documentElement.dataset.customer) { location.reload(); return; }
      if (event.storageArea === localStorage && event.key === useGeoStore.persist.getOptions().name + ":changed") refresh();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && document.documentElement.dataset.customer) location.reload();
      else if (event.persisted) refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  useEffect(() => {
    productFetch("/api/geo/env-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.envConfiguredIds)) setEnvConfiguredIds(d.envConfiguredIds);
      })
      .catch(() => undefined);
  }, [setEnvConfiguredIds]);

  const liveCount = engines.filter((e) => isEngineConfigured(e, envConfiguredIds)).length;
  const enabledProbeCount = engines.filter((e) => e.enabledForProbe).length;

  const currentCrumb = useMemo(() => {
    if (pathname === "/onboard") return { group: "监测", page: "加入题库" };
    for (const group of NAV_GROUPS) {
      for (const item of group.items) {
        const match = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        if (match) return { group: group.label, page: item.label };
      }
    }
    return { group: "工作台", page: "FlyGEO" };
  }, [pathname]);

  const [menuState, setMenuState] = useState<Record<string, boolean>>({});
  const toggleTheme = () => {
    setUiTheme(uiTheme === "instrument" ? "editorial" : "instrument");
  };

  const renderSidebarBody = (collapsed: boolean, isMobileDrawer: boolean) => (
    <>
      {/* Logo */}
      <div className="flex h-[60px] items-center justify-between px-4">
        <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
          <FlyGeoMark />
          {!collapsed && (
            <div className="flex items-baseline gap-1.5 truncate">
              <span className="text-base font-semibold tracking-[-0.02em] text-[var(--ink-1)]">
                FlyGEO
              </span>
              <span className="font-mono text-xs font-medium text-[var(--ink-3)]">Studio</span>
            </div>
          )}
        </Link>
        {isMobileDrawer ? (
          <button
            onClick={() => setMobileMenuOpen(false)}
            aria-label="关闭导航菜单"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--ink-3)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--ink-1)]"
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        ) : (
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={collapsed ? "展开导航" : "收起导航"}
            aria-label={collapsed ? "展开导航" : "收起导航"}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--ink-3)] transition-colors duration-150 hover:bg-[var(--sidebar-hover)] hover:text-[var(--ink-1)]"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.6} />
            ) : (
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.6} />
            )}
          </button>
        )}
      </div>

      {/* Active Brand Selector */}
      {!collapsed && brands.length > 0 && (
        <div className="px-3.5 pb-3 pt-1">
          <label className="block space-y-1.5">
            <span className="px-0.5 text-xs font-medium text-[var(--ink-3)]">当前监测品牌</span>
            <select
              value={activeBrandId}
              onChange={(e) => setActiveBrandId(e.target.value)}
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-sm font-medium text-[var(--ink-1)] shadow-[0_1px_2px_rgba(15,36,32,0.03)] outline-none transition-colors hover:border-[var(--accent)] focus:border-[var(--accent)]"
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

      {!preview && <a
        href="/check"
        target={document.documentElement.dataset.view ? "_blank" : undefined}
        title="免费 AI 品牌检测"
        aria-label="免费 AI 品牌检测"
        className="fg-btn-secondary mx-3.5 mb-3 flex min-h-10 shrink-0 items-center justify-center gap-2 px-3 text-sm font-semibold"
      >
        <ScanSearch size={17} className="shrink-0" />
        {!collapsed && <>免费 AI 品牌检测 <ArrowUpRight size={15} /></>}
      </a>}

      {/* Nav Groups */}
      <nav className="flex-1 overflow-y-auto px-3 py-1" aria-label="主导航">
        {NAV_GROUPS.map((group, gi) => {
          const first = group.items[0];
          const Icon = first.icon;
          const current = group.label === currentCrumb.group;
          const open = menuState[group.label] ?? current;
          const toggle = () => setMenuState(prev => ({ ...prev, [group.label]: !open }));
          const tone = current
            ? "bg-[var(--sidebar-active)] font-semibold text-[var(--accent)]"
            : "text-[var(--ink-2)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--ink-1)]";
          return <div key={group.label} className={gi === 5 ? "mt-5 border-t border-[var(--border)] pt-3.5" : "mt-1"}>
            <div className={`flex items-center rounded-lg transition-colors ${tone}`}>
              <Link href={first.href} title={group.label} aria-label={group.label}
                aria-current={pathname === first.href ? "page" : undefined}
                className="flex min-h-11 flex-1 items-center gap-3 px-3 text-[14.5px] font-medium">
                <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75}/>{!collapsed && group.label}
              </Link>
              {!collapsed && group.items.length > 1 && (
                <button type="button" aria-label={group.label+"子菜单"} aria-expanded={open}
                  onClick={toggle}
                  className="grid h-11 w-10 place-items-center rounded-lg enabled:hover:bg-[var(--sidebar-hover)]">
                  <ChevronDown className={`transition-transform duration-150 ${open?"rotate-180":""}`} size={16}/>
                </button>
              )}
            </div>
            {!collapsed && open && group.items.length > 1 && (
              <div className="ml-5 mt-1 space-y-0.5 border-l border-[var(--border-strong)] pl-2.5">
                {group.items.map(item => (
                  <Link key={item.href} href={item.href} aria-current={pathname===item.href?"page":undefined}
                    className={`flex min-h-10 items-center rounded-lg px-3 text-[13.5px] transition-colors hover:bg-[var(--sidebar-hover)] ${pathname===item.href?"bg-[var(--sidebar-active)]/70 font-semibold text-[var(--accent)]":"text-[var(--ink-2)] hover:text-[var(--ink-1)]"}`}>
                    {item.label}
                  </Link>
                ))}
              </div>
            )}
          </div>;
        })}
      </nav>

      {/* Footer: Theme Switcher (A: 冷石青 / B: 暖骨陶) */}
      <div className="border-t border-[var(--border)] p-3.5">
        {collapsed ? (
          <button
            onClick={toggleTheme}
            title={`切换界面配色（当前：${uiTheme === "instrument" ? "冷石青" : "暖骨陶"}）`}
            aria-label="切换界面配色"
            className="flex h-10 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--ink-2)] transition-colors hover:bg-[var(--panel-2)] hover:text-[var(--ink-1)] active:scale-[0.98]"
          >
            <Palette className="h-4 w-4" strokeWidth={1.6} />
          </button>
        ) : (
          <div
            role="group"
            aria-label="界面风格切换"
            className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] p-1"
          >
            {THEME_OPTIONS.map((opt) => {
              const selected = uiTheme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setUiTheme(opt.id)}
                  aria-pressed={selected}
                  className={`flex h-8 items-center justify-center gap-1.5 rounded-[7px] text-xs font-medium transition-all duration-150 ${
                    selected
                      ? "bg-[var(--bg)] text-[var(--ink-1)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                      : "text-[var(--ink-3)] hover:text-[var(--ink-1)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: opt.dot }}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="fg-workbench flex h-[100dvh] w-screen overflow-hidden bg-[var(--page)] text-[var(--ink-1)]">
      {/* Keyboard Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--accent)] focus:px-4 focus:py-2.5 focus:text-sm focus:font-medium focus:text-[var(--on-accent)]"
      >
        跳至主内容
      </a>

      {/* Desktop Airy Light Sidebar */}
      {!hideSidebar && (
        <aside
          className={`hidden shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] transition-[width,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] md:flex ${
            sidebarCollapsed ? "w-[70px]" : "w-[256px]"
          }`}
        >
          {renderSidebarBody(sidebarCollapsed, false)}
        </aside>
      )}

      {/* Mobile Slide-Over Drawer */}
      {!hideSidebar && mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-[var(--ink-1)]/35 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[84vw] flex-col border-r border-[var(--border)] bg-[var(--sidebar)] shadow-[var(--shadow-lg)]">
            {renderSidebarBody(false, true)}
          </aside>
        </div>
      )}

      {/* Content Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <WorkspaceViewBar />
        <header className="flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)]/90 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            {!hideSidebar && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="打开导航菜单"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--ink-2)] hover:bg-[var(--panel-2)] md:hidden"
              >
                <Menu className="h-5 w-5" strokeWidth={1.6} />
              </button>
            )}

            {hideSidebar ? (
              <Link href="/" className="flex items-center gap-2.5">
                <FlyGeoMark />
                <span className="text-base font-semibold tracking-[-0.02em] text-[var(--ink-1)]">
                  FlyGEO
                </span>
              </Link>
            ) : (
              <nav aria-label="当前位置" className="flex min-w-0 items-center gap-2 text-sm">
                <span className="hidden text-[var(--ink-3)] sm:inline">{currentCrumb.group}</span>
                <span className="hidden text-[var(--border-strong)] sm:inline">/</span>
                <span className="truncate font-semibold text-[var(--ink-1)]">
                  {currentCrumb.page}
                </span>
              </nav>
            )}

            <span className="hidden items-center gap-2 pl-1 text-xs text-[var(--ink-3)] lg:flex">
              <span className="inline-flex h-6 items-center rounded-md bg-[var(--panel-2)] px-2.5 font-mono text-xs font-medium text-[var(--ink-2)] tabular-nums">
                {enabledProbeCount} 个引擎已勾选
              </span>
            </span>
          </div>

          {!preview && <div className="flex shrink-0 items-center gap-2.5">
            {hideSidebar && (
              <button
                type="button"
                onClick={toggleTheme}
                className="fg-btn-secondary flex h-10 items-center gap-1.5 px-3.5 text-sm font-medium"
                title="切换冷石青 / 暖骨陶配色"
              >
                <Palette className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                <span>{uiTheme === "instrument" ? "冷石青" : "暖骨陶"}</span>
              </button>
            )}

            <Link
              href="/settings/api"
              className="fg-btn-secondary hidden h-10 items-center gap-2 px-3.5 text-[13.5px] font-medium sm:flex"
            >
              <ScopeDot live={liveCount > 0} />
              <span>API 设置</span>
              <span className="hidden rounded bg-[var(--panel-2)] px-1.5 py-0.5 font-mono text-xs text-[var(--ink-2)] tabular-nums sm:inline">
                {liveCount > 0 ? `${liveCount} Live` : "Demo"}
              </span>
            </Link>

            <Link
              href="/new-brand"
              className="fg-btn-secondary flex h-11 items-center gap-1.5 px-4 text-[13.5px] font-medium sm:h-10"
            >
              <Plus className="h-4 w-4" strokeWidth={2} />
              <span className="hidden sm:inline">新建品牌</span>
              <span className="sm:hidden">建档</span>
            </Link>
          </div>}
        </header>

        {!preview && <GuestNotice />}
        <main id="main-content" className="min-h-0 flex-1 overflow-y-auto">
          {preview ? (
            <fieldset disabled aria-label="客户工作台只读预览" className="min-w-0 border-0 p-0 disabled:cursor-default">
              {children}
            </fieldset>
          ) : children}
        </main>
      </div>

      {!preview && <LlmHubModal />}
    </div>
  );
}
