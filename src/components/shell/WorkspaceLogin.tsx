"use client";

import { ArrowRight, Target } from "lucide-react";
import { useState } from "react";
import { SUPER_ADMIN_EMAIL } from "@/data/pricing";
import { api } from "@/lib/business/client";
import { OpticalSignalField } from "@/components/landing/OpticalSignalField";

export function WorkspaceLogin({ staff = false, office }: { staff?: boolean; office?: string }) {
  const [adminEmail, setAdminEmail] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    if (!staff && String(fields.get("email")).trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
      setAdminEmail(true);
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(staff ? "/api/office/login" : "/api/v1/customer/login", {
        email: fields.get("email"),
        password: fields.get("password"),
      });
      if (!staff) localStorage.setItem("flygeo-account-change", String(Date.now()));
      location.replace(staff ? "/admin" : "/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
      setBusy(false);
    }
  };

  if (staff) {
    return (
      <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-6 py-12">
        <form className="fg-card grid gap-5 p-7" onSubmit={handleSubmit}>
          <div className="flex items-center gap-2.5 text-lg font-semibold tracking-[-0.02em] text-[var(--ink-1)]">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--on-accent)]">
              <Target className="h-4 w-4" strokeWidth={1.8} />
            </span>
            FlyGEO 运营后台登录
          </div>
          <label className="grid gap-1.5 text-sm font-medium text-[var(--ink-1)]">
            邮箱
            <input
              className="min-h-12 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3.5 text-[15px] text-[var(--ink-1)] outline-none transition-colors focus:border-[var(--accent)] focus:bg-[var(--bg)]"
              type="email"
              autoComplete="username"
              name="email"
              required
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium text-[var(--ink-1)]">
            密码
            <input
              className="min-h-12 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3.5 text-[15px] text-[var(--ink-1)] outline-none transition-colors focus:border-[var(--accent)] focus:bg-[var(--bg)]"
              type="password"
              autoComplete="current-password"
              name="password"
              required
            />
          </label>
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-[var(--down-soft)] px-3.5 py-2.5 text-sm text-[var(--down)]"
            >
              {error}
            </p>
          )}
          <button
            className="fg-btn-primary min-h-12 px-4 text-[15px] font-semibold disabled:opacity-50"
            disabled={busy}
          >
            {busy ? "正在登录…" : "登录"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="relative grid min-h-[100dvh] bg-[var(--page)] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      {/* Left Panoramic Visual Stage (harmonized with /check landing page) */}
      <section className="relative isolate flex flex-col justify-between overflow-hidden px-7 py-8 sm:px-12 sm:py-12 lg:px-14">
        <img
          src="/images/hero-arch.jpg"
          alt="极简清水混凝土与金属立面建筑实景"
          className="fg-camera-push pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover object-center"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10"
          style={{
            background:
              "linear-gradient(180deg, rgba(241,246,244,0.80) 0%, rgba(241,246,244,0.48) 46%, rgba(14,36,32,0.58) 100%)",
          }}
        />
        <OpticalSignalField className="pointer-events-none absolute inset-0 -z-10" tone="light" />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <a
            href="/check"
            className="inline-flex items-center gap-2.5 text-xl font-bold tracking-[-0.03em] text-[#0f2420]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--accent)] text-[var(--on-accent)] shadow-sm">
              <Target className="h-5 w-5" strokeWidth={1.8} />
            </span>
            FlyGEO
          </a>
        </div>

        <div className="relative z-10 my-10 max-w-xl lg:my-0">
          <h2 className="text-3xl font-bold leading-[1.15] tracking-[-0.035em] text-[#0f2420] sm:text-[42px] lg:text-[48px]">
            客户问 AI 选哪家时，
            <br />
            <span className="text-[var(--accent)]">正在把生意推给竞品吗？</span>
          </h2>
          <p className="mt-4 max-w-md text-base leading-relaxed text-[#243d38]">
            持续监测主流模型推荐位、竞品占位与发稿复测效果。
          </p>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/40 bg-[#fbfdfc]/85 px-5 py-4 backdrop-blur-md">
          <div>
            <p className="text-sm font-semibold text-[#0f2420]">还没测过你的品牌？</p>
            <p className="mt-0.5 text-[13px] text-[#4b655f]">
              无需注册，1 分钟看清 AI 原话。
            </p>
          </div>
          <a
            href="/check"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0e2420] px-4 text-sm font-medium text-[#eef5f2] transition-colors hover:bg-[var(--accent)]"
          >
            免费实测品牌 <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </section>

      {/* Right Customer Sign-in Column */}
      <section className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-14">
        <div className="mx-auto w-full max-w-[420px]">
          <form className="fg-card grid gap-5 p-7 sm:p-8" onSubmit={handleSubmit}>
            <div>
              <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--ink-1)]">
                登录 FlyGEO 客户工作台
              </h1>
              <p className="mt-1.5 text-sm text-[var(--ink-3)]">
                使用管理员分配的账户邮箱与密码进入品牌工作区
              </p>
            </div>

            <label className="grid gap-1.5 text-sm font-medium text-[var(--ink-1)]">
              邮箱
              <input
                className="min-h-12 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3.5 text-[15px] text-[var(--ink-1)] outline-none transition-colors focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                type="email"
                autoComplete="username"
                name="email"
                onChange={e => {
                  setAdminEmail(e.target.value.trim().toLowerCase() === SUPER_ADMIN_EMAIL);
                  setError("");
                }}
                placeholder="name@company.com"
                required
              />
            </label>

            {adminEmail ? (
              <div role="status" className="grid gap-4 text-sm leading-relaxed text-[var(--ink-2)]">
                <p>请使用超级管理员账号登录运营后台，点击「我的工作台」进入。</p>
                {office && <a href={office + "/admin"} className="fg-btn-primary inline-flex min-h-12 items-center justify-center font-semibold">
                  前往运营后台 <ArrowRight size={16} className="ml-2" />
                </a>}
              </div>
            ) : (
              <>
                <label className="grid gap-1.5 text-sm font-medium text-[var(--ink-1)]">
                  密码
                  <input
                    className="min-h-12 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3.5 text-[15px] text-[var(--ink-1)] outline-none transition-colors focus:border-[var(--accent)] focus:bg-[var(--bg)]"
                    type="password"
                    autoComplete="current-password"
                    name="password"
                    placeholder="请输入密码"
                    required
                  />
                </label>

                {error && (
                  <p
                    role="alert"
                    className="rounded-lg bg-[var(--down-soft)] px-3.5 py-2.5 text-sm text-[var(--down)]"
                  >
                    {error}
                  </p>
                )}

                <button
                  className="fg-btn-primary mt-1 min-h-12 px-4 text-[15px] font-semibold disabled:opacity-50"
                  disabled={busy}
                >
                  {busy ? "正在登录…" : "登录工作台"}
                </button>
              </>
            )}
          </form>
        </div>
      </section>
    </main>
  );
}
