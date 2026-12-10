"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useGeoStore, type GeoState } from "@/store/useGeoStore";
import { api } from "@/lib/business/client";
import type { AdminTenantRecord } from "@/types/geo";

const keys = [
  "apiUsageRates",
  "brandOwners",
  "monthlyApiBudget",
  "pricingPlans",
  "creditPacks",
  "creditCosts",
  "mediaChannels",
  "adminAuditLogs",
  "inboxMessages",
  "distributionGateways",
] as const;
type Config = Pick<GeoState, (typeof keys)[number]>;
export function OfficeWorkspace({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false),
    [message, setMessage] = useState("");
  useEffect(() => {
    let stopped = false,
      applying = false,
      saving = false,
      generation = 0;
    let acknowledged: GeoState | undefined;
    async function load() {
      if (saving) return;
      const ticket = ++generation;
      try {
        const res = await fetch("/api/office/state", { cache: "no-store" });
        if (stopped || ticket !== generation) return;
        if (res.status === 401) {
          location.replace("/login");
          return;
        }
        const data = (await res.json()) as {
          customers: AdminTenantRecord[];
          settings: Partial<Config>;
          error?: string;
        };
        if (stopped || ticket !== generation) return;
        if (!res.ok) throw new Error(data.error || "数据服务暂不可用");
        applying = true;
        const defaults = useGeoStore.getInitialState();
        const config = Object.fromEntries(keys.map((key) => [key, data.settings[key] ?? defaults[key]]));
        useGeoStore.setState({ ...config, adminTenants: data.customers });
        acknowledged = useGeoStore.getState();
        setReady(true);
      } catch (e) {
        if (!stopped) {
          setReady(false);
          setMessage(e instanceof Error ? e.message : "读取失败");
        }
      } finally {
        applying = false;
      }
    }
    async function flush() {
      if (saving || applying || !acknowledged || stopped) return;
      saving = true;
      try {
        while (!stopped) {
          const next = useGeoStore.getState(),
            prev = acknowledged;
          const customers = next.adminTenants.flatMap((t) => {
            const before = prev.adminTenants.find((c) => c.id === t.id);
            return before === t ? [] : [{ before: before ?? null, after: t }];
          });
          const config = Object.fromEntries(
            keys.filter((k) => prev[k] !== next[k]).map((k) => [k, { before: prev[k], after: next[k] }]),
          );
          if (!customers.length && !Object.keys(config).length) break;
          generation++;
          setMessage("正在保存到服务端…");
          await api("/api/office/changes", { customers, settings: config });
          acknowledged = next;
          setMessage("");
        }
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "保存失败");
        saving = false;
        await load();
      } finally {
        saving = false;
      }
    }
    const unsubscribe = useGeoStore.subscribe(() => {
      void flush();
    });
    const guard = (e: BeforeUnloadEvent) => {
      if (saving) e.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    window.addEventListener("focus", load);
    window.addEventListener("flygeo-imported", load);
    const timer = setInterval(load, 30000);
    void load();
    return () => {
      stopped = true;
      clearInterval(timer);
      unsubscribe();
      window.removeEventListener("beforeunload", guard);
      window.removeEventListener("focus", load);
      window.removeEventListener("flygeo-imported", load);
    };
  }, []);
  return (
    <>
      {message && (
        <p role="status" className="mx-auto max-w-5xl p-3">
          {message}
        </p>
      )}
      {ready ? children : <p className="p-6">正在连接运营后台…</p>}
    </>
  );
}
