"use client";

import { useEffect, useState } from "react";
import { api, productFetch } from "@/lib/business/client";
import type { UsageReceipt } from "./apiUsage";

export async function fetchBrandUsage(brandId: string | undefined, url: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  if (brandId) headers.set("x-flygeo-brand",brandId);
  const response = await productFetch(url, {...init,headers});
  return { response, data: await readUsageJson(response) };
}

export async function readUsageJson(response: Response) { return response.json(); }

export function readUsageSince(start: number): Promise<UsageReceipt[]> {
  return api("/api/office/usage?since=" + start);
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
    const timer = window.setInterval(load, 30000);
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("flygeo-usage");
    channel?.addEventListener("message", load);
    window.addEventListener("focus", load);
    window.addEventListener("flygeo-usage", load);
    return () => { clearInterval(timer); generation++; channel?.close(); window.removeEventListener("focus", load); window.removeEventListener("flygeo-usage", load); };
  }, [start]);
  return result?.start === start ? result : { receipts: null, error: false };
}
