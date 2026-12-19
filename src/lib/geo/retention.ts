import type { ActionItem, BrandProfile, GeoArticle, ProbeResult } from "@/types/geo";
import { DEMO_BRAND_ID } from "./measurements";
import { comparisonIssue, roundsByTime } from "./verification";
import { questionKey } from "./userQuestions";

const day = 86400000;
function monday(at: number) {
  const date = new Date(at + 8 * 3600000);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

// Local account only. Never send customer questions or dates to analytics.
export function retention(
  brands: BrandProfile[],
  probes: ProbeResult[],
  actions: ActionItem[],
  articles: GeoArticle[],
  now: number,
) {
  let eligible = 0,
    activated = 0,
    pending = 0,
    waiting = 0;
  const cohorts = new Map<string, { eligible: number; completed: number }>();
  const byBrand = new Map<string, ProbeResult[]>();
  for (const p of probes) {
    if (p.providerMode !== "live" || !p.answerText?.trim() || !Number.isFinite(Date.parse(p.createdAt)))
      continue;
    const rows = byBrand.get(p.brandId) ?? [];
    rows.push(p);
    byBrand.set(p.brandId, rows);
  }
  for (const brand of brands) {
    if (brand.id === DEMO_BRAND_ID || brand.excludeFromMetrics) continue;
    const created = Date.parse(brand.createdAt);
    const rows = byBrand.get(brand.id) ?? [];
    if (Number.isFinite(created)) {
      if (created + 7 * day <= now) {
        eligible++;
        if (
          rows.some((p) => Date.parse(p.createdAt) >= created && Date.parse(p.createdAt) <= created + 7 * day)
        )
          activated++;
      } else pending++;
    }
    const baseline = roundsByTime(rows)
      .reverse()
      .find((r) => !comparisonIssue(r.list, r.list));
    if (!baseline) continue;
    const end = baseline.latestAt + 30 * day;
    if (now < end) {
      waiting++;
      continue;
    }
    const week = monday(baseline.latestAt);
    const cohort = cohorts.get(week) ?? { eligible: 0, completed: 0 };
    cohort.eligible++;
    const completed = articles.some((a) => {
      if (a.brandId !== brand.id || !a.actionId || !a.publishedUrl || !a.linkRecordedAt) return false;
      const action = actions.find((x) => x.id === a.actionId && x.brandId === brand.id);
      const published = Date.parse(a.linkRecordedAt);
      if (
        !action ||
        questionKey(action.promptText) !== questionKey(a.targetPrompt) ||
        !(published >= baseline.latestAt && published <= end)
      )
        return false;
      return [...(a.verificationHistory ?? []), a.verification].some((v) => {
        const e = v?.evidence;
        if (
          !v ||
          !e ||
          e.reason ||
          e.failed ||
          !e.samples.length ||
          !e.beforeRound ||
          !e.afterRound ||
          e.targetUrl !== a.publishedUrl
        )
          return false;
        const at = Date.parse(v.verifiedAt);
        if (!(at >= published && at <= end)) return false;
        const match = (p: ProbeResult) => questionKey(p.promptText) === questionKey(a.targetPrompt);
        const before = rows.filter((p) => p.roundId === e.beforeRound && match(p));
        const after = rows.filter((p) => p.roundId === e.afterRound && match(p));
        return (
          after.length === e.samples.length &&
          e.samples.every((s) => after.some((p) => p.id === s.probeId)) &&
          !comparisonIssue(before, after, true)
        );
      });
    });
    if (completed) cohort.completed++;
    cohorts.set(week, cohort);
  }
  return {
    eligible,
    activated,
    pending,
    waiting,
    weeks: [...cohorts.entries()].sort(([a], [b]) => b.localeCompare(a)),
  };
}
