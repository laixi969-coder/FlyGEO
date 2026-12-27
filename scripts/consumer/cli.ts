import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { consumerPlatforms } from "../../src/lib/geo/consumerEvidence";
import { parseDailyPlan, parsePlan, validStation } from "../../src/lib/geo/samplingPlan";
import { isolatedBrowser, hasProfile } from "./browser";
import { collect } from "./collect";
import { runDaily, scheduleDaily } from "./daily";
import { runBatch, type Run } from "./batch";

async function main() {
  const { values } = parseArgs({
    options: {
      daily: { type: "string" },
      city: { type: "string" },
      station: { type: "string" },
      at: { type: "string" },
      plan: { type: "string" },
      login: { type: "string" },
      interface: { type: "string" },
      profile: { type: "boolean" },
      run: { type: "boolean" },
      round: { type: "string", default: "1" },
    },
  });
  if (
    values.daily !== undefined
      ? !values.daily ||
        values.login !== undefined ||
        values.plan !== undefined ||
        values.profile ||
        values.round !== "1"
      : [values.at, values.city, values.station].some((v) => v !== undefined)
  )
    throw Error("每日访客任务独立运行，不能与登录、专用档案或单题计划混用。");
  const device = values.interface;
  if (device !== undefined && (process.platform !== "darwin" || !/^en\d+$/.test(device)))
    throw Error("请指定可用的 macOS 网卡，如 en0。");
  if (values.login !== undefined) {
    if (values.run || values.plan || values.profile) throw Error("登录与采样分开执行。");
    const targets = [...new Set(values.login.split(","))].map((id) => {
      const target = consumerPlatforms.find((p) => p.id === id);
      if (!target) throw Error("未知登录平台。");
      return target;
    });
    console.log("请在各自的官网窗口完成登录，再关闭窗口。请勿在终端或聊天中输入凭据。");
    await Promise.all(
      targets.map(async (t) => {
        const browser = await isolatedBrowser(t, device, "login");
        try {
          const page = browser.context.pages()[0] || (await browser.context.newPage());
          const closed = browser.context.waitForEvent("close", { timeout: 0 });
          await page
            .goto(t.home, { waitUntil: "domcontentloaded", timeout: 30000 })
            .catch(() => console.error(t.name, "请检查窗口中的网络提示。"));
          await closed;
        } finally {
          await browser.close();
        }
      }),
    );
    return;
  }
  const execute: Run = async (task, mark) => {
    const t = consumerPlatforms.find((p) => p.id === task.platform)!;
    if (values.profile && !hasProfile(t)) return { status: "profile_missing" };
    const browser = await isolatedBrowser(t, device, values.profile ? "profile" : "guest");
    try {
      const page = browser.context.pages()[0] || (await browser.context.newPage());
      page.setDefaultTimeout(6000);
      return await collect(page, t, task.question, browser.persistent, mark);
    } finally {
      await browser.close();
    }
  };
  const root = join("output", "consumer-sampling");
  if (values.daily) {
    const plan = parseDailyPlan(JSON.parse(readFileSync(values.daily, "utf8").replace(/^\uFEFF/, "")));
    const { city = "", station = "local", at } = values;
    if (
      (values.city !== undefined || values.station !== undefined) &&
      (!city || station === "local" || !validStation(station, city))
    )
      throw Error("用 --city 和 --station 登记所在城市及出口代号，如 成都 cd-a。");
    if (at !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw Error("--at 请用北京时间 HH:MM。");
    console.log(
      city || "地区未核实",
      station,
      at || "本次",
      "截止",
      plan.through,
      plan.platforms.join("、"),
      "每日",
      plan.questions.length * plan.platforms.length,
      "项",
    );
    if (!values.run)
      return console.log(
        plan.questions.join("\n"),
        "\n预检完成，未发送。仅在核准原题、地点、网站和运行时间后追加 --run。",
      );
    await scheduleDaily(plan.through, at, async () => {
      const result = await runDaily(root, plan, { city, station }, execute);
      console.log("有效会话", result.count, "/", result.total, result.dir);
      if (!result.complete)
        throw Error("任务未采齐或有重复凭据，定时运行已暂停。检查 status.json 后再决定是否续跑。");
    });
    return;
  }
  if (!values.plan)
    throw Error(
      "使用 --plan flygeo-plan.json 预检，追加 --run 后发送。或使用 --login hunyuan,kimi,deepseek 登录。",
    );
  if (!/^[\w-]{1,40}$/.test(values.round)) throw Error("轮次仅允许数字、字母、横线和下划线，最多 40 位。");
  const data = JSON.parse(readFileSync(values.plan, "utf8").replace(/^\uFEFF/, ""));
  const tasks = parsePlan(data);
  console.log(
    "原题",
    tasks[0].question,
    "\n官网",
    tasks.map((t) => t.platform).join("、"),
    "\n轮次",
    values.round,
    values.profile ? "专用登录目录" : "访客",
  );
  if (!values.run) return console.log("预检通过，未联网。请核对原题不含客户信息，确认后追加 --run。");
  const { dir, records } = await runBatch(root, tasks, values.round, !!values.profile, execute);
  const count = [...records.values()].filter((r) => r.status === "collected").length;
  console.log("可导入", count, "/", tasks.length, dir + "/observations.json", "\n状态", dir + "/status.json");
  const login = [...records]
    .filter(([, r]) => r.status === "login" || r.status === "profile_missing")
    .map(([id]) => id);
  if (login.length)
    console.log(
      "本人登录后，可用原计划加 --profile 续跑。登录命令\nnpm run sample:consumer -- --login " +
        login.join(",") +
        (device ? " --interface " + device : ""),
    );
  if (count < tasks.length) {
    console.log("未采齐。请按 status.json 查看原因。遇到验证或限流请暂停，待核对项不要重复发送。");
    process.exitCode = 2;
  }
}
main().catch((error) => {
  console.error(
    error instanceof SyntaxError ? "计划 JSON 无效。" : error instanceof Error ? error.message : "采样中止。",
  );
  process.exitCode = 1;
});
