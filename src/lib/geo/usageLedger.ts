"use client";

import { useEffect, useState } from "react";
import { hostedSamples, platformKey } from "./creditQuote";
import { useGeoStore } from "@/store/useGeoStore";
import { api, productFetch } from "@/lib/business/client";
import type { UsageReceipt } from "./apiUsage";

export async function fetchBrandUsage(brandId: string | undefined, url: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  if (brandId) headers.set("x-flygeo-brand",brandId);
  if (typeof init.body === "string" && ["/api/geo/probe","/api/geo/content","/api/geo/keyword-mining"].includes(url)) {
    const body = JSON.parse(init.body);
    const rates = useGeoStore.getState().creditCosts;
    const quote = url.endsWith("/probe")
      ? hostedSamples(body.engines ?? [], body.prompts?.length ?? 0, body.samplesPerPrompt ?? 1, body.onlySlots) * rates.probePerCall
      : url.endsWith("/content")
        ? body.primaryEngine && platformKey(body.primaryEngine) ? rates.articleGeneration : 0
        : body.integrations?.api5118Key?.trim() ? 0 : rates.keywordLiveScan;
    headers.set("x-flygeo-credit-limit", String(quote));
    if (!headers.has("x-flygeo-operation"))
      headers.set("x-flygeo-operation", crypto.getRandomValues(new Uint32Array(4)).join("-"));
  }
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
