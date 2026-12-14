"use client";

import { ArrowLeft, Eye, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { productFetch } from "@/lib/business/client";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { useGeoStore } from "@/store/useGeoStore";

export function WorkspaceViewBar() {
  const { view, office, viewName } = document.documentElement.dataset;
  const preview = view === "preview";
  const accountPage = usePathname() === "/account";
  const demo = useGeoStore(s => !s.activeBrandId || s.activeBrandId === DEMO_BRAND_ID);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!view || !office) return null;

  async function leave() {
    setBusy(true);
    try {
      const response = await productFetch("/api/v1/workspace", { method: "DELETE" });
      if (!response.ok) throw new Error();
      location.replace(office + (preview ? "/admin?tab=tenants" : "/admin"));
    } catch {
      setBusy(false);
      setError(true);
    }
  }

  return (
    <div className={`flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[var(--border)] px-4 py-2 text-xs sm:px-6 lg:px-8 ${
      preview ? "bg-[var(--warn-soft)] text-[var(--warn)]" : "bg-[var(--accent-soft)] text-[var(--accent)]"
    }`}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold">
          {preview ? <Eye className="shrink-0" size={15} /> : <ShieldCheck className="shrink-0" size={15} />}
          <span className="truncate">{preview ? "只读 · " + viewName : "管理员工作台"}</span>
        </span>
        {preview && <>
          <span>{accountPage ? "套餐与用量来自服务端" : demo ? "示例品牌 · 未同步其他设备数据" : "品牌数据来自本机浏览器"}</span>
          {!accountPage && <Link href="/account" className="font-medium underline underline-offset-2">查看客户账单</Link>}
        </>}
      </div>
      <button type="button" onClick={leave} disabled={busy}
        className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-current/25 bg-[var(--bg)] px-2.5 font-medium hover:underline">
        <ArrowLeft size={14} />{busy ? "正在返回…" : error ? "返回失败，点此重试" : "返回运营后台"}
      </button>
    </div>
  );
}
