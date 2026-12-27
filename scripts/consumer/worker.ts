import { setTimeout as wait } from "node:timers/promises";
import { loadEnvConfig } from "@next/env";
import { chromium } from "playwright";
import { beijingDay } from "../../src/lib/geo/clientReport";
import { guestReasons, type WorkerReply, type WorkerRequest, type Failure } from "../../src/lib/geo/guestMonitor";
import { parsePlan } from "../../src/lib/geo/samplingPlan";
import { executeTask } from "./execute";

type Exchange = (input: WorkerRequest) => Promise<WorkerReply>;
async function connect(): Promise<Exchange> {
  const origin = process.env.FLYGEO_GUEST_ORIGIN,
    token = process.env.FLYGEO_GUEST_TOKEN;
  if (!origin && !token) {
    const { guestWork } = await import("../../src/lib/business/guestWorker");
    const { local } = await import("../../src/lib/business/guestPlans");
    return async (input) => guestWork(local, input);
  }
  if (!origin || !token || !/^[a-zA-Z0-9_-]{32,160}$/.test(token)) throw Error();
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin))
  )
    throw Error();
  return async (input) => {
    const response = await fetch(origin + "/api/geo/monitor/station", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error();
    return response.json();
  };
}
async function tick(exchange: Exchange, device?: string) {
  const { task } = await exchange({ action: "claim" });
  if (!task) return false;
  const { ticket, platform, question, day } = task;
  const [target] = parsePlan({ version: 1, tasks: [{ platform, question }] });
  if (beijingDay(Date.now()) !== day) throw Error();
  const outcome = await executeTask(
    target,
    async (sentAt) => {
      await exchange({ action: "dispatch", ticket, sentAt });
    },
    device,
  ).catch(() => ({ status: "browser" as const }));
  const finish: WorkerRequest =
    outcome.status === "collected"
      ? { action: "finish", ticket, state: "collected", observation: outcome.observation }
      : {
          action: "finish",
          ticket,
          state: Object.hasOwn(guestReasons, outcome.status) ? (outcome.status as Failure) : "review",
        };
  // Only retry delivery, never the click. The server deduplicates by ticket.
  for (let i = 0; ; i++)
    try {
      await exchange(finish);
      break;
    } catch (error) {
      if (i >= 2) throw error;
      await wait(2000);
    }
  return true;
}
async function main() {
  if (process.send) process.once("disconnect", () => process.exit(0));
  loadEnvConfig(process.cwd(), process.argv.includes("--dev"));
  if (process.env.FLYGEO_GUEST_WORKER === "0") return;
  const device = process.env.FLYGEO_GUEST_INTERFACE;
  if (device && (process.platform !== "darwin" || !/^en\d+$/.test(device))) throw Error();
  const exchange = await connect();
  const once = process.argv.includes("--once");
  let ready = false;
  for (;;) {
    try {
      // An installed JS package alone is not evidence of a working browser.
      if (!ready) {
        const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
        await browser.close();
        ready = true;
      }
      const ran = await tick(exchange, device || undefined);
      if (once) return;
      await wait(ran ? 2500 : 15000);
    } catch {
      if (once) throw Error();
      console.error("官网采集点暂不可用，稍后自动重连。");
      await wait(60000);
    }
  }
}
main().catch(() => {
  console.error("请检查采集点配置和 Chromium 可用性。");
  process.exitCode = 1;
});
