import { questionForm } from "./questionForm";
import type { ActionItem, BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "@/types/geo";
import type { ProbeRun } from "./probeRuns";
import { consumerEntry, consumerPlatforms, validObservationTime } from "./consumerEvidence";
import { consumerStability } from "./consumerStability";
import { effectiveProbe, rivalRecommendations } from "./analyzeAnswer";
import { classifyQuestion } from "./diagnostics";
import { enabledQuestions } from "./domesticCoverage";
import { distinctSamples, latestModelBatches, liveCandidates } from "./measurements";
import { questionStability } from "./questionStability";
import { answerSources, confirmedCitation, checkpoints } from "./verification";
import { safeLink } from "./sourceLinks";
import { csvCell } from "./exportText";

export type Surface = NonNullable<ProbeResult["observationChannel"]>;
export const surfaces = { official_web: "消费者官网", official_app: "官方应用", api: "模型 API" };
export const periods = [7, 30, 90, 0] as const;
export type Period = (typeof periods)[number];
export interface ImpactSource {
  brand: BrandProfile;
  prompts: MonitorPrompt[];
  probes: ProbeResult[];
  probeRuns: ProbeRun[];
  articles: GeoArticle[];
  actionItems: ActionItem[];
}
const riskLabels = ["人工标错", "推荐减少", "明确不推荐", "推荐有分歧"];
const alertLabels = [...riskLabels, "待补测", "本轮新获荐", "推荐增加"];
const statusOrder = [...alertLabels, "题型待核", "待判断", "未提及", "仅提及", "明确推荐", "需上文", "待采样"];
const day = 86400000;
export function impactSpan(now: number, days: Period) {
  const today = Math.floor((now + day / 3) / day) * day - day / 3;
  const from = days ? today - (days - 1) * day : 0;
  return { from, previous: from - days * day, to: now };
}
export function rate(n: number, total: number) {
  return total ? Math.round((1000 * n) / total) / 10 : null;
}
export function change(n: number, total: number, previous: number, previousTotal: number) {
  return total && previousTotal ? Math.round((n / total - previous / previousTotal) * 1000) / 10 : null;
}
export function points(delta: number | null) {
  if (delta === null) return "待配对";
  return delta === 0 ? "持平" : (delta > 0 ? "+" : "") + delta + " 个百分点";
}
const time = (p: ProbeResult) => Date.parse(p.createdAt);
const hit = (p: ProbeResult) => p.recommendation === "明确推荐";
const natural = (p: ProbeResult) => !p.brandedPrompt && !p.productPrompt;
const qualified = (p: ProbeResult) => !!p.recommendation && p.recommendation !== "待判断";
function entry(p: ProbeResult) {
  const platform = consumerEntry(p);
  if (platform) return consumerPlatforms.find((s) => s.id === platform)!.name;
  const connection = p.connectionId || p.engineId.split("/")[0];
  return (p.apiOrigin === "custom" ? "自定义 · " : "") + connection + " / " + p.model;
}

type Point = { at: number; count: number; total: number };
type Slice = { current: ProbeResult[]; before: ProbeResult[]; after: ProbeResult[]; reason: string; series: Point[] };
const empty = (current: ProbeResult[], reason: string): Slice => ({
  current,
  reason,
  before: [],
  after: [],
  series: [],
});
function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const bucket = groups.get(k);
    if (bucket) bucket.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

// Compare the latest two actual rounds for each question. A failed run breaks the series.
function apiSlices(source: ImpactSource, rows: ProbeResult[], from: number, now: number) {
  const { brand, probeRuns, articles } = source;
  const groups = questionStability(
    brand.id,
    rows,
    probeRuns
      .filter((p) => Date.parse(p.at) <= now)
      .map((p) => ({ ...p, prompts: p.prompts.map((q) => ({ ...q, text: q.text.trim() })) })),
    articles,
  );
  const slices = new Map<string, Slice>();
  const legacy = groupBy(
    rows.filter((p) => !p.roundId && time(p) >= from),
    (p) => p.promptText.trim(),
  );
  for (const [q, batch] of legacy)
    slices.set(q, empty(latestModelBatches(liveCandidates(batch, brand.id)), "历史回答缺轮次编号"));
  for (const g of groups) {
    if (g.last.at < from) continue;
    const q = g.question.trim();
    if (legacy.get(q)?.some((p) => time(p) >= g.last.at)) continue;
    if (g.rounds.at(-2)?.at === g.last.at) {
      slices.set(q, empty([], "同刻出现两轮，无法核实先后顺序"));
      continue;
    }
    const previous = g.chain.at(-2);
    const current = g.last.rows.filter((p) => time(p) >= from);
    const issue =
      g.last.reason ||
      (!previous
        ? "尚无连续两轮"
        : current.length !== g.last.rows.length
          ? "本轮跨出所选时段"
          : previous.rows.some((p) => time(p) >= Math.min(...current.map(time)))
            ? "前后轮次时间重叠"
            : g.rounds.some((b) => b.id !== previous.id && b.at === previous.at)
              ? "上轮先后未确认"
              : "");
    const slice = empty(current, issue);
    if (!issue && previous) {
      const sortKey = (p: ProbeResult) => JSON.stringify([p.connectionId, p.engineId, p.model, p.sampleIndex]);
      const ordered = (items: ProbeResult[]) => [...items].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
      slice.before = ordered(previous.rows);
      slice.after = ordered(current);
      slice.series = g.chain.slice(-12).map((b) => ({ at: b.at, count: b.recommends, total: b.rows.length }));
    }
    slices.set(q, slice);
  }
  return slices;
}

// Consumer sites have no run ID. Match complete conditions across adjacent periods only.
export function consumerSlices(brandId: string, rows: ProbeResult[], span: ReturnType<typeof impactSpan>) {
  const slices = new Map<string, Slice>();
  const index = new Map(rows.map((p) => [p.id, p]));
  for (const [q, items] of groupBy(
    rows.filter((p) => time(p) >= span.previous),
    (p) => p.promptText.trim(),
  )) {
    const current = items.filter((p) => time(p) >= span.from);
    const slice = empty(current, !span.from ? "请选择 7、30 或 90 天对照" : "同条件两期需各至少 3 份且数量相同");
    slices.set(q, slice);
    if (!span.from || !current.length) continue;
    const missing = new Set<string>();
    for (const group of consumerStability(brandId, items).groups) {
      const samples = group.ids.map((id) => index.get(id)!);
      const after = samples.filter((p) => time(p) >= span.from);
      if (!after.length) continue;
      if (group.missing.length) {
        group.missing.forEach((m) => missing.add(m));
        continue;
      }
      const before = samples.filter((p) => time(p) < span.from);
      if (before.length !== after.length || after.length < 3) continue;
      slice.before.push(...before);
      slice.after.push(...after);
    }
    if (slice.after.length) {
      slice.reason = "";
      slice.series = [slice.before, slice.after].map((list) => ({
        at: Math.max(...list.map(time)),
        count: list.filter(hit).length,
        total: list.length,
      }));
    } else if (missing.size) slice.reason = "待核实" + [...missing].join("、") + "，其余样本未配齐";
  }
  return slices;
}

export function impactData(source: ImpactSource, days: Period, now: number, requested?: Surface) {
  const { brand, prompts, probes } = source;
  const span = impactSpan(now, days);
  const bank = enabledQuestions(prompts.filter((p) => p.brandId === brand.id));
  const byText = new Map(bank.map((p) => [p.text.trim(), p]));
  const candidates = probes.filter(
    (p) =>
      p.brandId === brand.id &&
      p.providerMode === "live" &&
      byText.has(p.promptText?.trim()) &&
      validObservationTime(p.createdAt) &&
      time(p) <= now &&
      p.observationChannel,
  );
  const history = distinctSamples(liveCandidates(candidates, brand.id));
  const counts = (Object.keys(surfaces) as Surface[]).map((id) => ({
    id,
    n: history.filter((p) => p.observationChannel === id && time(p) >= span.from).length,
  }));
  const surface = requested ?? (counts.find((c) => c.n)?.id || "official_web");
  const selected = surface === "api" ? candidates : history;
  const rows = selected
    .filter((p) => p.observationChannel === surface)
    .map((p) => effectiveProbe({ ...p, promptText: p.promptText.trim() }, brand));
  const groups = surface === "api" ? apiSlices(source, rows, span.from, now) : consumerSlices(brand.id, rows, span);
  const articles = source.articles.filter((a) => a.brandId === brand.id);
  const cards = bank
    .map((prompt) => {
      const text = prompt.text.trim();
      const s = groups.get(text) ?? empty([], "本期尚未采样");
      const classification = classifyQuestion(brand, prompt);
      const kind = questionForm(text, prompt.questionKind).followUp
        ? "需上文"
        : classification.brandedPrompt
          ? "品牌点名"
          : classification.productPrompt
            ? "产品归属"
            : "自然发现";
      const stableKind = [...s.current, ...s.before].every(
        (p) =>
          questionForm(p.promptText, p.questionKind).followUp === (kind === "需上文") &&
          p.brandedPrompt === classification.brandedPrompt &&
          p.productPrompt === classification.productPrompt,
      );
      const result =
        kind === "需上文"
          ? empty(s.current, "追问缺少明确对象，保留原答，单独观察")
          : stableKind
            ? s
            : empty(s.current, "样本与题库题型不一致");
      const n = result.current.filter(hit).length;
      const errors = result.current.filter((p) => p.humanReview?.verdict === "incorrect_info").length;
      const delta = change(
        result.after.filter(hit).length,
        result.after.length,
        result.before.filter(hit).length,
        result.before.length,
      );
      const first = n > 0 && result.after.some(hit) && !result.before.some(hit);
      const negatives = result.current.filter((p) => p.recommendation === "明确不推荐");
      const status = errors
        ? "人工标错"
        : kind === "需上文"
          ? "需上文"
          : !result.current.length
            ? groups.has(text) && result.reason !== "本期尚未采样"
              ? "待补测"
              : "待采样"
            : !stableKind
              ? "题型待核"
              : delta !== null && delta < 0
                ? "推荐减少"
                : negatives.length
                  ? n
                    ? "推荐有分歧"
                    : "明确不推荐"
                  : first
                    ? "本轮新获荐"
                    : delta !== null && delta > 0
                      ? "推荐增加"
                      : n
                        ? "明确推荐"
                        : result.current.some((p) => !qualified(p))
                          ? "待判断"
                          : result.current.some((p) => p.mentioned)
                            ? "仅提及"
                            : "未提及";
      const priority = statusOrder.indexOf(status);
      const flagged = alertLabels.includes(status),
        risk = riskLabels.includes(status);
      return {
        ...result,
        prompt,
        text,
        kind,
        stableKind,
        status,
        priority,
        delta,
        n,
        errors,
        negatives,
        flagged,
        risk,
      };
    })
    .sort((a, b) => a.priority - b.priority || b.current.length - a.current.length);
  const base = cards.filter((c) => c.kind === "自然发现" && c.stableKind);
  const current = base.flatMap((c) => c.current).filter(natural);
  const before = base.flatMap((c) => c.before),
    after = base.flatMap((c) => c.after);
  const website = safeLink(brand.website)?.hostname.replace(/^www\./, "");
  const cited = (p: ProbeResult) =>
    !!website &&
    answerSources(p).providerLinks.some((link) => {
      const host = new URL(link).hostname;
      return host === website || host.endsWith("." + website);
    });
  function metric(
    label: string,
    predicate: (p: ProbeResult) => boolean,
    eligible: (p: ProbeResult) => boolean = () => true,
  ) {
    const measure = (list: ProbeResult[]) => {
      const pool = list.filter(eligible);
      const count = pool.filter(predicate).length;
      return { count, total: pool.length, percent: rate(count, pool.length) };
    };
    const a = measure(before),
      b = measure(after);
    return {
      label,
      ...measure(current),
      evidence: current.filter((p) => eligible(p) && predicate(p)),
      before: a,
      after: b,
      delta: change(b.count, b.total, a.count, a.total),
    };
  }
  const metrics = [
    metric("主动推荐率", hit, qualified),
    metric("自然提及率", (p) => p.mentioned),
    metric("明确推荐前三", (p) => hit(p) && p.rank != null && p.rank >= 1 && p.rank <= 3, qualified),
    metric(
      "官网被引用",
      cited,
      (p) => !!website && p.observationChannel === "api" && p.searchEvidence === "confirmed",
    ),
  ];
  const entries = [...new Set(current.map(entry))]
    .map((name) => ({
      ...metric(name, hit, (p) => entry(p) === name && qualified(p)),
      name,
      rows: current.filter((p) => entry(p) === name),
    }))
    .sort((a, b) => b.count - a.count);
  const reasons = new Map<ProbeResult, ReturnType<typeof rivalRecommendations>>();
  if (brand.competitors.length)
    for (const p of [...current, ...before]) {
      if (p.humanReview?.verdict !== "incorrect_info") reasons.set(p, rivalRecommendations(p, brand));
    }
  const rivals = [...new Set(brand.competitors)]
    .filter((name) => name && ![brand.name, ...brand.aliases].includes(name))
    .map((name) => {
      const recommended = (p: ProbeResult) => !!reasons.get(p)?.some((s) => s.name === name);
      const row = current.find((p) => qualified(p) && recommended(p));
      return {
        ...metric(name, recommended, qualified),
        row,
        reason: row && reasons.get(row)?.find((s) => s.name === name),
      };
    })
    .sort((a, b) => b.count - a.count);
  const timeline = [
    ...source.actionItems
      .filter((a) => a.brandId === brand.id)
      .map((a) => ({ date: a.createdAt, kind: "已排期", title: a.promptText, href: "/actions" })),
    ...articles.flatMap((a) => {
      const href = "/effect#article-" + encodeURIComponent(a.id);
      const events = [
        { date: a.createdAt, kind: "建稿", title: a.title, href: "/content?article=" + encodeURIComponent(a.id) },
      ];
      if (a.linkRecordedAt && a.publishedUrl)
        events.push({ date: a.linkRecordedAt, kind: "登记发布", title: a.title, href });
      if (a.verification?.evidence)
        events.push({
          date: a.verification.verifiedAt,
          kind: confirmedCitation(a) ? "同页引用" : "复测记录",
          title: a.title,
          href,
        });
      return events;
    }),
  ]
    .filter((e) => validObservationTime(e.date) && Date.parse(e.date) >= span.from && Date.parse(e.date) <= now)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const due = articles.filter((a) => a.publishedUrl && checkpoints(a, now).some((c) => c.due));
  const alerts = cards.filter((c) => c.flagged);
  return {
    brand: brand.name,
    surface,
    counts,
    days,
    span,
    cards,
    metrics,
    entries,
    rivals,
    current,
    before,
    after,
    alerts,
    timeline,
    due,
    reached: entries.filter((e) => e.count).length,
    sampled: cards.filter((c) => c.current.length).length,
    matched: base.filter((c) => c.after.length).length,
    errors: cards.reduce((n, c) => n + c.errors, 0),
    reviews: cards.flatMap((c) => c.current).filter((p) => p.humanReview).length,
    official: !!website,
  };
}
export type Impact = ReturnType<typeof impactData>;
export function correctionAdvice(kind: string) {
  if (kind === "产品归属")
    return "先核对产品归属。在产品页明确开发主体和品牌关系，补上可查的官方来源，再用原题复测。";
  if (kind === "需上文") return "先确认追问指的产品或服务，再逐句核对原答。把补充对象后的问法单独复测。";
  return "先核对标错的原答。补上可查的资料、适用条件和日期，修正后再用原题复测。";
}

export function impactCsv(data: Impact) {
  const rows = [
    [
      "入口",
      "原题",
      "题型",
      "状态",
      "本期明确推荐",
      "本期可判定",
      "上次配对推荐",
      "本次配对推荐",
      "每期配对样本",
      "变化（百分点）",
      "不可比原因",
    ],
    ...data.cards.map((c) => [
      surfaces[data.surface],
      c.text,
      c.kind,
      c.status,
      c.n,
      c.current.filter(qualified).length,
      c.before.length ? c.before.filter(hit).length : null,
      c.after.length ? c.after.filter(hit).length : null,
      c.after.length,
      c.delta,
      c.reason,
    ]),
  ];
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
