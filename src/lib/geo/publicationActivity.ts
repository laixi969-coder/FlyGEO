import type { GeoArticle } from "@/types/geo";
import { confirmedCitation, comparableVerification } from "./verification";
import { beijingDay } from "./clientReport";

// Count distinct articles independently for each event type. Never filter retests by draft month.
export function publicationActivity(articles: GeoArticle[], month?: string) {
  const inMonth = (date?: string) =>
    !!date && Number.isFinite(Date.parse(date)) && (!month || beijingDay(date).slice(0, 7) === month);
  let total = 0,
    published = 0,
    indexed = 0,
    retested = 0,
    comparable = 0;
  const items = articles.flatMap((a) => {
    const created = inMonth(a.createdAt);
    const link = month
      ? [a, ...(a.revisions ?? [])].find((r) => r.publishedUrl && inMonth(r.linkRecordedAt))
      : a.publishedUrl
        ? a
        : undefined;
    const runs = (
      month ? [a.verification, ...(a.verificationHistory ?? []).slice().reverse()] : [a.verification]
    ).filter((v) => v?.evidence?.targetUrl && inMonth(v.verifiedAt));
    const cited = runs.find((verification) =>
      confirmedCitation({ verification, publishedUrl: verification?.evidence?.targetUrl }),
    );
    if (!created && !link && !runs.length) return [];
    total += Number(created);
    published += Number(!!link);
    indexed += Number(!!cited);
    retested += Number(!!runs.length);
    comparable += Number(runs.some(comparableVerification));
    const events = [
      created && "建稿",
      link && "登记发布",
      runs.length > 0 && "复测",
      cited && "同页引用",
    ].filter(Boolean);
    const evidence = (cited ?? runs[0])?.evidence;
    // A historical event belongs to the title that was live then, even when a later draft is private.
    const version = evidence
      ? [a, ...(a.revisions ?? [])].find(
          (r) =>
            (evidence.revision === undefined || (r.revision ?? 1) === evidence.revision) &&
            r.publishedUrl === evidence.targetUrl &&
            (!evidence.recordedAt || r.linkRecordedAt === evidence.recordedAt),
        )
      : (link ?? (month ? a.revisions?.[0] : undefined) ?? a);
    return [
      {
        title: version?.title ?? "历史稿件（标题待核）",
        platform: a.platform,
        status: events.join("、"),
        publishedUrl: evidence?.targetUrl || link?.publishedUrl,
      },
    ];
  });
  return { total, published, retested, comparable, indexed, items };
}
