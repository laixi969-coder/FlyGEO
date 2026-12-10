"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/business/client";
import type { BillingEntry } from "./customerBilling";

const readLedger = () => api<BillingEntry[]>("/api/office/billing");

export async function saveBillingEntries(incoming: BillingEntry[], _customers: Set<string>, original?: BillingEntry) {
  const result = await api<{saved:number; skipped:number}>("/api/office/billing",{ rows:incoming, original });
  window.dispatchEvent(new Event("flygeo-billing"));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("flygeo-billing");
    channel.postMessage("updated");
    channel.close();
  }
  return result;
}

export function useBillingLedger() {
  const [entries, setEntries] = useState<BillingEntry[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let generation = 0;
    async function refresh() {
      const version = ++generation;
      try {
        const rows = await readLedger();
        if (version === generation) { setEntries(rows); setError(false); }
      } catch { if (version === generation) { setEntries(null); setError(true); } }
    }
    void refresh();
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("flygeo-billing");
    channel?.addEventListener("message", refresh);
    window.addEventListener("flygeo-billing", refresh);
    window.addEventListener("focus", refresh);
    return () => { generation++; channel?.close(); window.removeEventListener("flygeo-billing", refresh); window.removeEventListener("focus", refresh); };
  }, []);
  return { entries, error };
}
