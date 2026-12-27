import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { consumerPlatforms, DOMESTIC_PLATFORMS } from "../../src/lib/geo/consumerEvidence";
import { parseDailyPlan, parsePlan, validStation } from "../../src/lib/geo/samplingPlan";
import { loginWindow, loginQueue } from "./browser";
import { executeTask } from "./execute";
import { runDaily, scheduleDaily } from "./daily";
import { runBatch, type Run } from "./batch";

async function main() {
  const { values } = parseArgs({
    options: {
      skip: { type: "string" },
      interactive: { type: "boolean" },
      survey: { type: "boolean" },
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
  const skip = values.skip?.split(",") ?? [];
  if (skip.length && (!values.survey || skip.some((id) => !DOMESTIC_PLATFORMS.some((t) => t.id === id))))
    throw Error("--skip 只支持行业采样的国内平台代号。");
  if (values.interactive && !values.survey) throw Error("--interactive 仅用于行业采样。");
  if (values.survey && [values.daily, values.login, values.plan].some((v) => v !== undefined))
    throw Error("行业抽样不能与登录、每日或单题计划混用。");
  if (!/^[\w-]{1,40}$/.test(values.round)) throw Error("轮次仅允许数字、字母、横线和下划线，最多 40 位。");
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
    for (const target of targets) await loginWindow(target, device);
    return;
  }
  const execute: Run = (task, mark) => executeTask(task, mark, device, values.profile);
  const root = join("output", "consumer-sampling");
  if (values.survey) {
    const { surveyPlan, runSurvey } = await import("./survey");
    const plan = surveyPlan();
    console.log(
      plan[0].map((t) => t.platform).join("、"),
      values.interactive ? "本人登录后分站续跑" : values.profile ? "专用登录目录" : "访客",
      values.round,
    );
    if (skip.length) console.log("本次跳过", skip.join("、"));
    console.log(plan.map((tasks) => tasks[0].question).join("\n"));
    if (!values.run) return console.log("预检通过，未联网。确认公开原题后追加 --run。");
    if (values.interactive)
      console.log("请在官网完成登录或验证，逐个关闭专用窗口。每站交还后检查一次，遇到限制自动暂停。");
    const result = await runSurvey(
      root,
      values.round,
      !!(values.profile || values.interactive),
      device,
      undefined,
      values.interactive ? loginQueue(device) : undefined,
      skip,
    );
    console.log("近 30 天有效回答", result.samples.length, "目录", result.dir);
    for (const x of result.statuses) console.log(x.platform, x.status, "已暂停", x.question);
    if (result.statuses.length) process.exitCode = 2;
    return;
  }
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
