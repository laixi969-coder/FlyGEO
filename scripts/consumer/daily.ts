import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import lockfile from "proper-lockfile";
import { beijingDay } from "../../src/lib/geo/clientReport";
import { validStation, type DailyPlan } from "../../src/lib/geo/samplingPlan";
import type { WebObservation } from "../../src/lib/geo/webObservations";
import { runBatch, save, type Run } from "./batch";

export async function scheduleDaily(through: string, at: string | undefined, run: () => Promise<void>) {
  if (beijingDay(Date.now()) > through) throw Error("每日计划已到期。");
  if (!at) return run();
  let last = "";
  for (;;) {
    const now = Date.now(),
      day = beijingDay(now);
    if (day > through) return;
    const start = Date.parse(day + "T" + at + ":00+08:00");
    if (day !== last && now >= start) {
      await run();
      last = day;
    } else {
      // Re-read the calendar after laptop sleep. Never backfill a missed day with today's answers.
      await wait(Math.min(60000, (day === last ? start + 86400000 : start) - now));
    }
  }
}

// One deployed browser station per real site. A local label never establishes IP ownership.
export async function runDaily(root: string, plan: DailyPlan, site: { city: string; station: string }, run: Run) {
  const { city, station } = site;
  const day = beijingDay(Date.now());
  if ((station === "local" ? !!city : !validStation(station, city)) || day > plan.through)
    throw Error("采集点无效或计划过期。");
  const base = join(root, "daily", station);
  const hash = createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 16);
  const dir = join(base, day, hash);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const release = await lockfile.lock(base, { stale: 30000 }).catch(() => {
    throw Error("同一采集点正在工作。");
  });
  try {
    const stationFile = join(base, "station.json");
    if (existsSync(stationFile)) {
      if (JSON.parse(readFileSync(stationFile, "utf8")).city !== city) throw Error("同一采集点不能换城市复用。");
    } else save(stationFile, site);
    save(join(dir, "plan.json"), plan);
    const paused = new Set<string>();
    const status: { question: string; platform: string; status: string }[] = [];
    const collected: WebObservation[] = [];
    const seen = new Set<string>();
    for (const question of plan.questions) {
      const tasks = plan.platforms
        .filter((platform) => !paused.has(platform))
        .map((platform) => ({ platform, question }));
      for (const platform of plan.platforms)
        if (paused.has(platform)) status.push({ question, platform, status: "paused" });
      if (!tasks.length) continue;
      const { records } = await runBatch(base, tasks, day, false, async (task, mark) => {
        if (beijingDay(Date.now()) !== day) return { status: "review" };
        return run(task, (when) => {
          if (beijingDay(when) !== day) throw Error("跨日停止发题");
          mark(when);
        });
      });
      for (const { platform } of tasks) {
        const record = records.get(platform)!;
        const observation = record.observation;
        let state: string = record.status;
        if (observation) {
          if (beijingDay(observation.observedAt) !== day) state = "outside_day";
          else if (seen.has(observation.sourceUrl!)) state = "duplicate";
          else {
            seen.add(observation.sourceUrl!);
            collected.push(city ? { ...observation, region: city, station } : observation);
          }
        }
        if (state !== "collected") paused.add(platform);
        status.push({ question, platform, status: state });
      }
    }
    // Keep each part below the workspace import limit. Single-question ledgers survive interruption.
    const parts: WebObservation[][] = [[]];
    let size = 2;
    for (const observation of collected) {
      const bytes = Buffer.byteLength(JSON.stringify(observation, null, 2)) + 128;
      if (size + bytes > 14 * 1024 * 1024) {
        parts.push([]);
        size = 2;
      }
      parts[parts.length - 1].push(observation);
      size += bytes;
    }
    const files = parts.map((part, i) => {
      const file = i ? "observations-" + (i + 1) + ".json" : "observations.json";
      save(join(dir, file), part);
      return file;
    });
    const total = plan.questions.length * plan.platforms.length;
    save(join(dir, "status.json"), { day, ...site, total, files, status });
    return { dir, count: collected.length, total, complete: collected.length === total };
  } finally {
    await release();
  }
}
