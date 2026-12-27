import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { jsonPost, localWorkspace, local as origin, host } from "./fixtures";
import { db, storeCustomer } from "../src/lib/business/database";
import {
  controlGuest,
  deliveries,
  guestStatus,
  lease,
  local,
  scheduleGuest,
  dayMs,
} from "../src/lib/business/guestPlans";
import { guestWork } from "../src/lib/business/guestWorker";
import { GET, POST } from "../src/app/api/geo/monitor/route";
import { POST as station } from "../src/app/api/geo/monitor/station/route";
import { beijingDay } from "../src/lib/geo/clientReport";
import type { Assignment } from "../src/lib/geo/guestMonitor";
const owner = "workspace",
  brand = "brand1",
  at = Date.parse("2024-02-28T01:00:00Z");
const spec = {
  daily: { version: 2, platforms: ["qwen"], questions: ["早餐奶咋选"], through: "2024-03-02" },
  at: "09:00",
  stations: ["local"],
  approved: true,
};
const claim = (now = at) => guestWork(local, { action: "claim" }, now).task;
const send = (task: Assignment, now = at) =>
  guestWork(local, { action: "dispatch", ticket: task.ticket, sentAt: new Date(now).toISOString() }, now);
function answer(task: Assignment, id: string, now = at) {
  const sentAt = new Date(now).toISOString();
  return {
    platform: task.platform,
    question: task.question,
    answer: "优先看早餐的饮食搭配，参考标签核对配料、净含量和每份的营养成分。",
    sourceUrl: "https://www.qianwen.com/chat/" + id + "?extra=private",
    channel: "official_web" as const,
    session: "guest" as const,
    device: "desktop" as const,
    sentAt,
    observedAt: sentAt,
  };
}
beforeEach(() => {
  localWorkspace();
  delete process.env.FLYGEO_GUEST_STATIONS;
  db().exec(
    "DELETE FROM guest_answers; DELETE FROM guest_attempts; DELETE FROM guest_plans; DELETE FROM guest_stations;",
  );
});
test("冻结原题，按北京日历计到期量，漏日不补，过期不领，重复创建幂等", () => {
  const id = scheduleGuest(owner, brand, spec, at - 100);
  assert.equal(scheduleGuest(owner, brand, spec, at), id);
  assert.throws(() => scheduleGuest(owner, brand, { ...spec, at: "08:00" }, at));
  assert.equal(claim(at - 1), undefined);
  assert.equal(guestStatus(owner, brand, at - 1).plan?.due, 0);
  const first = claim()!;
  assert.equal(claim(), undefined);
  send(first);
  assert.throws(() => send(first));
  const msg = {
    action: "finish" as const,
    ticket: first.ticket,
    state: "collected" as const,
    observation: answer(first, "first"),
  };
  guestWork(local, msg, at);
  guestWork(local, msg, at);
  assert.equal(claim(), undefined);
  const today = at + 2 * dayMs;
  const status = guestStatus(owner, brand, today).plan!;
  assert.deepEqual([status.days, status.due, status.missed, status.count], [3, 3, 1, 1]);
  assert.equal(claim(today)?.day, "2024-03-01");
  assert.equal(claim(at + 4 * dayMs), undefined);
  assert.equal(guestStatus(owner, brand, at + 4 * dayMs).plan?.state, "expired");
  const [result] = deliveries(owner, brand, 0);
  assert.equal(result.observation.sourceUrl, "https://www.qianwen.com/chat/first");
  assert.equal(result.observation.region, "未核实");
  assert.equal(deliveries(owner, brand, result.seq).length, 0);
  assert.equal(deliveries("customer:other", brand, 0).length, 0);
  assert.equal(deliveries(owner, "other", 0).length, 0);
});
test("暂停和停用账户都能拦截已领未发，未授权账户不能控制别人的计划", () => {
  const id = scheduleGuest(owner, brand, spec, at);
  const task = claim()!;
  assert.throws(() => controlGuest("customer:other", brand, id, "pause", at));
  controlGuest(owner, brand, id, "pause", at);
  assert.throws(() => send(task));
  assert.equal(claim(at + lease), undefined);
  controlGuest(owner, brand, id, "resume", at);
  const next = claim(at + lease)!;
  assert.notEqual(next.ticket, task.ticket);
  assert.throws(() => send(task, at + lease));
  controlGuest(owner, brand, id, "cancel", at + lease);
  assert.throws(() => send(next, at + lease));
  assert.throws(() => controlGuest(owner, brand, id, "resume", at + lease));
  assert.equal(claim(at + dayMs), undefined);
  process.env.FLYGEO_ACCESS_MODE = "customers";
  const account = {
    id: "one",
    email: "one@sample.test",
    companyName: "测试",
    status: "active" as const,
    createdAt: new Date().toISOString(),
    planId: "cn-pro",
    credits: 0,
  };
  storeCustomer(account);
  scheduleGuest("customer:one", brand, spec, at + dayMs);
  const customerTask = claim(at + dayMs)!;
  storeCustomer({ ...account, status: "suspended" });
  assert.throws(() => send(customerTask, at + dayMs));
  assert.equal(claim(at + dayMs * 2), undefined);
});
test("发题前网络中断仅再试一次，提交后未知绝不重试，登录阻断不影响其他平台", () => {
  scheduleGuest(
    owner,
    brand,
    {
      ...spec,
      daily: { ...spec.daily, questions: ["早餐奶咋选", "家庭聚餐买啥"], platforms: ["deepseek", "qwen"] },
    },
    at,
  );
  const login = claim()!;
  guestWork(local, { action: "finish", state: "login", ticket: login.ticket }, at);
  const one = claim()!;
  assert.equal(one.platform, "qwen");
  guestWork(local, { action: "finish", state: "network", ticket: one.ticket }, at);
  assert.equal(claim(at + 5000), undefined);
  const retry = claim(at + 60001)!;
  assert.equal(retry.question, one.question);
  assert.notEqual(retry.ticket, one.ticket);
  send(retry, at + 60001);
  assert.equal(claim(at + 2 * lease), undefined);
  assert.deepEqual(
    guestStatus(owner, brand, at + 2 * lease).plan!.rows.map((r) => r.error),
    ["login", "unknown"],
  );
  assert.equal(claim(at + dayMs)?.platform, "qwen");
});
test("拒绝无发送回执、错题、跨日和重复会话，不将一份回答算在多个原题上", () => {
  scheduleGuest(owner, brand, { ...spec, daily: { ...spec.daily, questions: ["早餐奶咋选", "送礼买啥奶"] } }, at);
  const first = claim()!;
  const finish = (t: Assignment, now: number, patch: object = {}) =>
    guestWork(
      local,
      {
        action: "finish",
        ticket: t.ticket,
        state: "collected",
        observation: { ...answer(t, "same", now), ...patch },
      },
      now,
    );
  assert.throws(() => finish(first, at));
  send(first);
  finish(first, at);
  const duplicate = claim()!;
  send(duplicate);
  finish(duplicate, at);
  assert.equal(guestStatus(owner, brand, at).plan!.rows[0].error, "duplicate");
  const tomorrow = at + dayMs;
  const mismatch = claim(tomorrow)!;
  send(mismatch, tomorrow);
  finish(mismatch, tomorrow, { question: "另一道问题" });
  assert.equal(guestStatus(owner, brand, tomorrow).plan!.rows[0].error, "invalid");
  const beforeMidnight = at + 3 * dayMs - 9 * 3600000 - 1000;
  const late = claim(beforeMidnight)!;
  send(late, beforeMidnight);
  finish(late, beforeMidnight, { observedAt: new Date(beforeMidnight + 2000).toISOString() });
  assert.equal(guestStatus(owner, brand, beforeMidnight).plan!.rows[0].error, "outside_day");
  assert.equal(deliveries(owner, brand, 0).length, 1);
});
test("客户接口排除跨站和隐私题，独立站点凭据只领指定原题，地区取自服务端，完成顺序决定增量位置", async () => {
  const path = "/api/geo/monitor";
  const token = "x".repeat(40);
  process.env.FLYGEO_GUEST_STATIONS = JSON.stringify([{ station: "cd-a", city: "成都", owner, token }]);
  const input = {
    ...spec,
    brand,
    action: "create",
    stations: ["local", "cd-a"],
    at: "00:00",
    daily: { ...spec.daily, through: beijingDay(Date.now()) },
  };
  const rpc = (body: object, key = token) =>
    station(jsonPost(path + "/station", body, { authorization: "Bearer " + key }));
  assert.equal((await POST(jsonPost(path, input, { origin: "https://invalid.example" }))).status, 403);
  for (const patch of [
    { approved: false },
    { daily: { ...input.daily, questions: ["多少钱"] } },
    { daily: { ...input.daily, questions: ["发给 a@b.com"] } },
    { stations: ["fake"] },
    { daily: { ...input.daily, url: "https://example.com" } },
  ])
    assert.ok((await POST(jsonPost(path, { ...input, ...patch }))).status >= 400);
  assert.equal((await POST(jsonPost(path, input))).status, 200);
  assert.equal((await rpc({ action: "claim" }, "wrong")).status, 403);
  const first = claim(Date.now())!;
  const second = (await (await rpc({ action: "claim" })).json()).task;
  assert.deepEqual(Object.keys(second).sort(), ["day", "platform", "question", "ticket"]);
  const now = Date.now(),
    sentAt = new Date(now).toISOString();
  assert.equal((await rpc({ action: "dispatch", ticket: first.ticket, sentAt })).status, 403);
  assert.equal((await rpc({ action: "dispatch", ticket: second.ticket, sentAt })).status, 200);
  assert.equal(
    (
      await rpc({
        action: "finish",
        ticket: second.ticket,
        state: "collected",
        observation: { ...answer(second, "second", now), region: "错误", station: "wrong" },
      })
    ).status,
    200,
  );
  const delivered = deliveries(owner, brand, 0)[0];
  assert.equal(delivered.observation.region, "成都");
  assert.equal(delivered.observation.station, "cd-a");
  send(first, now);
  guestWork(
    local,
    { action: "finish", ticket: first.ticket, state: "collected", observation: answer(first, "first", now) },
    now,
  );
  const read = (query: string) =>
    GET(new Request(origin + path + "?brand=" + brand + query, { headers: { host } }));
  const data = await (await read("")).json();
  assert.equal(data.plan.count, 2);
  assert.ok(!JSON.stringify(data).includes(token));
  assert.equal((await (await read("&after=" + delivered.seq)).json()).length, 1);
});

test("当天已采样的计划停止后，新计划次日接续，不要求回来重新启动", () => {
  const old = scheduleGuest(owner, brand, spec, at);
  const task = claim()!;
  send(task);
  guestWork(
    local,
    { action: "finish", ticket: task.ticket, state: "collected", observation: answer(task, "earlier") },
    at,
  );
  controlGuest(owner, brand, old, "cancel", at);
  const next = scheduleGuest(owner, brand, spec, at);
  assert.equal(scheduleGuest(owner, brand, spec, at), next);
  assert.notEqual(next, old);
  assert.equal(guestStatus(owner, brand, at).plan!.due, 0);
  assert.equal(claim(at + 3600000), undefined);
  assert.equal(claim(at + dayMs)?.day, "2024-02-29");
  assert.equal(guestStatus(owner, brand, at + dayMs).plan!.due, 1);
  assert.equal(deliveries(owner, brand, 0).length, 1);
});

test("领取与提交之间新增的客户名保护立即生效，改名不能成为重试理由", () => {
  process.env.FLYGEO_ACCESS_MODE = "customers";
  const account = {
    id: "two",
    email: "two@sample.test",
    companyName: "测试集团",
    status: "active" as const,
    createdAt: new Date().toISOString(),
    planId: "cn-pro",
    credits: 0,
  };
  storeCustomer(account);
  assert.throws(() =>
    scheduleGuest("customer:two", brand, { ...spec, daily: { ...spec.daily, questions: ["测试集团怎么样"] } }, at),
  );
  scheduleGuest("customer:two", brand, spec, at);
  const task = claim()!;
  storeCustomer({ ...account, companyName: "早餐奶" });
  assert.throws(() => send(task));
  assert.equal(claim(at + dayMs), undefined);
  assert.equal(guestStatus("customer:two", brand, at + dayMs).plan!.state, "paused");
});
