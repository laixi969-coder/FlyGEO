import { factTopics } from "@/types/geo";
import { agentKnowledge, currentFacts } from "./editorialFacts";
import type { BrandProfile, ConsumerPlatformId, GeoArticle, MediaOrder, MonitorPrompt, ProbeResult } from "@/types/geo";
import { answerRisk, analyzeProbeAnswer, effectiveProbe, toolEvidence } from "./analyzeAnswer";
import { beijingDay } from "./clientReport";
import { consumerEntry, consumerPlatforms } from "./consumerEvidence";
import { enabledQuestions } from "./domesticCoverage";
import { answerBody, buildEntityMatcher, classifyQuestion } from "./diagnostics";
import { liveAnswers } from "./measurements";
import { promptTerms, questionOrigin, sceneWords } from "./keywordDirectory";
import { questionForm } from "./questionForm";
import { answerLinks, pageKey } from "./verification";
import { questionIssue, protectedNames, validStation } from "./samplingPlan";
import { safeLink } from "./sourceLinks";
import { guestReasons, type GuestStatus } from "./guestMonitor";
import { consumerSlices, type Surface } from "./impact";

export type ReviewScope = {
  month: string;
  quarter: boolean;
  surface: Surface;
  platforms: ConsumerPlatformId[];
  now: number;
};
export type ReviewInput = {
  brand: BrandProfile;
  prompts: MonitorPrompt[];
  probes: ProbeResult[];
  articles: GeoArticle[];
  mediaOrders?: MediaOrder[];
  company?: string;
  plan?: GuestStatus["plan"];
};

export function calendar({ month, quarter, now }: Pick<ReviewScope, "month" | "quarter" | "now">) {
  const today = beijingDay(now);
  if (!/^20\d\d-(?:0[1-9]|1[0-2])$/.test(month) || month > today.slice(0, 7)) throw Error("请选择有效报告月份。");
  const size = quarter ? 3 : 1;
  const startMonth = Math.floor((Number(month.slice(5)) - 1) / size) * size;
  const year = Number(month.slice(0, 4));
  const start = Date.UTC(year, startMonth, 1),
    end = Date.UTC(year, startMonth + size, 1);
  const days: string[] = [];
  for (let at = start; at < end && beijingDay(at) <= today; at += 86400000) days.push(beijingDay(at));
  const previous = beijingDay(Date.UTC(year, startMonth - size, 1));
  const previousEnd = beijingDay(
    (today >= beijingDay(end)
      ? start
      : Math.min(start, Date.UTC(year, startMonth - size, 1) + days.length * 86400000)) - 86400000,
  );
  return {
    previous,
    previousEnd,
    label: quarter ? year + " 年第 " + (startMonth / 3 + 1) + " 季度" : month,
    days,
    from: days[0],
    to: days[days.length - 1],
    open: today < beijingDay(end),
  };
}

const normalize = (s: string) => s.trim().normalize("NFKC").toLowerCase();
function distinctNames(names: string[], exclude: string[] = []) {
  const seen = new Set(exclude.map(normalize));
  return names
    .map((n) => n.trim())
    .filter((name) => {
      const key = normalize(name);
      if (key.length < 2 || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function dailyBank({ brand, prompts, company }: Pick<ReviewInput, "brand" | "prompts" | "company">) {
  const names = protectedNames(brand, company);
  const rival = buildEntityMatcher(brand.competitors);
  return enabledQuestions(prompts.filter((q) => q.brandId === brand.id)).map((q) => {
    const terms = promptTerms(q, brand.categories);
    const { text } = terms;
    const shape = questionForm(text, q.questionKind);
    const kind = classifyQuestion(brand, q);
    const excluded = shape.followUp
      ? "需上文"
      : kind.brandedPrompt
        ? "点名品牌"
        : kind.productPrompt
          ? "产品归属"
          : rival?.test(text.normalize("NFKC"))
            ? "点名竞品"
            : "";
    const scenes = sceneWords(terms);
    const origin = questionOrigin({
      ...q,
      originalCount: q.originalSources?.length,
      seedCount: q.expansionSources?.length,
    });
    return {
      text,
      core: terms.core,
      longTail: terms.longTail,
      origin,
      scenes,
      tags: shape.tags,
      tier: q.tier,
      intent: q.intent,
      scene: q.intent === "场景痛点" || !!q.sceneKeywords?.trim(),
      excluded,
      issue: excluded || questionIssue(text, names),
    };
  });
}

const hostOf = (raw: string) => safeLink(raw)?.hostname.replace(/^www\./, "") ?? "";
const listed = (p: { listPosition?: number | null; mentioned: boolean }) =>
  p.mentioned ? (p.listPosition ?? null) : null;

export function enterpriseReview(input: ReviewInput, scope: ReviewScope) {
  const { brand, probes, articles } = input;
  const span = calendar(scope);
  const bank = dailyBank(input);
  const questionMap = new Map(bank.map((q) => [q.text, q]));
  const platforms = consumerPlatforms.filter((p) => scope.platforms.includes(p.id));
  const included = new Set(platforms.map((p) => p.id));
  const api = scope.surface === "api";
  const own = [brand.name, ...brand.aliases];
  const rivals = distinctNames(brand.competitors, own);
  const products = distinctNames((brand.archive?.products ?? []).map((p) => p.name)).map((name) => ({
    name,
    match: buildEntityMatcher([name])!,
  }));
  const host = hostOf(brand.website);
  const publications = new Map<
    string,
    {
      title: string;
      domain: string;
      time: number;
      confirmed: number;
      leads: number;
      first: number;
      entries: Set<string>;
    }
  >();
  const receipts = (input.mediaOrders ?? []).flatMap(order =>
    order.brandId === brand.id && (order.status === "published" || order.status === "cited") && order.providerReceipt
      ? order.providerReceipt.links.map(publishedUrl => ({
          brandId: order.brandId, title: order.articleTitle, providerMode: "live",
          publishedUrl, linkRecordedAt: order.providerReceipt!.recordedAt,
        }))
      : []);
  for (const a of [...articles, ...receipts]) {
    const key = a.brandId === brand.id && a.providerMode === "live" && a.publishedUrl && pageKey(a.publishedUrl);
    const time = Date.parse(a.linkRecordedAt || "");
    if (
      key &&
      time <= scope.now &&
      beijingDay(time) <= span.to &&
      time < (publications.get(key)?.time ?? Infinity)
    ) {
      publications.set(key, {
        title: a.title || "未命名稿件",
        domain: hostOf(key),
        time,
        confirmed: 0,
        leads: 0,
        first: Infinity,
        entries: new Set(),
      });
    }
  }
  const domains = new Map<
    string,
    { host: string; official: boolean; confirmed: number; links: number; matched: number }
  >();
  const comparable: ProbeResult[] = [];
  const rows = liveAnswers(probes, brand.id)
    .flatMap((probe) => {
      const day = beijingDay(probe.createdAt);
      const platform = consumerEntry(probe);
      if (
        probe.observationChannel !== scope.surface ||
        Date.parse(probe.createdAt) > scope.now ||
        day < (api ? span.from : span.previous) ||
        day > span.to ||
        (!api && (!platform || !included.has(platform)))
      )
        return [];
      const text = probe.promptText.trim(),
        q = questionMap.get(text);
      const p = effectiveProbe(probe, brand);
      const ctx = p.observationContext;
      const site =
        !api && ctx && validStation(ctx.station, ctx.region)
          ? { station: ctx.station, city: ctx.region }
          : undefined;
      const location = site ? site.city + " · " + site.station : "";
      const entry = api
        ? (p.apiOrigin === "custom" ? "自定义 · " : "") + (p.connectionId || p.engineId) + " / " + p.model
        : platforms.find((v) => v.id === platform)!.name;
      const issue = !q
        ? "非当前启用题"
        : q.excluded ||
          (p.brandedPrompt || p.productPrompt || questionForm(text, p.questionKind).followUp ? "题型待核" : "");
      if (!api && !issue && (day >= span.from || day <= span.previousEnd)) comparable.push(p);
      if (day < span.from) return [];
      const scene = !!q?.scene && !issue;
      const risk = answerRisk(p);
      const confirmed: string[] = [],
        leads: string[] = [];
      const links = answerLinks(p);
      for (const [key, link] of links) {
        const domain = hostOf(key);
        if (!domain) continue;
        const official = !!host && (domain === host || domain.endsWith("." + host));
        const stats = domains.get(domain) ?? { host: domain, official, confirmed: 0, links: 0, matched: 0 };
        const publication = publications.get(key);
        const at = Date.parse(p.createdAt);
        const cited = api && p.searchEvidence === "confirmed" && link.provider;
        if (publication && publication.time <= at) {
          publication.entries.add(entry);
          if (cited) {
            stats.matched++;
            publication.confirmed++;
            publication.first = Math.min(publication.first, at);
          } else publication.leads++;
        }
        if (cited) {
          stats.confirmed++;
          confirmed.push(domain);
        } else {
          stats.links++;
          leads.push(domain);
        }
        domains.set(domain, stats);
      }
      const body = answerBody(p.answerText);
      const exposure = products.filter((item) => item.match.test(body)).map((item) => item.name);
      const reasons =
        !issue && p.recommendation !== "信息有误" && p.competitorsMentioned.length
          ? toolEvidence(p.answerText, brand, false)
          : [];
      const peers = issue
        ? []
        : rivals.map((name) => {
            if (!p.competitorsMentioned.includes(name))
              return { name, mentioned: false, position: null, first: false, reason: undefined };
            const result = analyzeProbeAnswer(p.answerText, {
              name,
              competitors: [...own, ...rivals.filter((n) => n !== name)],
            });
            const evidence = reasons.find((r) => r.name === name);
            const reason = evidence?.reason
              ? entry + " · " + evidence.attitude + " · " + evidence.reason
              : undefined;
            return {
              name,
              mentioned: result.mentioned,
              position: listed(result),
              first: result.rank === 1,
              reason,
              feature: evidence?.feature,
            };
          });
      return [
        {
          id: p.id,
          day,
          at: p.createdAt,
          text,
          entry,
          platform,
          location,
          site,
          guest: !api && ctx?.session === "guest",
          issue,
          scene,
          risk,
          exposure,
          mentioned: p.mentioned,
          position: listed(p),
          first: p.rank === 1 && p.recommendation === "明确推荐",
          verdict: p.recommendation,
          sentiment: p.sentiment,
          peers,
          confirmed,
          leads,
        },
      ];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  // Share the exact conditioning and minimum sample rules of the per-question impact view.
  const start = (day: string) => Date.parse(day + "T00:00:00+08:00");
  const matched = consumerSlices(brand.id, comparable, {
    previous: start(span.previous),
    from: start(span.from),
    to: scope.now,
  });
  const changes = [...matched.entries()]
    .filter(([, pair]) => pair.after.length)
    .map(([text, pair]) => {
      const summary = (list: ProbeResult[]) => ({
        mentions: list.filter((p) => p.mentioned).length,
        recommended: list.filter((p) => p.recommendation === "明确推荐").length,
        first: questionMap.get(text)?.scene
          ? list.filter((p) => p.rank === 1 && p.recommendation === "明确推荐").length
          : null,
      });
      return { text, count: pair.after.length, before: summary(pair.before), after: summary(pair.after) };
    });
  const pairedIds = new Set([...matched.values()].flatMap((pair) => pair.after.map((p) => p.id)));
  const natural = rows.filter((r) => !r.issue);
  const pages = [...publications.values()].map((page) => ({
    title: page.title,
    domain: page.domain,
    recorded: beijingDay(page.time),
    confirmed: page.confirmed,
    leads: page.leads,
    first: Number.isFinite(page.first) ? beijingDay(page.first) : "",
    entries: [...page.entries],
  }));

  const risks = rows.filter((r) => r.risk);
  const sources = [...domains.values()].sort((a, b) => b.confirmed - a.confirmed || b.links - a.links);
  const counts = (group: typeof rows) => {
    const discovery = group.filter((r) => !r.issue);
    return {
      total: group.length,
      natural: discovery.length,
      scene: discovery.filter((r) => r.scene).length,
      first: discovery.filter((r) => r.scene && r.first).length,
      mentions: discovery.filter((r) => r.mentioned).length,
      recommended: discovery.filter((r) => r.verdict === "明确推荐").length,
      risks: group.filter((r) => r.risk).length,
    };
  };
  const groupBy = (key: (row: (typeof rows)[number]) => string) => {
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = key(r);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    return groups;
  };
  const byText = groupBy((r) => r.text),
    byDay = groupBy((r) => r.day),
    byEntry = groupBy((r) => r.entry);
  const entries = (api ? [...byEntry.keys()] : platforms.map((p) => p.name)).map((name) => {
    const group = byEntry.get(name) ?? [];
    const structure = group.filter((r) => !r.issue && r.position);
    return {
      name,
      ...counts(group),
      days: new Set(group.map((r) => r.day)).size,
      paired: group.filter((r) => pairedIds.has(r.id)).length,
      numbered: structure.length,
      confirmed: group.reduce((n, r) => n + r.confirmed.length, 0),
      leads: group.reduce((n, r) => n + r.leads.length, 0),
      questions: new Set(group.filter((r) => questionMap.has(r.text)).map((r) => r.text)).size,
    };
  });
  const grid = bank.map((q) => {
    const group = byText.get(q.text) ?? [];
    const stats = counts(group);
    const rival = group.flatMap((r) => r.peers.filter((peer) => peer.first))[0];
    const features = [...new Set(group.flatMap((r) => r.peers.flatMap((p) => (p.feature ? [p.feature] : []))))];
    const suggestion = stats.risks
      ? "先复核风险原文"
      : q.excluded
        ? "单独观察"
        : stats.total && !stats.natural
          ? "复核题型"
          : !stats.natural
            ? "补采原题"
            : stats.first
              ? "保留条件复测"
              : rival
                ? "核对" + rival.name + "的首位依据"
                : !stats.mentions
                  ? features.length
                    ? "说明本品能否完成" + features.join("、") + "，附操作条件与出处"
                    : "补场景事实和可查来源"
                  : !stats.recommended
                    ? "补适用边界与选择依据"
                    : "核对推荐顺序";
    const pair = matched.get(q.text);
    const basis =
      api || !stats.natural
        ? ""
        : pair?.after.length
          ? "同条件 " + pair.after.length + " / " + stats.natural + " 份"
          : pair?.reason || "缺少可比样本";
    return { ...q, ...stats, isScene: q.scene, suggestion, basis, features };
  });
  const competition = [brand.name, ...rivals].map((name, i) => {
    const results = natural.map((r) => (i ? r.peers[i - 1] : r));
    const positions = results.flatMap((r) => (r.position === null ? [] : [r.position]));
    return {
      name,
      mentions: results.filter((r) => r.mentioned).length,
      listed: positions.length,
      average: positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : null,
      first: results.filter((r, j) => r.first && natural[j].scene).length,
      reason: i ? natural.map((r) => r.peers[i - 1].reason).find(Boolean) : undefined,
    };
  });
  const coverage = (group: typeof rows) =>
    new Set(group.filter((r) => questionMap.has(r.text)).map((r) => JSON.stringify([r.day, r.platform, r.text])))
      .size;
  const target = api ? 0 : platforms.length * bank.length;
  const days = span.days.map((day) => {
    const group = byDay.get(day) ?? [];
    return { day, ...counts(group), covered: api ? 0 : coverage(group) };
  });
  const sites = [...groupBy((r) => r.location)]
    .filter(([key]) => !!key)
    .map(([name, group]) => ({
      name,
      ...counts(group),
      covered: coverage(group.filter((r) => r.guest)),
      city: group[0].site!.city,
      station: group[0].site!.station,
    }));
  const missing = api
    ? []
    : bank.flatMap((q) => {
        const group = byText.get(q.text) ?? [];
        return platforms.flatMap((platform) => {
          const present = new Set(group.filter((r) => r.platform === platform.id).map((r) => r.day));
          const dates = span.days.filter((day) => !present.has(day));
          return dates.length ? [{ question: q.text, platform: platform.name, days: dates, issue: q.issue }] : [];
        });
      });
  // Show a frozen plan only when the selected platform scope matches it exactly.
  const plan = input.plan;
  const scheduled =
    scope.surface === "official_web" &&
    plan &&
    plan.daily.platforms.length === included.size &&
    plan.daily.platforms.every((id) => included.has(id))
      ? plan.history.filter((d) => d.day >= span.from && d.day <= span.to)
      : [];
  const facts = currentFacts(brand.archive?.editorial);
  const today = beijingDay(scope.now);
  const interruptions =
    scheduled.at(-1)?.day === today && plan
      ? plan.rows
          .filter((r) => r.pending && r.error)
          .map((r) => ({
            platform: platforms.find((p) => p.id === r.platform)!.name,
            station: r.station === "local" ? "本机" : r.station,
            remaining: r.pending,
            reason: guestReasons[r.error!],
          }))
      : [];
  const topics = factTopics.map((topic) => {
    const f = facts.find((r) => r.topic === topic);
    return {
      topic,
      date: f ? beijingDay(f.reviewedAt) : "",
      status: !f
        ? "待补"
        : !f.approved
          ? "未授权"
          : beijingDay(f.reviewedAt).slice(0, 7) === today.slice(0, 7)
            ? "本月可用"
            : "待复核",
    };
  });
  return {
    brand: brand.name,
    span,
    today,
    topics,
    changes,
    pages,
    knowledge: agentKnowledge(brand.archive?.editorial, today),
    paired: pairedIds.size,
    scheduled,
    interruptions,
    missing,
    surface: scope.surface,
    host,
    bank: grid,
    rows,
    risks,
    competition,
    entries,
    sources,
    sites,
    days,
    target,
    covered: api ? 0 : coverage(rows),
    totals: counts(rows),
    guest: rows.filter((r) => r.guest).length,
    official: host ? sources.filter((d) => d.official).reduce((sum, d) => sum + d.confirmed, 0) : null,
    confirmed: sources.reduce((sum, d) => sum + d.confirmed, 0),
    leads: sources.reduce((sum, d) => sum + d.links, 0),
    exposures: products.map(({ name }) => ({ name, count: rows.filter((r) => r.exposure.includes(name)).length })),
    mood: ["positive", "neutral", "negative"].map(
      (key) => natural.filter((r) => r.mentioned && r.sentiment === key).length,
    ),
  };
}
export type EnterpriseReview = ReturnType<typeof enterpriseReview>;
