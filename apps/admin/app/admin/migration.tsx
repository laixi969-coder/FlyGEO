"use client";

import { useState } from "react";
import { api } from "@/lib/business/client";
import { isCustomerAccount } from "@/data/pricing";
import type { LegacySnapshot } from "@/lib/business/migration";

async function readOldStore<T>(database: string, store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(database);
    let absent = false;
    req.onupgradeneeded = () => {
      absent = true;
      req.transaction?.abort();
    };
    req.onerror = () => (absent ? resolve([]) : reject(req.error));
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(store)) {
        db.close();
        reject(new Error("旧数据库结构不匹配。"));
        return;
      }
      const result = db.transaction(store).objectStore(store).getAll();
      result.onsuccess = () => {
        db.close();
        resolve(result.result);
      };
      result.onerror = () => {
        db.close();
        reject(result.error);
      };
    };
  });
}
export async function legacySnapshot(): Promise<LegacySnapshot> {
  const saved = JSON.parse(localStorage.getItem("flygeo-studio-v1") || "{}").state || {};
  const [billing, usage] = await Promise.all([
    readOldStore<LegacySnapshot["billing"][number]>("flygeo-customer-billing", "entries"),
    readOldStore<LegacySnapshot["usage"][number]>("flygeo-api-usage", "receipts"),
  ]);
  return {
    version: 1,
    customers: (saved.adminTenants || []).filter(isCustomerAccount),
    billing,
    usage,
    settings: Object.fromEntries(
      ["apiUsageRates", "brandOwners", "monthlyApiBudget"]
        .filter((k) => saved[k] != null)
        .map((k) => [k, saved[k]]),
    ),
  };
}
type Stats = {
  customers: number;
  billing: number;
  receipts: number;
  calls: number;
  added: number;
  matched: number;
  paymentsCents: number;
  refundsCents: number;
  expensesCents: number;
  renewals: number;
};
export function LegacyMigration() {
  const [source, setSource] = useState<LegacySnapshot>(),
    [stats, setStats] = useState<Stats>(),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function check(read: () => Promise<LegacySnapshot>) {
    setBusy(true);
    setSource(undefined);
    setStats(undefined);
    setMessage("");
    try {
      const data = await read();
      setStats(await api<Stats>("/api/office/migration", { source: data, commit: false }));
      setSource(data);
      setMessage("预检通过");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "核对失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="fg-card space-y-3 p-5 text-sm">
      <h2 className="font-semibold">旧工作区迁移与核对</h2>
      <p>
        在旧工作区的浏览器和地址上读取，或载入从旧地址导出的迁移文件。核对客户编号、流水、到期日、金额和每条用量回执。
      </p>
      <button disabled={busy} className="fg-btn-secondary px-3 py-2" onClick={() => check(legacySnapshot)}>
        核对当前浏览器旧数据
      </button>{" "}
      <button
        className="fg-btn-secondary px-3 py-2"
        disabled={busy}
        onClick={async () => {
          try {
            const data = await legacySnapshot();
            const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
            const a = document.createElement("a");
            a.href = url;
            a.download = "flygeo-legacy-ledger.json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (e) {
            setMessage(e instanceof Error ? e.message : "导出失败");
          }
        }}
      >
        导出本机旧数据
      </button>{" "}
      <label>
        载入迁移文件{" "}
        <input
          type="file"
          accept=".json"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void check(async () => JSON.parse(await f.text()));
          }}
        />
      </label>
      {stats && (
        <p>
          客户 {stats.customers} · 账务 {stats.billing} · 续约 {stats.renewals} · 回执 {stats.receipts} · 调用{" "}
          {stats.calls} · 新增 {stats.added} · 已匹配 {stats.matched}
          <br />
          收款 ¥{(stats.paymentsCents / 100).toFixed(2)} · 退款 ¥{(stats.refundsCents / 100).toFixed(2)} ·
          直接成本 ¥{(stats.expensesCents / 100).toFixed(2)}
        </p>
      )}
      {source && (
        <button
          disabled={busy}
          className="fg-btn-primary px-3 py-2"
          onClick={async () => {
            setBusy(true);
            try {
              setStats(await api<Stats>("/api/office/migration", { source, commit: true }));
              setSource(undefined);
              setMessage("已迁移，服务端逐条回读一致。");
              window.dispatchEvent(new Event("flygeo-imported"));
            } catch (e) {
              setMessage(e instanceof Error ? e.message : "迁移失败");
            } finally {
              setBusy(false);
            }
          }}
        >
          确认迁移并复核
        </button>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
