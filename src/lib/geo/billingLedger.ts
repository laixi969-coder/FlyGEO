"use client";

import { useEffect, useState } from "react";
import { billingKey, calendarDate, prepareBillingChange, type BillingEntry } from "./customerBilling";

let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("flygeo-customer-billing", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("entries");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    }).catch(error => { opening = undefined; throw error; });
  }
  return opening;
}

async function readLedger(): Promise<BillingEntry[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction("entries").objectStore("entries").getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBillingEntries(incoming: BillingEntry[], customers: Set<string>, original?: BillingEntry) {
  const db = await database();
  const result = await new Promise<{ saved: number; skipped: number }>((resolve, reject) => {
    const tx = db.transaction("entries", "readwrite");
    const store = tx.objectStore("entries");
    const request = store.getAll();
    let error: unknown;
    let saved = 0, skipped = 0;
    request.onsuccess = () => {
      try {
        const change = prepareBillingChange(request.result, incoming, customers, calendarDate(), original);
        saved = change.changes.length;
        skipped = change.skipped;
        if (original && saved && billingKey(incoming[0]) !== billingKey(original)) store.delete(billingKey(original));
        for (const row of change.changes) store.put(row, billingKey(row));
      } catch (e) { error = e; tx.abort(); }
    };
    tx.oncomplete = () => resolve({ saved, skipped });
    tx.onabort = () => reject(error ?? tx.error ?? new Error("台账未能保存。"));
  });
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
