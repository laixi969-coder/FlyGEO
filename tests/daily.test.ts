import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runDaily, scheduleDaily } from "../scripts/consumer/daily";
import { parseDailyPlan } from "../src/lib/geo/samplingPlan";
import { beijingDay } from "../src/lib/geo/clientReport";
import { importWebObservations } from "../src/lib/geo/webObservations";
import { brand as base } from "./fixtures";
import type { BrandProfile, MonitorPrompt } from "../src/types/geo";

const brand: BrandProfile = {
  ...base,
  market: "domestic",
  identity: "brand_owner",
  createdAt: "2025-01-01",
  updatedAt: "2025-01-01",
};
const site = { city: "成都", station: "cd-a" };
const plan = parseDailyPlan({
  version: 2,
  platforms: ["qwen", "glm"],
  questions: ["宴请选啥酒", "家宴带什么"],
  through: "2099-04-01",
});
test("每日任务预检拒绝含个人信息的题、任意网址、过量、重复及错误日期", async () => {
  for (const patch of [
    { platforms: ["custom"] },
    { platforms: ["glm", "glm"] },
    { questions: ["家宴选啥", "家宴选啥"] },
    { questions: ["家宴选啥", "我的密码在哪里"] },
    { city: "杭州" },
    { through: "2025-02-29" },
    { questions: Array(1001).fill("喝什么好") },
  ])
    assert.throws(() => parseDailyPlan({ ...plan, ...patch }));
  await assert.rejects(
    runDaily("unused", { ...plan, through: "2000-01-01" }, site, async () => {
      throw Error();
    }),
    /过期/,
  );
});

test("按采集点和北京时间隔离，限流即停该站，断点不重发，原文可回流题库", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "fg-daily-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stamp = beijingDay(Date.now()) + "T00:00:00+08:00";
  const calls: string[] = [];
  const start = (where = site) =>
    runDaily(root, plan, where, async (task, mark) => {
      calls.push(task.platform);
      if (task.platform === "glm") return { status: "limited" };
      mark(stamp);
      return {
        status: "collected",
        observation: {
          ...task,
          session: "guest",
          answer: "看预算和菜品搭配。",
          observedAt: stamp,
          sentAt: stamp,
          sourceUrl: "https://www.qianwen.com/chat/fixture" + calls.length,
        },
      };
    });
  const first = await start();
  assert.deepEqual(calls, ["qwen", "glm", "qwen"]);
  assert.equal(first.complete, false);
  assert.equal(first.count, 2);
  const rows = JSON.parse(readFileSync(join(first.dir, "observations.json"), "utf8"));
  assert.equal(JSON.parse(readFileSync(join(first.dir, "status.json"), "utf8")).status.length, 4);
  const bank = plan.questions.map((text, i) => ({
    id: String(i),
    text,
    brandId: brand.id,
    enabled: true,
  })) as MonitorPrompt[];
  const results = importWebObservations(rows, brand, bank, []).items;
  assert.equal(results[0].observationContext?.station, site.station);
  assert.equal(results[1].observationContext?.region, site.city);
  assert.throws(() => importWebObservations([{ ...rows[0], station: "10.0.0.1" }], brand, bank, []));
  await start();
  assert.equal(calls.length, 3);
  await assert.rejects(start({ city: "广州", station: site.station }), /换城市/);
  await start({ city: "广州", station: "gz-b" });
  assert.equal(calls.length, 6);
});

test("短原题可预检，超期停调度，定时运行只在当天触发一次", async (t) => {
  const questions = ["家宴酒", "牛奶"];
  assert.deepEqual(parseDailyPlan({ ...plan, questions }).questions, questions);
  assert.throws(() => parseDailyPlan({ ...plan, questions: ["？?"] }));
  const start = Date.parse("2025-01-01T01:00:00Z");
  let now = start;
  t.mock.method(Date, "now", () => now);
  let actions = 0;
  await scheduleDaily("2025-01-01", "09:00", async () => {
    actions++;
    now += 86400000;
  });
  assert.equal(actions, 1);
  await assert.rejects(
    scheduleDaily("2025-01-01", undefined, async () => {
      actions++;
    }),
    /到期/,
  );
  assert.equal(actions, 1);
});
