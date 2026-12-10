"use client";
import { useState } from "react";
import { api } from "@/lib/business/client";
export function WorkspaceLogin({ staff = false }: { staff?: boolean }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="mx-auto mt-24 max-w-md p-6">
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
          <input className="rounded border p-2" type="email" autoComplete="username" name="email" required />
        </label>
        <label className="grid gap-1 text-sm">
          密码
          <input
            className="rounded border p-2"
            type="password"
            autoComplete="current-password"
            name="password"
            required
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="fg-btn-primary p-2" disabled={busy}>
          登录
        </button>
      </form>
    </main>
  );
}
