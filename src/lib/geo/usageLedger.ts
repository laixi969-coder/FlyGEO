"use client";

import { useEffect, useState } from "react";
import { useGeoStore } from "@/store/useGeoStore";
import type { UsageReceipt } from "./apiUsage";

let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("flygeo-api-usage", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("receipts", { keyPath: "id" });
        store.createIndex("at", "at");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { opening = undefined; throw error; });
  }
  return opening;
}

// Snapshot ownership at dispatch, even when the brand is reassigned while the request is in flight.
export async function fetchBrandUsage(brandId: string | undefined, url: string, init: RequestInit) {
  const owners = useGeoStore.getState().brandOwners;
  const tenantId = brandId && Object.hasOwn(owners, brandId) ? owners[brandId] : undefined;
  const response = await fetch(url, init);
  return { response, data: await readUsageJson(response, tenantId) };
}

export async function readUsageJson(response: Response, tenantId?: string) {
  const body = await response.json();
  const receipt = body?.usageReceipt as UsageReceipt | undefined;
  if (receipt?.id && receipt.items?.length) {
    try {
      const db = await database();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("receipts", "readwrite");
        const insert = tx.objectStore("receipts").add({ ...receipt, tenantId });
        insert.onerror = event => {
          if (insert.error?.name === "ConstraintError") event.preventDefault();
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      window.dispatchEvent(new Event("flygeo-usage"));
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("flygeo-usage");
        channel.postMessage(receipt.id);
        channel.close();
      }
    } catch {
      // A full or disabled browser database must not discard the business response.
      console.warn("FlyGEO 无法保存本次 API 用量回执。");
    }
  }
  return body;
}

export async function readUsageSince(start: number): Promise<UsageReceipt[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction("receipts").objectStore("receipts").index("at").getAll(IDBKeyRange.lowerBound(start));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function useUsageReceiptsSince(start: number) {
  const [result, setResult] = useState<{ start: number; receipts: UsageReceipt[] | null; error: boolean }>();
  useEffect(() => {
    let generation = 0;
    async function load() {
      const version = ++generation;
      try {
        const receipts = await readUsageSince(start);
        if (version === generation) setResult({ start, receipts, error: false });
      } catch {
        if (version === generation) setResult({ start, receipts: null, error: true });
      }
    }
    void load();
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("flygeo-usage");
    channel?.addEventListener("message", load);
    window.addEventListener("focus", load);
    window.addEventListener("flygeo-usage", load);
    return () => { generation++; channel?.close(); window.removeEventListener("focus", load); window.removeEventListener("flygeo-usage", load); };
  }, [start]);
  return result?.start === start ? result : { receipts: null, error: false };
}
