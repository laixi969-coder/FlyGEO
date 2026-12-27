import { DEFAULT_TEXT_ENGINES, type ProbeTarget } from "@/data/engines";
import { PUBLISH_PORTALS } from "@/data/mediaChannels";
import { isEngineLive } from "@/lib/llm/adapter";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { pageKey, RETEST_DAYS } from "@/lib/geo/verification";
import type {
  RetestData,
  RetestPlan,
  RetestRun,
  RetestSnapshot,
  RetestTarget,
  RetestResult,
} from "@/lib/geo/retests";
import { preflight } from "@/lib/geo/retests";
import type { StrategySignal } from "@/lib/geo/strategy";
import { atomic, BusinessError, db, digest } from "./database";
import { customerPlan, personalKeysOnly } from "./entitlements";

export const DAY = 86400000;
export const schedulerEnabled = () => process.env.FLYGEO_RETEST_ENABLED !== "0";
export function dailyLimit() {
  const n = Number(process.env.FLYGEO_RETEST_DAILY_SAMPLES ?? 100);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}
export const ownerKey = (customer?: string) => (customer ? "customer:" + customer : "workspace");
export function consumed(owner: string, now: number) {
  return Number(
    db()
      .prepare(
        `SELECT coalesce(sum(reserved),0) AS total FROM retest_runs r
    JOIN retest_plans p ON p.id=r.plan WHERE owner=? AND started>=? AND started<?`,
      )
      .get(owner, Math.floor(now / DAY) * DAY, (Math.floor(now / DAY) + 1) * DAY)!.total,
  );
}
function check(value: unknown, message = "复测配置无效"): asserts value {
  if (!value) throw new BusinessError(message);
}
function field(s: string, max = 180) {
  check(typeof s === "string" && s.trim() && s.length <= max);
  return s;
}
export function identifier(id: string) {
  check(/^[\w-]{1,180}$/.test(field(id)));
  return id;
}
function names(list: string[]) {
  check(Array.isArray(list) && list.length <= 150);
  return list.map((n) => field(n, 200));
}
export function resolveTargets(targets: RetestTarget[], owner: string): ProbeTarget[] {
  if (owner !== "workspace" && personalKeysOnly(owner.slice(9)))
    throw new BusinessError("托管复测需开通服务。可先用自己的模型手动复测。", 403);
  const limit = owner === "workspace" ? 8 : customerPlan(owner.slice(9)).engineLimit;
  check(
    Array.isArray(targets) && targets.length > 0 && targets.length <= Math.min(8, limit),
    "请检查套餐引擎数，服务器复测最多支持 8 个目标",
  );
  const seen = new Set<string>();
  return targets.map((t) => {
    check(!t.probeWebSearch, "自有密钥的原生联网探测仅支持页面复测。");
    const preset = DEFAULT_TEXT_ENGINES.find((e) => e.id === t.id);
    check(
      preset &&
        preset.id !== "ollama" &&
        preset.availableModels.includes(t.model) &&
        isEngineLive({ ...preset, model: t.model }),
      "请使用服务器已配置密钥的预设模型。浏览器密钥和自定义模型仅供页面内复测。",
    );
    check(
      ["web", "none"].includes(t.retrievalMode ?? "none") && (!t.probeId || t.probeId === t.id + "/" + t.model),
    );
    const key = JSON.stringify([t.id, t.model]);
    check(!seen.has(key), "请勿重复选择同一模型");
    seen.add(key);
    return {
      ...preset,
      model: t.model,
      retrievalMode: t.retrievalMode ?? preset.retrievalMode,
      probeId: t.probeId || undefined,
    };
  });
}

// Reconstruct every persisted field. No connection, credential, article body or historical answer text.
function snapshot(input: RetestSnapshot, owner: string, now: number): RetestSnapshot {
  const b = input.brand,
    a = input.article;
  check(a.providerMode === "live" && b.id !== DEMO_BRAND_ID && b.id === a.brandId, "仅支持真实品牌的在线稿件");
  check(["domestic", "global"].includes(b.market) && PUBLISH_PORTALS.some((p) => p.platform === a.platform));
  const url = field(a.publishedUrl!, 4096);
  check(pageKey(url), "请先登记有效的发布链接");
  const at = Date.parse(field(a.linkRecordedAt!, 40));
  check(at > 0 && at <= now + 60000, "链接登记时间无效");
  check([1, 3, 5].includes(input.samples));
  const targets = resolveTargets(input.targets, owner).map(({ id, model, retrievalMode, probeId }) => ({
    id,
    model,
    retrievalMode,
    probeId,
  }));
  check(Array.isArray(input.days));
  const days = RETEST_DAYS.filter(
    (d, i) => input.days.includes(d) && now < at + (RETEST_DAYS[i + 1] ?? Infinity) * DAY,
  );
  check(days.length, "没有可执行的节点");
  check(input.tier === undefined || ["头部", "中部", "长尾", "品牌词"].includes(input.tier));
  check(input.questionKind === undefined || ["brand", "product", "natural","follow_up"].includes(input.questionKind));
  check(a.revision === undefined || (Number.isSafeInteger(a.revision) && a.revision > 0));
  check(a.baselineRoundId === undefined || typeof a.baselineRoundId === "string" && a.baselineRoundId.length <= 180);
  check(Array.isArray(input.baseline) && input.baseline.length <= 2000);
  const baseline = input.baseline.map((p) => {
    check(
      Date.parse(field(p.createdAt, 40)) < at &&
        typeof p.mentioned === "boolean" &&
        (p.rank === null || (Number.isInteger(p.rank) && p.rank > 0 && p.rank <= 20)),
    );
    check(p.recommendation === undefined || ["明确推荐","明确不推荐","信息有误","提及","未提及","待判断"].includes(p.recommendation));
    check(!p.retrievalMode || ["web", "none"].includes(p.retrievalMode));
    check(!p.searchEvidence || ["confirmed", "not_observed", "unverified"].includes(p.searchEvidence));
    return {
      engineId: field(p.engineId, 300),
      model: field(p.model, 300),
      createdAt: p.createdAt,
      roundId: field(p.roundId!),
      promptProtocol: p.promptProtocol ? field(p.promptProtocol) : undefined,
      plannedPerPrompt: Number.isSafeInteger(p.plannedPerPrompt) ? p.plannedPerPrompt : undefined,
      retrievalMode: p.retrievalMode || undefined,
      searchEvidence: p.searchEvidence || undefined,
      sampleIndex: Number.isSafeInteger(p.sampleIndex) ? p.sampleIndex : undefined,
      mentioned: p.mentioned,
      recommendation: p.recommendation,
      rank: p.rank,
    };
  });
  return {
    brand: {
      id: identifier(b.id),
      name: field(b.name, 300),
      market: b.market,
      region: b.region === undefined ? undefined : field(b.region, 2000),
      aliases: names(b.aliases),
      competitors: names(b.competitors),
    },
    article: {
      id: identifier(a.id),
      baselineRoundId: a.baselineRoundId,
      revision: a.revision ?? 1,
      brandId: b.id,
      targetPrompt: field(a.targetPrompt, 8000),
      title: field(a.title, 1000),
      platform: a.platform,
      publishedUrl: url,
      linkRecordedAt: a.linkRecordedAt,
      providerMode: "live",
    },
    samples: input.samples,
    days,
    targets,
    tier: input.tier || undefined,
    questionKind: input.questionKind,
    allowObservation: input.allowObservation === true,
    baseline,
  };
}

export function createPlan(owner: string, input: RetestSnapshot, now = Date.now()) {
  return atomic(() => {
    check(schedulerEnabled(), "服务器调度已停用");
    const spec = snapshot(input, owner, now);
    const { brand, article, days } = spec;
    const start = Date.parse(article.linkRecordedAt!);
    const key = digest(JSON.stringify([owner, brand.id, article.id, start]));
    const sql = db();
    const existing = sql.prepare("SELECT snapshot FROM retest_plans WHERE id=?").get(key);
    if (existing) {
      if (existing.snapshot === JSON.stringify(spec)) return key;
      throw new BusinessError("该版本已有计划，请刷新后核对。", 409);
    }
    check(spec.baseline.every(p => article.baselineRoundId === undefined || p.roundId === article.baselineRoundId),
      "基线批次与登记记录不一致");
    const issue = preflight(brand, article.targetPrompt, spec.baseline, spec.targets, spec.samples);
    check(!issue || spec.allowObservation, issue + "。若只观察本轮，请先明确确认");
    const other = sql
      .prepare(
        "SELECT 1 FROM retest_plans WHERE owner=? AND brand=? AND article=? AND state IN ('active','paused')",
      )
      .get(owner, brand.id, article.id);
    if (other) throw new BusinessError("此稿件已有计划，请先停止旧计划。", 409);
    check(
      Number(
        sql
          .prepare("SELECT count(*) AS n FROM retest_plans WHERE owner=? AND state IN ('active','paused')")
          .get(owner)!.n,
      ) < 100,
      "同时最多保留 100 项未完成计划",
    );
    check(spec.targets.length * spec.samples <= dailyLimit(), "单次样本数超过服务端日上限");
    sql
      .prepare(
        "INSERT INTO retest_plans(id,owner,brand,article,state,snapshot,created) VALUES(?,?,?,?,'active',?,?)",
      )
      .run(key, owner, brand.id, article.id, JSON.stringify(spec), now);
    for (const day of days) {
      const end = RETEST_DAYS[RETEST_DAYS.indexOf(day) + 1];
      sql
        .prepare("INSERT INTO retest_runs(plan,day,due,deadline,state) VALUES(?,?,?,?,'pending')")
        .run(key, day, start + DAY * day, end ? start + DAY * end : null);
    }
    return key;
  });
}

export function controlPlan(owner: string, id: string, action: string) {
  return atomic(() => {
    const p = db().prepare("SELECT state,snapshot FROM retest_plans WHERE id=? AND owner=?").get(field(id), owner);
    if (!p) throw new BusinessError("找不到该计划", 404);
    const next =
      action === "pause" ? "paused" : action === "resume" ? "active" : action === "cancel" ? "cancelled" : null;
    check(next && ["active", "paused"].includes(String(p.state)), "该计划已结束或操作无效");
    if (next === "active") resolveTargets(JSON.parse(String(p.snapshot)).targets, owner);
    db().prepare("UPDATE retest_plans SET state=?,message='' WHERE id=?").run(next, id);
    if (next === "cancelled")
      db().prepare("UPDATE retest_runs SET state='cancelled' WHERE plan=? AND state='pending'").run(id);
  });
}

export function setLearning(owner: string, brand: string, action: string, now = Date.now()) {
  check(["enable", "disable", "reset"].includes(action));
  db()
    .prepare(
      `INSERT INTO strategy_settings(owner,brand,enabled,since) VALUES(?,?,?,?)
    ON CONFLICT(owner,brand) DO UPDATE SET enabled=CASE WHEN ?='reset' THEN enabled ELSE excluded.enabled END,
    since=CASE WHEN ?='reset' THEN excluded.since ELSE since END`,
    )
    .run(owner, identifier(brand), Number(action !== "disable"), action === "reset" ? now : 0, action, action);
}

export function listRetests(owner: string, brand: string, now = Date.now()): RetestData {
  const sql = db();
  const setting = sql
    .prepare("SELECT enabled,since FROM strategy_settings WHERE owner=? AND brand=?")
    .get(owner, identifier(brand));
  const policy = { enabled: setting?.enabled !== 0, since: Number(setting?.since ?? 0) };
  const signals: StrategySignal[] = [];
  const plans = sql
    .prepare(
      `SELECT * FROM retest_plans WHERE owner=? AND (brand=? OR state IN ('active','paused')) ORDER BY created DESC`,
    )
    .all(owner, brand)
    .map((p) => {
      const spec: RetestSnapshot = JSON.parse(String(p.snapshot));
      const runs = sql
        .prepare(
          "SELECT day,due,state,message,reserved,finished,round_id AS roundId,signal FROM retest_runs WHERE plan=? ORDER BY day",
        )
        .all(p.id)
        .map((row) => {
          const { signal, ...info } = row;
          if (policy.enabled && p.brand === brand && signal) {
            const sample: StrategySignal = JSON.parse(String(signal));
            if (sample.version === 2 && sample.at > policy.since) signals.push(sample);
          }
          return info as RetestRun;
        });
      return {
        id: p.id,
        brand: p.brand,
        article: p.article,
        name: spec.brand.name,
        state: p.state,
        message: p.message,
        targets: spec.targets,
        samples: spec.samples,
        title: spec.article.title,
        url: spec.article.publishedUrl,
        recordedAt: spec.article.linkRecordedAt,
        runs,
      } as RetestPlan;
    });
  return {
    plans,
    signals,
    policy,
    enabled: schedulerEnabled(),
    dailyLimit: dailyLimit(),
    consumed: consumed(owner, now),
  };
}
export function readResult(owner: string, id: string, day: number): RetestResult {
  const row = db()
    .prepare(
      "SELECT result FROM retest_runs r JOIN retest_plans p ON p.id=r.plan WHERE owner=? AND plan=? AND day=?",
    )
    .get(owner, field(id), day);
  if (!row?.result) throw new BusinessError("没有可读取的复测结果", 404);
  return JSON.parse(String(row.result));
}
