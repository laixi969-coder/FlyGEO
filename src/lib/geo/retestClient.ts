"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/business/client";
import { useGeoStore } from "@/store/useGeoStore";
import type { GeoArticle } from "@/types/geo";
import type { RetestData, RetestPlan, RetestResult, RetestSnapshot } from "./retests";
import { mergeSamples, savedLocally } from "@/store/workspaceStorage";
import { confirmedCitation, reconcileAction } from "./verification";

const path = "/api/geo/retests";
export const fetchResult = (id: string, day: number) =>
  api<RetestResult>(path + "?plan=" + encodeURIComponent(id) + "&day=" + day);
export function matchesPlan(a: GeoArticle, p: RetestPlan) {
  return (
    a.id === p.article && a.brandId === p.brand && a.publishedUrl === p.url && a.linkRecordedAt === p.recordedAt
  );
}
function hasRound(a: GeoArticle, id?: string) {
  return Boolean(
    id && [a.verification, ...(a.verificationHistory ?? [])].some((v) => v?.evidence?.afterRound === id),
  );
}

export function mergeRetest(result: RetestResult) {
  useGeoStore.setState((s) => {
    const v = result.verification;
    const article = s.articles.find(
      (a) =>
        a.brandId === result.brand &&
        a.id === result.article &&
        a.publishedUrl === v.evidence?.targetUrl &&
        a.linkRecordedAt === result.recordedAt,
    );
    if (!article || hasRound(article, v.evidence?.afterRound)) return s;
    const history = [
      ...(article.verificationHistory ?? []),
      ...(article.verification ? [article.verification] : []),
      v,
    ].sort((a, b) => Date.parse(a.verifiedAt) - Date.parse(b.verifiedAt));
    const current = history.filter(previous => previous.evidence?.targetUrl === article.publishedUrl &&
      (!previous.evidence?.recordedAt || previous.evidence.recordedAt === article.linkRecordedAt) &&
      Date.parse(previous.verifiedAt) >= Date.parse(article.linkRecordedAt!)).at(-1) ?? v;
    const updated = {
      ...article,
      verification: current,
      verificationHistory: history.filter(previous => previous !== current),
      updatedAt: new Date().toISOString(),
    };
    const cited = confirmedCitation(updated);
    if (cited) updated.status = "indexed";
    else if (updated.status === "indexed" && article.verification?.evidence && updated.verification === v)
      updated.status = "published";
    const fresh = result.results.filter(p => p.brandId === article.brandId);
    const articles = s.articles.map(a => a === article ? updated : a);
    return {
      articles,
      actionItems: reconcileAction(s.actionItems, articles, updated),
      probes: mergeSamples(s.probes, fresh)
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  });
}

export function useRetests(brand: string) {
  const [current, setCurrent] = useState<{ brand: string; data: RetestData }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const writing = useRef(false);

  const refresh = useCallback(
    async (change?: { action: string; plan?: string; input?: RetestSnapshot }) => {
      if (!brand || writing.current) return;
      const ticket = ++generation.current;
      if (change) {
        writing.current = true;
        setBusy(true);
      }
      try {
        const data = await api<RetestData>(
          path + "?brand=" + encodeURIComponent(brand),
          change && { brand, ...change },
        );
        if (ticket !== generation.current) return;
        setCurrent({ brand, data });
        setError("");
        for (const plan of data.plans) {
          if (plan.brand !== brand) continue;
          const article = useGeoStore.getState().articles.find((a) => matchesPlan(a, plan));
          if (!article) continue;
          for (const run of plan.runs) {
            if (!["success", "partial"].includes(run.state)) continue;
            if (hasRound(article, run.roundId ?? undefined)) continue;
            const record = await fetchResult(plan.id, run.day);
            if (ticket !== generation.current) return;
            mergeRetest(record);
            await savedLocally();
          }
        }
      } catch (e) {
        if (ticket === generation.current) setError(e instanceof Error ? e.message : "无法读取服务器复测计划");
      } finally {
        if (change) {
          writing.current = false;
          setBusy(false);
        }
      }
    },
    [brand],
  );
  useEffect(() => {
    const load = () => void refresh();
    load();
    const timer = setInterval(load, 30000);
    window.addEventListener("focus", load);
    return () => {
      generation.current++;
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [refresh]);
  return { data: current?.brand === brand ? current.data : undefined, error, busy, refresh };
}
export type RetestManager = ReturnType<typeof useRetests>;

// A local URL replacement must not leave an old paid schedule running invisibly.
export async function checkPlanBeforeEdit(article: GeoArticle) {
  if (!article.publishedUrl || !article.linkRecordedAt || article.providerMode !== "live") return;
  const info = await api<RetestData>(path + "?brand=" + encodeURIComponent(article.brandId));
  if (info.plans.some((p) => matchesPlan(article, p) && ["active", "paused"].includes(p.state)))
    throw new Error("该稿件有服务器复测计划，请先在「效果验证与月报」停止计划，再修改链接或删除稿件。");
}
