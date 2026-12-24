import { atomic, db } from "@/lib/business/database";
import { customerMode } from "@/lib/business/access";
import { consumed, dailyLimit, resolveTargets, schedulerEnabled } from "@/lib/business/retests";
import { verifyArticle, type BaselineSample } from "@/lib/geo/verification";
import { signalFrom } from "@/lib/geo/strategy";
import type { RetestSnapshot, RetestResult } from "@/lib/geo/retests";
import type { ProbeResult } from "@/types/geo";
import { beginCredits, workspaceUsageOwner, withUsageReceipt } from "./usageReceipt";
import { handleProbe } from "./probe";
import { logEvent } from "./logger";
import { pruneExpiredReports } from "@/lib/business/reportRetention";

// A reservation is durable before dispatch. An interrupted upstream request may
// already have cost money. Never retry this slot automatically.
const STALE = 12 * 60_000;
function closeFinished() {
  db()
    .prepare(
      `UPDATE retest_plans SET state='finished',message='' WHERE state IN ('active','paused')
    AND (owner='workspace')=?
    AND NOT EXISTS(SELECT 1 FROM retest_runs WHERE plan=retest_plans.id AND state IN ('pending','running'))`,
    )
    .run(Number(!customerMode()));
}
function claim(now: number) {
  return atomic(() => {
    const sql = db();
    const workspace = Number(!customerMode());
    sql
      .prepare(
        "UPDATE retest_runs SET state='unknown',message='执行中断，费用待核，不自动重试',finished=? WHERE state='running' AND started<=? AND plan IN (SELECT id FROM retest_plans WHERE (owner='workspace')=?)",
      )
      .run(now, now - STALE, workspace);
    sql
      .prepare(
        "UPDATE retest_runs SET state='missed',message='已过复测窗口',finished=? WHERE state='pending' AND deadline<=? AND plan IN (SELECT id FROM retest_plans WHERE (owner='workspace')=?)",
      )
      .run(now, now, workspace);
    closeFinished();
    const candidates = sql
      .prepare(
        `SELECT p.id,p.owner,r.day FROM retest_runs r JOIN retest_plans p ON p.id=r.plan
      WHERE p.state='active' AND r.state='pending' AND r.due<=? AND (p.owner='workspace')=?
      AND NOT EXISTS(SELECT 1 FROM retest_runs busy WHERE busy.plan=p.id AND busy.state='running')
      ORDER BY r.due,p.created`,
      )
      .all(now, workspace);
    const exhausted = new Map<string, number>();
    for (const row of candidates) {
      const id = String(row.id),
        owner = String(row.owner),
        day = Number(row.day);
      const spec: RetestSnapshot = JSON.parse(
        String(sql.prepare("SELECT snapshot FROM retest_plans WHERE id=?").get(id)!.snapshot),
      );
      let engines;
      try {
        engines = resolveTargets(spec.targets, owner);
      } catch {
        sql
          .prepare(
            "UPDATE retest_plans SET state='paused', message='账户、套餐或服务器模型不可用，请检查后恢复' WHERE id=?",
          )
          .run(id);
        continue;
      }
      const count = engines.length * spec.samples;
      const remaining = exhausted.get(owner) ?? dailyLimit() - consumed(owner, now);
      if (count > remaining) {
        exhausted.set(owner, remaining);
        sql.prepare("UPDATE retest_plans SET message='日样本额度不足，等待下一个 UTC 日' WHERE id=?").run(id);
        continue;
      }
      const updated = sql
        .prepare(
          "UPDATE retest_runs SET state='running',started=?,reserved=? WHERE plan=? AND day=? AND state='pending'",
        )
        .run(now, count, id, day);
      if (updated.changes) {
        sql.prepare("UPDATE retest_plans SET message='' WHERE id=?").run(id);
        return { id, owner, day, spec, engines, count };
      }
    }
  });
}

export async function runNext(now = Date.now()) {
  if (!schedulerEnabled()) return false;
  const job = claim(now);
  if (!job) return false;
  const { id, day, owner, engines, spec, count } = job;
  const { brand, article } = spec;
  let result: RetestResult | undefined;
  let state = "failed",
    message = "未取得实测回答，请检查模型配置或手动复测";
  try {
    const req = new Request("http://localhost/api/geo/probe", {
      method: "POST",
      headers: { "x-flygeo-operation": `retest:${id}:${day}` },
      signal: AbortSignal.timeout(10 * 60_000),
      body: JSON.stringify({
        brand,
        mode: "live",
        engines,
        samplesPerPrompt: spec.samples,
        prompts: [{ id: "verify-" + article.id, brandId: brand.id, text: article.targetPrompt, tier: spec.tier, questionKind: spec.questionKind }],
      }),
    });
    const response = await withUsageReceipt(
      req,
      request => {
        if (owner !== "workspace") beginCredits(owner.slice(9), "auto-retest", count, 0);
        return handleProbe(request);
      },
      owner === "workspace" ? workspaceUsageOwner(brand.id) : owner.slice(9),
    );
    const body = await response.json();
    const results: ProbeResult[] = body.results ?? [];
    if (response.ok && results.length) {
      // The browser sends only comparison metadata for the pre-registration batch.
      const before: BaselineSample[] = spec.baseline.map((p) => ({
        ...p,
        brandId: brand.id,
        promptText: article.targetPrompt,
        observationChannel: "api",
        providerMode: "live",
        metadataOnly: true,
      }));
      const verification = verifyArticle(article, before, results, count - results.length);
      result = {
        plan: id,
        day,
        article: article.id,
        brand: brand.id,
        recordedAt: article.linkRecordedAt!,
        verification,
        results,
      };
      state = results.length === count ? "success" : "partial";
      message = results.length + "/" + count + " 条回答";
    }
  } catch (err) {
    logEvent("error", "retest.execution_failed", { plan: id, day, owner, error: err });
    state = "unknown";
    message = "执行异常，调用可能已计费，请核对回执";
  }
  const signal = result && signalFrom(article, result.verification);
  atomic(() => {
    db()
      .prepare(
        `UPDATE retest_runs SET state=?,message=?,finished=?,round_id=?,result=?,signal=?
      WHERE plan=? AND day=? AND state='running' AND started=?`,
      )
      .run(
        state,
        message,
        Date.now(),
        result?.verification.evidence?.afterRound ?? null,
        result ? JSON.stringify(result) : null,
        signal ? JSON.stringify(signal) : null,
        id,
        day,
        now,
      );
    closeFinished();
  });
  return true;
}

const runtime = globalThis as typeof globalThis & { flygeoRetestWorker?: boolean; flygeoLastPrune?: number };
export function startRetestWorker() {
  if (runtime.flygeoRetestWorker || !schedulerEnabled()) return;
  runtime.flygeoRetestWorker = true;
  const tick = async () => {
    let delay = 30000;
    try {
      if (await runNext()) delay = 250;
      const now = Date.now();
      if (!runtime.flygeoLastPrune || now - runtime.flygeoLastPrune > 6 * 3600_000) {
        runtime.flygeoLastPrune = now;
        const removed = await pruneExpiredReports(30, now);
        if (removed > 0) logEvent("info", "reports.pruned_expired", { removed });
      }
    } catch (err) {
      logEvent("error", "retest.worker_tick_failed", { error: err });
    }
    setTimeout(tick, delay).unref();
  };
  setTimeout(tick, 1000).unref();
}
