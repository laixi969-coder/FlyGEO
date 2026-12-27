import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { surveyQuestions } from "../../src/data/domesticSurvey";
import { DOMESTIC_PLATFORMS } from "../../src/lib/geo/consumerEvidence";
import { type WebObservation } from "../../src/lib/geo/webObservations";
import { parsePlan } from "../../src/lib/geo/samplingPlan";
import { sourceCsv, sourceTrends } from "../../src/lib/geo/sourceTrends";
import { surveyCoverageCsv, surveySummary } from "../../src/lib/geo/surveyCoverage";
import prices from "../../src/data/pressSnapshot.json";
import type { Listing } from "../../src/data/press";
import { runBatch, save, type Run } from "./batch";
import { isolatedBrowser, hasProfile } from "./browser";
import { collect } from "./collect";

export function surveyPlan() {
  return surveyQuestions.map(({ question }) =>
    parsePlan({ version: 1, tasks: DOMESTIC_PLATFORMS.map(({ id }) => ({ platform: id, question })) }),
  );
}

type Site = (typeof DOMESTIC_PLATFORMS)[number];
type Session = { run: Run; close: () => Promise<void> };

function session(target: Site, device?: string, profile = false): Session {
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

// Use the ordinary ledger so a restart, or a later sign-in, never resends successes.
export async function runSurvey(root: string, round: string, profile: boolean, device?: string, open = session) {
  if (!/^[\w-]{1,40}$/.test(round)) throw Error("请检查抽样轮次");
  const plan = surveyPlan();
  const dir = join(root, "survey", round);
  const observations: WebObservation[] = [];
  const statuses: { platform: string; status: string; question: string }[] = [];
  const observed = new Set<string>();
  for (const site of DOMESTIC_PLATFORMS) {
    const client = open(site, device, profile);
    try {
      for (const tasks of plan) {
        const task = tasks.find((t) => t.platform === site.id)!;
        const { records } = await runBatch(dir, [task], round, profile, client.run);
        const result = records.get(site.id)!;
        const obs = result.observation;
        if (!obs || observed.has(obs.sourceUrl!)) {
          statuses.push({ ...task, status: obs ? "duplicate" : result.status });
          break;
        }
        observed.add(obs.sourceUrl!);
        observations.push(obs);
      }
    } finally {
      await client.close();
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
  writeFileSync(
    join(dir, "sources.csv"),
    sourceCsv(sourceTrends(summary.samples, prices.items as Listing[])),
    options,
  );
  writeFileSync(join(dir, "coverage.csv"), surveyCoverageCsv(summary.samples, statuses), options);
  return { dir, ...summary };
}
