"use client";

import { Eye, PanelsTopLeft } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/business/client";
import type { AdminTenantRecord } from "@/types/geo";

export function OpenWorkspace({ customer }: { customer?: AdminTenantRecord }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const disabled = customer && customer.status !== "active";

  async function open() {
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      const { ticket, productOrigin } = await api<{ ticket: string; productOrigin: string }>(
        "/api/office/workspace",
        customer ? { mode: "preview", customerId: customer.id } : { mode: "personal" },
      );
      const form = document.createElement("form");
      form.method = "POST";
      form.action = new URL("/api/v1/workspace", productOrigin).href;
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "ticket";
      field.value = ticket;
      form.append(field);
      document.body.append(form);
      form.submit();
      form.remove();
    } catch (e) {
      setError(e instanceof Error ? e.message : "工作台暂时不可用");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button type="button" disabled={busy || disabled} onClick={open}
        title={disabled ? "已停用的客户无法预览" : customer ? "只读查看 " + customer.companyName : "进入独立的管理员工作台"}
        className={customer
          ? "inline-flex items-center gap-1 font-medium text-[var(--accent)] disabled:opacity-50"
          : "fg-btn-primary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-medium disabled:opacity-50"}>
        {customer ? <Eye size={15} /> : <PanelsTopLeft size={16} />}
        {busy ? "正在打开…" : customer ? "查看客户视角" : "我的工作台"}
      </button>
      {error && <p role="alert" className="max-w-64 text-xs text-[var(--down)]">{error}</p>}
    </div>
  );
}
