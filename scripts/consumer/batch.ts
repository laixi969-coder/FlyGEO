import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import lockfile from "proper-lockfile";
import type { SamplingTask } from "../../src/lib/geo/samplingPlan";
import type { Outcome } from "./collect";
import {
  officialConversation,
  validConsumerAnswer,
  validObservationTime,
} from "../../src/lib/geo/consumerEvidence";

type RecordRow = Outcome & { sentAt?: string; updatedAt: string };
export type Run = (task: SamplingTask, mark: (when: string) => void) => Promise<Outcome>;

export function save(path: string, value: unknown) {
  const temp = path + "." + randomUUID() + ".tmp";
  writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600, flag: "wx", flush: true });
  renameSync(temp, path);
}

function validResult(task: SamplingTask, row: Extract<Outcome, { status: "collected" }>, sentAt?: string) {
  const obs = row.observation;
  return (
    validObservationTime(sentAt) &&
    obs?.sentAt === sentAt &&
    obs.platform === task.platform &&
    obs.question === task.question &&
    (obs.channel === undefined || obs.channel === "official_web") &&
    validObservationTime(obs.observedAt) &&
    Date.parse(sentAt) <= Date.parse(obs.observedAt) &&
    validConsumerAnswer(task.question, obs.answer) &&
    !!obs.sourceUrl &&
    officialConversation(task.platform, obs.sourceUrl) === obs.sourceUrl
  );
}

// Corrupt/mismatched records are not proof that nothing was submitted.
// Leave the original on disk, but never export it or automatically retry it.
function restore(path: string, task: SamplingTask): RecordRow {
  const raw = readFileSync(path, "utf8");
  try {
    const row: RecordRow = JSON.parse(raw);
    if (
      validObservationTime(row?.updatedAt) &&
      (row.sentAt === undefined || validObservationTime(row.sentAt)) &&
      (row.status === "collected"
        ? validResult(task, row, row.sentAt)
        : typeof row.status === "string" && !row.observation)
    )
      return row;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return { status: "review", updatedAt: new Date().toISOString() };
}

function canResume(row: RecordRow, profile: boolean) {
  if (row.status === "login") return profile;
  return (
    !row.sentAt &&
    ["profile_missing", "no_input", "overlay", "busy", "unconfirmed", "network", "browser", "redirect"].includes(
      row.status,
    )
  );
}

// The identity of a task is independent of the order and other sites in a plan.
export async function runBatch(root: string, tasks: SamplingTask[], round: string, profile: boolean, run: Run) {
  const key = createHash("sha256")
    .update(JSON.stringify([round, tasks[0].question]))
    .digest("hex")
    .slice(0, 24);
  const ledger = join(root, key);
  const dir = join(
    ledger,
    tasks
      .map((task) => task.platform)
      .sort()
      .join("-"),
  );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const release = await lockfile.lock(ledger, { stale: 30000 }).catch(() => {
    throw Error("同题同轮正在运行。");
  });
  try {
    const records = new Map<string, RecordRow>();
    const file = (id: string) => join(ledger, id + ".json");
    const write = (id: string, result: Outcome, sentAt?: string) => {
      const row = { ...result, sentAt, updatedAt: new Date().toISOString() };
      save(file(id), row);
      records.set(id, row);
    };
    const exportPlan = () => {
      const rows = [...records.entries()];
      save(
        join(dir, "observations.json"),
        rows.flatMap(([, r]) => (r.status === "collected" && r.observation ? [r.observation] : [])),
      );
      save(
        join(dir, "status.json"),
        rows.map(([platform, r]) => ({
          platform,
          status: r.status,
          http: r.http,
          sentAt: r.sentAt,
          updatedAt: r.updatedAt,
        })),
      );
    };
    for (const task of tasks) {
      const path = file(task.platform);
      if (existsSync(path)) records.set(task.platform, restore(path, task));
    }
    for (const task of tasks) {
      const prev = records.get(task.platform);
      if (prev && !canResume(prev, profile)) {
        console.log(task.platform, prev.status, "· 已有记录，跳过");
        continue;
      }
      let sentAt: string | undefined;
      let result: Outcome;
      try {
        result = await run(task, (when) => {
          if (sentAt) throw Error("同一任务只能发送一次。");
          write(task.platform, { status: "pending" }, when);
          sentAt = when;
        });
      } catch {
        result = { status: sentAt ? "review" : "browser" };
      }
      if (result.status === "collected" && !validResult(task, result, sentAt)) result = { status: "review" };
      if (prev?.status === "login" && !sentAt && result.status === "profile_missing") continue;
      // Do not erase an earlier dispatch mark on a failed login attempt.
      write(task.platform, result, sentAt ?? prev?.sentAt);
      console.log(task.platform, result.status, result.http ?? "");
      exportPlan();
    }
    exportPlan();
    return { dir, records };
  } finally {
    await release();
  }
}
