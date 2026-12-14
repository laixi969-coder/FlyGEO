"use client";
import { Target } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/business/client";
export function WorkspaceLogin({ staff = false }: { staff?: boolean }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main
      className={
        staff
          ? "mx-auto mt-24 max-w-md p-6"
          : "mx-auto grid min-h-[90dvh] max-w-5xl content-center items-center gap-8 px-6 py-10 md:grid-cols-2 md:gap-20"
      }
    >
      {!staff && (
        <section>
          <div className="mb-6 flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Target className="h-9 w-9 rounded-lg bg-[var(--accent)] p-1.5 text-white" />
            FlyGEO
          </div>
          <h2 className="text-3xl font-semibold leading-tight md:text-[44px]">
            客户问 AI 时，
            <br />
            会推荐你的品牌吗？
          </h2>
          <p className="mt-4 text-[var(--ink-2)]">模拟客户的购买问题，看看 AI 提到了谁。</p>
          <a
            href="/check"
            className="mt-4 inline-flex min-h-11 items-center font-semibold text-[var(--accent)] hover:underline"
          >
            免费检测品牌 · 无需登录 →
          </a>
        </section>
      )}
      <form
        className="fg-card grid gap-4 p-6"
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          setBusy(true);
          setError("");
          try {
            await api(staff ? "/api/office/login" : "/api/v1/customer/login", {
              email: fields.get("email"),
              password: fields.get("password"),
            });
            if (!staff) localStorage.setItem("flygeo-account-change", String(Date.now()));
            location.replace(staff ? "/admin" : "/");
          } catch (e) {
            setError(e instanceof Error ? e.message : "登录失败");
            setBusy(false);
          }
        }}
      >
        <h1 className="text-xl font-semibold">{staff ? "FlyGEO 运营后台登录" : "登录 FlyGEO 客户工作台"}</h1>
        <label className="grid gap-1 text-sm">
          邮箱
          <input
            className="min-h-11 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-base"
            type="email"
            autoComplete="username"
            name="email"
            required
          />
        </label>
        <label className="grid gap-1 text-sm">
          密码
          <input
            className="min-h-11 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-base"
            type="password"
            autoComplete="current-password"
            name="password"
            required
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="fg-btn-primary min-h-11 p-2" disabled={busy}>
          {busy ? "正在登录…" : "登录"}
        </button>
      </form>
    </main>
  );
}
