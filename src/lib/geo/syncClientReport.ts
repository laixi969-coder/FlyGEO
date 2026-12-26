"use client";

import { productFetch } from "@/lib/business/client";
import { forDelivery,makeClientReport, type ReportHandle } from "./clientReport";
import { useGeoStore } from "@/store/useGeoStore";

const lists = new Map<string, ReportHandle[]>();
export const reportLinks = (brand: string) => lists.get(brand) ?? [];
export async function manageLink(brand: string, payload: object) {
  const response = await productFetch("/api/client-reports/manage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ brand, ...payload }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "操作失败，请重试");
  try {
    localStorage.setItem(versionSignal, JSON.stringify({ brandId: brand, date: Date.now() }));
  } catch {}
  await lookupReport(brand, true);
}
const known = new Map<string, ReportHandle | null>();
const loading = new Map<string, Promise<ReportHandle | null>>();
const active = new Map<string, Promise<ReportHandle>>();
const lastError = new Map<string, string>();
const versionSignal = "flygeo-client-report-version";
export const shareEvent = "flygeo-client-report-updated";
export const reportHandle = (brand: string) => known.get(brand) || null;
export const reportError = (brand: string) => lastError.get(brand) || "";
function notify(brand: string) { window.dispatchEvent(new CustomEvent(shareEvent, { detail: brand })); }

export async function lookupReport(brand: string, refresh = false) {
  if (refresh) {
    await loading.get(brand)?.catch(() => {});
    known.delete(brand);
    lastError.delete(brand);
  }
  if (known.has(brand)) return reportHandle(brand);
  const existing = loading.get(brand);
  if (existing) return existing;
  const task = (async () => {
    const response = await productFetch("/api/client-reports/manage?brand=" + encodeURIComponent(brand), {
      cache: "no-store",
    });
    if (!response.ok) throw new Error("暂时无法读取客户链接");
    const { report, links } = await response.json();
    lists.set(brand, links ?? []);
    known.set(brand, report);
    notify(brand);
    return report as ReportHandle | null;
  })();
  loading.set(brand, task);
  try {
    return await task;
  } finally {
    loading.delete(brand);
  }
}

export async function syncReport(brandId: string): Promise<ReportHandle | null> {
  const previous = active.get(brandId);
  if (previous) {
    await previous;
    return syncReport(brandId);
  }
  const ownerReport = await lookupReport(brandId);
  if (!ownerReport) return null;
  if (active.has(brandId)) return syncReport(brandId);
  const { brands, prompts, probes, articles, actionItems } = useGeoStore.getState();
  const brand = brands.find(b => b.id === brandId);
  if (!brand) throw new Error("找不到当前品牌");
  const raw = makeClientReport(brand, prompts, probes, articles, actionItems, ownerReport.options?.platformIds);
  const task = (async () => {
    const response = await productFetch("/api/client-reports/manage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brand: brandId, action:"sync",id:ownerReport.id, revision: ownerReport.revision, data: ownerReport.options?forDelivery(raw,ownerReport.options):forDelivery(raw,{issuer:"",originals:true,notes:true,conversations:true}) })
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 409) known.delete(brandId);
      throw new Error(result.error || "客户报表同步失败");
    }
    const report: ReportHandle = result.report;
    lists.set(
      brandId,
      reportLinks(brandId).map((r) => (r.id === report.id ? report : r)),
    );
    known.set(brandId, report); lastError.delete(brandId); notify(brandId);
    if (ownerReport?.revision !== report.revision) {
      try { localStorage.setItem(versionSignal, JSON.stringify({ brandId, revision: report.revision })); } catch { /* The report is already saved. */ }
    }
    return report;
  })();
  active.set(brandId, task);
  try { return await task; } catch (e) {
    lastError.set(brandId, e instanceof Error ? e.message : "客户报表同步失败"); notify(brandId);
    throw e;
  } finally { active.delete(brandId); }
}

// Once a client link exists, send fresh observations and keyword edits from any workspace page.
export function watchClientReports() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = new Set<string>();
  const markRows = <T extends { id: string; brandId: string }>(next: T[], previous: T[]) => {
    if (next === previous) return;
    const before = new Map(previous.map(row => [row.id, row]));
    for (const row of next) {
      const old = before.get(row.id);
      if (old !== row) { changed.add(row.brandId); if (old) changed.add(old.brandId); }
      before.delete(row.id);
    }
    for (const row of before.values()) changed.add(row.brandId);
  };
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key !== versionSignal || !event.newValue) return;
    try {
      const { brandId } = JSON.parse(event.newValue);
      if (typeof brandId !== "string") return;
      known.delete(brandId);
      void lookupReport(brandId).catch(() => undefined);
    } catch { /* Ignore invalid storage signals. */ }
  };
  const retry = () => { for (const id of lastError.keys()) void syncReport(id).catch(() => undefined); };
  window.addEventListener("storage", fromOtherTab);
  window.addEventListener("online", retry);
  const unsubscribe = useGeoStore.subscribe((next, previous) => {
    if (next.prompts === previous.prompts && next.probes === previous.probes && next.brands === previous.brands && next.articles===previous.articles && next.actionItems===previous.actionItems) return;
    markRows(next.articles, previous.articles);
    markRows(next.actionItems, previous.actionItems);
    markRows(next.prompts, previous.prompts);
    markRows(next.probes, previous.probes);
    if (next.brands !== previous.brands) {
      const names = new Map(previous.brands.map(b => [b.id, b]));
      for (const b of next.brands) if (names.get(b.id) !== b) changed.add(b.id);
    }
    if (!changed.size) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const id of changed) void syncReport(id).catch(() => undefined);
      changed.clear();
    }, 900);
  });
  return () => {
    unsubscribe(); clearTimeout(timer);
    window.removeEventListener("storage", fromOtherTab); window.removeEventListener("online", retry);
    for (const id of changed) void syncReport(id).catch(() => undefined);
  };
}
