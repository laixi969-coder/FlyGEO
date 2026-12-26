import { db } from "./database";
import { DEMO_BRAND_ID, liveAnswers } from "@/lib/geo/measurements";
import { effectiveProbe } from "@/lib/geo/analyzeAnswer";
import { diagnoseQuestions } from "@/lib/geo/opportunities";
import { matchesQuestion } from "@/lib/geo/questionProgress";
import { hasComparableRetest, retention } from "@/lib/geo/retention";
import type { ActionItem, BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "@/types/geo";

type Snapshot = {
  brand: BrandProfile;
  probes: ProbeResult[];
  prompts: MonitorPrompt[];
  actionItems: ActionItem[];
  articles: GeoArticle[];
};

function metrics(data: Snapshot, now: number) {
  const brand = data.brand;
  const scoped = <T extends { id: string; brandId: string }>(items: T[]) => [
    ...new Map(
      (Array.isArray(items) ? items : [])
        .filter((item) => item?.id && item.brandId === brand.id)
        .map((item) => [item.id, item]),
    ).values(),
  ];
  const candidates = (Array.isArray(data.probes) ? data.probes : []).filter(
    (p) => p?.id && p.brandId === brand.id && typeof p.answerText === "string" &&
      typeof p.promptText === "string" && Date.parse(p.createdAt) <= now,
  );
  const probes = liveAnswers(candidates, brand.id);
  const prompts = scoped(data.prompts).filter((p) => typeof p.text === "string");
  const actions = scoped(data.actionItems).filter((a) => typeof a.promptText === "string");
  const articles = scoped(data.articles).filter((a) => typeof a.targetPrompt === "string");
  const gaps = diagnoseQuestions(brand, prompts, candidates).filter((d) => d.issues.length);
  const scheduled = gaps.filter((d) =>
    actions.some((a) => matchesQuestion(a, brand.id, d.prompt.id, d.prompt.text)),
  );
  const published = articles.filter(
    (a) => a.publishedUrl && a.linkRecordedAt && Date.parse(a.linkRecordedAt) <= now,
  );
  const reviewed = probes.filter((p) => p.humanReview);
  const agreed = reviewed.filter((p) => {
    const machine = effectiveProbe({ ...p, humanReview: undefined }, brand).recommendation === "明确推荐";
    return machine === (p.humanReview?.verdict === "correct_recommend");
  });
  return {
    ...retention([brand], probes, actions, articles, now),
    gaps: gaps.length,
    scheduled: scheduled.length,
    published: published.length,
    retested: published.filter((a) => hasComparableRetest(a, probes, now)).length,
    reviewed: reviewed.length,
    agreed: agreed.length,
  };
}

// Each row is the latest explicitly synced version for one (customer, brand).
// Aggregate one row at a time. Never return identifiers, excerpts, URLs or customer data.
export function portfolio(owner?: string, now = Date.now()) {
  const sql = db();
  const totals = {
    brands: 0,
    skipped: 0,
    eligible: 0,
    activated: 0,
    pending: 0,
    waiting: 0,
    gaps: 0,
    scheduled: 0,
    published: 0,
    retested: 0,
    reviewed: 0,
    agreed: 0,
  };
  const weeks = new Map<string, { eligible: number; completed: number }>();
  const source =
    owner === undefined
      ? sql.prepare("SELECT brand, data FROM brand_snapshots").iterate()
      : sql.prepare("SELECT brand, data FROM brand_snapshots WHERE owner=?").iterate(owner);
  for (const row of source) {
    try {
      const data = JSON.parse(String(row.data)) as Snapshot;
      if (data.brand?.id !== row.brand || typeof data.brand.name !== "string") {
        totals.skipped++;
        continue;
      }
      if (row.brand === DEMO_BRAND_ID || data.brand.excludeFromMetrics) continue;
      const item = metrics(data, now);
      totals.brands++;
      for (const key of [
        "eligible",
        "activated",
        "pending",
        "waiting",
        "gaps",
        "scheduled",
        "published",
        "retested",
        "reviewed",
        "agreed",
      ] as const)
        totals[key] += item[key];
      for (const [week, values] of item.weeks) {
        const count = weeks.get(week) ?? { eligible: 0, completed: 0 };
        count.eligible += values.eligible;
        count.completed += values.completed;
        weeks.set(week, count);
      }
    } catch {
      // One unreadable historical snapshot must not hide the other customers' aggregates.
      totals.skipped++;
    }
  }
  return { ...totals, weeks: [...weeks.entries()].sort(([a], [b]) => b.localeCompare(a)) };
}

export type Portfolio = ReturnType<typeof portfolio>;
