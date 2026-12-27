import lockfile from "proper-lockfile";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { surveyQuestions } from "../../src/data/domesticSurvey";
import { DOMESTIC_PLATFORMS, conversationId } from "../../src/lib/geo/consumerEvidence";
import { type WebObservation } from "../../src/lib/geo/webObservations";
import { parsePlan } from "../../src/lib/geo/samplingPlan";
import { sourceCsv, sourceTrends, strategyCsv, publicationPlan } from "../../src/lib/geo/sourceTrends";
import { surveyCoverageCsv, surveySummary } from "../../src/lib/geo/surveyCoverage";
import prices from "../../src/data/pressSnapshot.json";
import type { Listing } from "../../src/data/press";
import { runBatch, savedTask, canResume, save, type Run } from "./batch";
import { isolatedBrowser, hasProfile } from "./browser";
import { collect } from "./collect";

export function surveyPlan() {
  return surveyQuestions.map(({ question }) =>
    parsePlan({ version: 1, tasks: DOMESTIC_PLATFORMS.map(({ id }) => ({ platform: id, question })) }),
  );
}

type Site = (typeof DOMESTIC_PLATFORMS)[number];
type Session = { run: Run; close: () => Promise<void> };

function surveySession(target: Site, device?: string, profile = false): Session {
  let browser: Awaited<ReturnType<typeof isolatedBrowser>> | undefined;
  return {
    async run(task, mark) {
      if (profile && !hasProfile(target)) return { status: "profile_missing" };
      // Keep a single visitor session per site and a fresh page for each question.
      if (browser) await pause(9000);
      browser ??= await isolatedBrowser(target, device, profile ? "profile" : "guest");
      const p = await browser.context.newPage();
      try {
        p.setDefaultTimeout(6000);
        return await collect(p, target, task.question, profile, mark);
      } finally {
        await p.close().catch(() => {});
      }
    },
    async close() {
      await browser?.close();
    },
  };
}

// All writers hold the round lock. Each site hands back its own profile and
// advances independently. Keep earlier successes visible during a long login.
export async function runSurvey(
  root: string,
  round: string,
  profile: boolean,
  device?: string,
  open = surveySession,
  ready?: (site: Site, status?: string) => Promise<boolean>,
  skip: string[] = [],
) {
  if (!/^[\w-]{1,40}$/.test(round)) throw Error("请检查抽样轮次");
  if (ready && !profile) throw Error("交互采样需使用专用档案。");
  const plan = surveyPlan();
  const dir = join(root, "survey", round);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const release = await lockfile.lock(dir, { stale: 30000 }).catch(() => {
    throw Error("本轮行业采样正在运行。");
  });
  try {
    const queues = DOMESTIC_PLATFORMS.map((site) => ({
      site,
      cells: plan.map((tasks) => {
        const task = tasks.find((t) => t.platform === site.id)!;
        return { task, row: savedTask(dir, round, task) };
      }),
      waiting: !!ready,
    }));
    function checkpoint() {
      const observations: WebObservation[] = [];
      const statuses: { platform: string; status: string; question: string }[] = [];
      const observed = new Set<string>();
      for (const { cells, waiting } of queues) {
        for (const { task, row } of cells) {
          const obs = row?.observation;
          const key = obs && JSON.stringify([task.platform, conversationId(obs.sourceUrl!)]);
          if (!obs || !key || observed.has(key)) {
            statuses.push({
              ...task,
              status: obs
                ? "duplicate"
                : (row?.status ??
                  (skip.includes(task.platform) ? "skipped" : waiting ? "profile_missing" : "interrupted")),
            });
            break;
          }
          observed.add(key);
          observations.push(obs);
        }
      }
      const latest = Math.max(0, ...observations.map((r) => Date.parse(r.observedAt)));
      const summary = {
        at: new Date(latest || Date.now()).toISOString(),
        statuses,
        samples: surveySummary(observations),
      };
      save(join(dir, "observations.json"), observations);
      save(join(dir, "summary.json"), summary);
      const options = { mode: 0o600 };
      const trends = sourceTrends(summary.samples, prices.items as Listing[]);
      writeFileSync(join(dir, "sources.csv"), sourceCsv(trends), options);
      writeFileSync(join(dir, "strategy.csv"), strategyCsv(publicationPlan(trends)), options);
      writeFileSync(join(dir, "coverage.csv"), surveyCoverageCsv(summary.samples, statuses), options);
      return { dir, ...summary };
    }
    async function scan(queue: (typeof queues)[number]) {
      const { site, cells } = queue;
      const seen = new Set<string>();
      let client: Session | undefined;
      try {
        for (const cell of cells) {
          if (!cell.row || canResume(cell.row, profile, !!ready)) {
            if (!client) {
              if (skip.includes(site.id) || (ready && !(await ready(site, cell.row?.status)))) return;
              queue.waiting = false;
              client = open(site, device, profile);
            }
            const { records } = await runBatch(dir, [cell.task], round, profile, client.run, !!ready);
            cell.row = records.get(site.id)!;
            if (profile) checkpoint();
          }
          const obs = cell.row.observation;
          if (!obs) break;
          const id = conversationId(obs.sourceUrl!);
          if (seen.has(id)) break;
          seen.add(id);
        }
      } finally {
        await client?.close();
      }
    }
    if (ready) {
      const results = await Promise.allSettled(queues.map(scan));
      for (const result of results) if (result.status === "rejected") throw result.reason;
    } else for (const queue of queues) await scan(queue);
    return checkpoint();
  } finally {
    await release();
  }
}
