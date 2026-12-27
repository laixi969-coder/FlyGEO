"use client";
import { createContext, useContext, useEffect, useState, useRef, useMemo } from "react";
import { api } from "@/lib/business/client";
import { dailyBank } from "@/lib/geo/enterpriseReview";
import { importWebObservations } from "@/lib/geo/webObservations";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import type { GuestStatus, Delivery } from "@/lib/geo/guestMonitor";
import type { ProbeResult } from "@/types/geo";
import { useGeoStore } from "@/store/useGeoStore";
import { savedLocally, storageStatus } from "@/store/workspaceStorage";

const path = "/api/geo/monitor";
type Monitor = {
  data?: GuestStatus;
  error?: string;
  withheld?: number;
  changed?: boolean;
  busy?: boolean;
  submit?: (command: object) => Promise<boolean>;
};
const Context = createContext<Monitor>({});
export const useMonitor = () => useContext(Context);

export function GuestMonitor({ children }: { children: React.ReactNode }) {
  const id = useGeoStore((s) => s.activeBrandId);
  const brand = useGeoStore((s) => s.brands.find((b) => b.id === id));
  const prompts = useGeoStore((s) => s.prompts);
  const company = useGeoStore(
    (s) =>
      s.adminTenants.find((t) => t.id === (s.brandOwners[id] || document.documentElement.dataset.customer))
        ?.companyName,
  );
  const enabled = brand && id !== DEMO_BRAND_ID && document.documentElement.dataset.view !== "preview";
  const approved = useMemo(
    () =>
      new Set(
        enabled
          ? dailyBank({ brand, prompts, company })
              .filter((q) => !q.issue)
              .map((q) => q.text)
          : [],
      ),
    [enabled, brand, prompts, company],
  );
  const [state, update] = useState<Monitor & { brand?: string }>({});

  const version = useRef(0);
  const [busy, pending] = useState(false);
  const current = state.brand === id ? state : {};
  useEffect(() => {
    if (!enabled || busy) return;
    const token = ++version.current;
    let live = true,
      working = false,
      after = 0,
      withheld = 0,
      last = "";
    const valid = () => live && token === version.current && useGeoStore.getState().activeBrandId === id;
    const url = path + "?brand=" + encodeURIComponent(id);
    async function sync() {
      if (!valid() || working) return;
      working = true;
      try {
        await savedLocally();
        if (!valid() || storageStatus() !== "ready") return;
        let data = await api<GuestStatus>(url);
        if (!valid()) return;
        const plan = data.plan;
        const changed = !!plan?.daily.questions.some((q) => !approved.has(q));
        if (changed && plan?.state === "active") {
          data = await api<GuestStatus>(path, { brand: id, action: "pause", id: plan.id });
        }
        if (!valid()) return;
        update({ brand: id, data, changed, withheld });
        if (!plan || last === plan.feed.last) return;
        if (!after) {
          const saved = useGeoStore.getState().probes.filter((p) => p.brandId === id && p.id.startsWith("guest-"));
          const latest = saved.find((p) => p.id === plan.feed.last);
          if (latest && saved.length === plan.feed.count) {
            last = latest.id;
            after = Number(last.split("-").at(-1));
            return;
          }
        }
        // Delivery order follows committed answers, not reservation time. Replaying a page after
        // a failed local write or a tab restart must never create new independent sessions.
        while (valid()) {
          const page = await api<Delivery[]>(url + "&after=" + after);
          if (!valid() || !page.length) break;
          const s = useGeoStore.getState();
          const eligible = page.filter((r) => approved.has(r.observation.question));
          let skipped = page.length - eligible.length;
          const fresh: ProbeResult[] = [];
          const ids = new Map(eligible.map((r) => [r.observation.sourceUrl, r.id]));
          function append(rows: Delivery[]) {
            const { items } = importWebObservations(
              rows.map((r) => r.observation),
              brand!,
              s.prompts,
              s.probes,
            );
            for (const item of items) fresh.push({ ...item, id: ids.get(item.observationUrl)! });
          }
          if (eligible.length)
            try {
              append(eligible);
            } catch {
              // One disputed transcript must not hide the other platforms.
              for (const row of eligible)
                try {
                  append([row]);
                } catch {
                  skipped++;
                }
            }
          if (fresh.length) await s.addProbeResults(fresh);
          if (!valid() || storageStatus() !== "ready") break;
          withheld += skipped;
          after = page.at(-1)!.seq;
          last = page.at(-1)!.id;
          update({ brand: id, data, changed, withheld });
          if (page.length < 20) break;
        }
      } catch (e) {
        if (valid())
          update((last) => ({
            ...(last.brand === id ? last : {}),
            brand: id,
            error: e instanceof Error ? e.message : "无法同步官网监测。",
          }));
      } finally {
        working = false;
      }
    }
    void sync();
    const timer = setInterval(sync, 30000);
    window.addEventListener("focus", sync);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [enabled, id, approved, busy, brand]);
  async function submit(command: object) {
    if (busy || !enabled) return false;
    ++version.current;
    pending(true);
    try {
      const data = await api<GuestStatus>(path, { ...command, brand: id });
      if (useGeoStore.getState().activeBrandId === id) update({ brand: id, data });
      return true;
    } finally {
      pending(false);
    }
  }
  return (
    <Context.Provider value={{ ...current, busy, submit: enabled ? submit : undefined }}>
      {children}
    </Context.Provider>
  );
}

export function GuestNotice() {
  const { data, withheld, error, changed } = useMonitor();
  const plan = data?.plan;
  if (!plan || plan.state === "cancelled") return null;
  const offline = plan.sites.filter((s) => !data.stations.some((t) => t.station === s.station && t.online)).length;
  const blocked = plan.rows.filter((r) => r.error).length;
  const warnings = [
    error && "监测同步中断",
    changed && plan.state === "paused" && "题库变化，已暂停",
    !!withheld && withheld + " 份未入库",
    !!blocked && blocked + " 组采样异常",
    plan.state === "active" && !!offline && offline + " 个采集点离线",
    !!plan.missed && plan.missed + " 项过往缺测",
  ].filter(Boolean);
  return warnings.length ? (
    <aside role="status" className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-2 text-sm">
      官网监测　{warnings.join(" · ")}　
      <a className="underline" href="/effect?entry=official_web&monitor=1#impact-tabs">
        查看计划
      </a>
    </aside>
  ) : null;
}
