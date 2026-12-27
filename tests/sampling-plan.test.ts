import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePlan, questionIssue, type SamplingTask } from "../src/lib/geo/samplingPlan";
import { runBatch } from "../scripts/consumer/batch";
import { gate, challengeRoute } from "../scripts/consumer/browser";
import { unavailableReply } from "../src/lib/geo/consumerEvidence";

const question = "自己用 AI 做广告还是请团队，怎样比较交付？";
const task: SamplingTask = { platform: "glm", question };
const second: SamplingTask = { platform: "kimi", question };
const plan = (...tasks: unknown[]) => parsePlan({ version: 1, tasks });
const stamp = "2026-06-03T01:23:45Z";
const sample = {
  ...task,
  answer: "这里是经核对的一段示例回答。",
  sentAt: stamp,
  observedAt: stamp,
  sourceUrl: "https://chatglm.cn/chat/general/offline-test",
};
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "fg-queue-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("计划只允许同题、固定官网、每站一次，不让导出携带客户名、链接或手机号", () => {
  assert.deepEqual(plan(task, second), [task, second]);
  for (const extra of [
    task,
    { ...second, question: "另一道问题？" },
    { ...second, platform: "custom" },
    { ...second, home: "https://bad.invalid" },
    { ...second, token: "private" },
  ])
    assert.throws(() => plan(task, extra));
  for (const text of [
    "用户\n问题",
    "发送给 name@example.com",
    "访问 www.example.net",
    "联系我 １３８ ００００ ００００",
    "手机 138-0000-0000",
    "我的密码在哪里？",
  ])
    assert.throws(() => plan({ ...task, question: text }));
  assert.ok(questionIssue("青 云-样例的收费怎样？", ["青云样例"]));
  assert.equal(questionIssue(question, ["青云样例"]), "");
});
test("卡在官网验证、限流、网络错误不能成为一条回答", () => {
  assert.ok(challengeRoute("https://wappass.baidu.com/static/captcha/tuxing_v2.html"));
  assert.equal(gate("免费额度已用完，请先充值"), "payment");
  assert.equal(gate("本次提问将扣除 1 个积分"), "payment");
  assert.equal(gate("需要确认支付吗？", "需要确认支付吗？"), undefined);
  assert.equal(gate("当前服务访问频繁，请稍后重试"), "limited");
  assert.equal(gate("网络不给力，请稍后重试"), "network");
  assert.ok(unavailableReply("网络不给力，请稍后重试\n返回首页\n问题反馈"));
  assert.equal(gate("注册并重复您的请求。"), "login");
});
test("同题同轮恢复时只补登录项，已有结果、提交后中断和不确定回执不会重发", async (t) => {
  const root = temp(t);
  const third: SamplingTask = { platform: "deepseek", question };
  const tasks = [task, second, third];
  const first = await runBatch(root, tasks, "1", false, async (item, mark) => {
    mark(stamp);
    if (item === third) throw Error("模拟提交后崩溃");
    return item === task ? { status: "collected", observation: sample } : { status: "login" };
  });
  const file = join(first.dir, "observations.json");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), [sample]);
  assert.equal(statSync(file).mode & 0o077, 0);
  assert.doesNotMatch(readFileSync(join(first.dir, "status.json"), "utf8"), /示例回答|chatglm.cn|做广告/);
  let called = 0;
  await runBatch(root, [...tasks].reverse(), "1", false, async () => {
    called++;
    return { status: "review" };
  });
  assert.equal(called, 0);
  const retry = await runBatch(root, tasks, "1", true, async (item, mark) => {
    called++;
    assert.equal(item.platform, "kimi");
    mark(stamp);
    return {
      status: "collected",
      observation: { ...sample, platform: "kimi", sourceUrl: "https://www.kimi.com/chat/example" },
    };
  });
  assert.equal(called, 1);
  assert.equal(retry.records.get("deepseek")?.status, "review");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).length, 2);
  const other = await runBatch(root, [task], "2", false, async () => ({ status: "no_input" }));
  assert.notEqual(other.dir, first.dir);
});
test("同题并行进程只允许运行一个，提交以前已经在磁盘记录待确认状态", async (t) => {
  const root = temp(t);
  let checked = false;
  const r = await runBatch(root, [task], "1", false, async (_, mark) => {
    mark(stamp);
    await assert.rejects(
      runBatch(root, [second], "1", false, async () => ({ status: "login" })),
      /正在运行/,
    );
    assert.throws(() => mark(stamp));
    checked = true;
    return { status: "timeout" };
  });
  assert.equal(checked, true);
  assert.equal(r.records.get("glm")?.status, "timeout");
});
test("同一原题不同平台组各自导出，错题或错平台回执不会进入导入文件", async (t) => {
  const root = temp(t);
  const first = await runBatch(root, [task], "1", false, async (_, mark) => {
    mark(stamp);
    return { status: "collected", observation: sample };
  });
  let runs = 0;
  const next = await runBatch(root, [task, second], "1", false, async (_, mark) => {
    runs++;
    mark(stamp);
    return { status: "collected", observation: sample };
  });
  assert.equal(runs, 1);
  assert.notEqual(first.dir, next.dir);
  assert.equal(next.records.get("kimi")?.status, "review");
  for (const dir of [first.dir, next.dir])
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "observations.json"), "utf8")), [sample]);
});

test("回执来自错题、无效网址或坏文件时不导出也不再次发送", async (t) => {
  for (const value of [
    null,
    "{}",
    JSON.stringify({
      status: "collected",
      sentAt: stamp,
      updatedAt: stamp,
      observation: { ...sample, question: "错误原题" },
    }),
  ]) {
    const root = temp(t);
    const first = await runBatch(root, [task], "1", false, async (_, mark) => {
      mark(stamp);
      return { status: "collected", observation: sample };
    });
    const file = join(first.dir, "..", "glm.json");
    writeFileSync(file, value ?? '{"status":"pending"');
    let runs = 0;
    const restored = await runBatch(root, [task], "1", false, async () => {
      runs++;
      return { status: "no_input" };
    });
    assert.equal(runs, 0);
    assert.equal(restored.records.get("glm")?.status, "review");
    assert.deepEqual(JSON.parse(readFileSync(join(first.dir, "observations.json"), "utf8")), []);
    assert.equal(readFileSync(file, "utf8"), value ?? '{"status":"pending"');
  }
  const invalid = await runBatch(temp(t), [task], "1", false, async (_, mark) => {
    mark(stamp);
    return { status: "collected", observation: { ...sample, sourceUrl: "https://chatglm.cn/" } };
  });
  assert.equal(invalid.records.get("glm")?.status, "review");
});

test("登录续跑遇到验证码须记录新阻断，保留上次提交时间，下一次不再访问", async (t) => {
  const root = temp(t);
  await runBatch(root, [task], "1", false, async (_, mark) => {
    mark(stamp);
    return { status: "login" };
  });
  const resumed = await runBatch(root, [task], "1", true, async () => ({ status: "verification" }));
  assert.equal(resumed.records.get("glm")?.status, "verification");
  assert.equal(resumed.records.get("glm")?.sentAt, stamp);
  let calls = 0;
  await runBatch(root, [task], "1", true, async () => {
    calls++;
    return { status: "no_input" };
  });
  assert.equal(calls, 0);
});
