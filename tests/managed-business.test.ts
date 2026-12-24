import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { POST as publish } from "../src/app/api/geo/publish-media/route";
import { POST as dispatchCreator } from "../src/app/api/geo/dispatch-creator/route";
import { GET as account } from "../src/app/api/v1/customer/[action]/route";
import { CURATED_MEDIA_CHANNELS } from "../src/data/mediaChannels";
import { DEFAULT_PRICING_PLANS } from "../src/data/pricing";
import { BusinessError, changePassword, login, logout, storeCustomer, writeSetting } from "../src/lib/business/database";
import { customerPlan, instantReportsUsed, withReportAllowance } from "../src/lib/business/entitlements";
import { jsonPost, local, reviewedArticle } from "./fixtures";

const dataDir = mkdtempSync(join(tmpdir(), "flygeo-managed-"));
process.env.FLYGEO_BUSINESS_DB = join(dataDir, "business.sqlite");
process.env.FLYGEO_ACCESS_MODE = "customers";
after(() => rmSync(dataDir, { recursive: true, force: true }));

function createCustomer(id: string) {
  const email = id + "@example.test";
  storeCustomer({ id, email, companyName: id, createdAt: new Date().toISOString(), status: "active", planId: "cn-free", credits: 0 });
  const password = "test-account-password";
  changePassword(id, password);
  return "flygeo_customer=" + login("customer", email, password);
}

test("managed orders use the current server catalog and require confirmation when a quote changes", async t => {
  const cookie = createCustomer("publisher");
  const channel = { ...CURATED_MEDIA_CHANNELS[0], priceYuan: 120 };
  writeSetting("mediaChannels", [channel]);
  writeSetting("distributionGateways", [{
    id: "publisher", name: "Fixture", enabled: true, scope: "both", preset: "custom_webhook",
    endpointUrl: "https://publisher.example/orders", authMode: "bearer", apiKey: "fixture-publisher-key",
  }]);
  const result = await account(new Request(local + "/api/v1/customer/account", { headers: { cookie } }),
    { params: Promise.resolve({ action: "account" }) });
  const { settings } = await result.json();
  const [gateway] = settings.distributionGateways;
  assert.ok(gateway.serverManaged);
  assert.equal(gateway.endpointUrl, "");
  assert.equal(gateway.apiKey, undefined);
  const submit = (order: object) => publish(jsonPost("/api/geo/publish-media",
    { ...reviewedArticle, gateway, channelId: channel.id, title: "测试稿", content: "稿件正文", ...order }, { cookie }));
  const undici: typeof import("undici") = require("undici");
  const orders: Array<{ channelName: string; platform: string; priceYuan: number }> = [];
  let upstreamStatus = 200;
  t.mock.method(undici, "fetch", async (url: URL, init: import("undici").RequestInit) => {
    assert.equal(url.href, "https://publisher.example/orders");
    assert.equal(new Headers(init.headers as Record<string, string>).get("authorization"), "Bearer fixture-publisher-key");
    orders.push(JSON.parse(String(init.body)));
    return upstreamStatus === 200 ? new undici.Response(JSON.stringify({ orderId: "sample-order" }))
      : new undici.Response("private provider diagnostic", { status: upstreamStatus });
  });

  assert.equal((await submit({ editorialChecks: [] })).status, 422);
  assert.equal((await submit({ articleRevision: 2 })).status, 422);
  assert.equal((await submit({ priceYuan: 100 })).status, 409);
  assert.equal((await submit({ channelId: "retired-channel" })).status, 409);
  assert.equal((await submit({ testOnly: true })).status, 403);
  assert.equal(orders.length, 0);
  for (const quote of [{ priceYuan: 120 }, {}]) {
    const response = await submit({ channelName: "旧名称", platform: "旧平台", ...quote });
    assert.equal((await response.json()).externalOrderId, "sample-order");
  }
  assert.deepEqual(orders.map(o => [o.channelName, o.platform, o.priceYuan]), Array(2).fill([channel.name, channel.platform, 120]));

  upstreamStatus = 403;
  const failed = await (await submit({})).json();
  assert.equal(failed.ok, false);
  assert.equal(failed.httpStatus, 403);
  assert.doesNotMatch(failed.message, /private provider/);
  const inquiry = await dispatchCreator(jsonPost("/api/geo/dispatch-creator",
    { gateways: [gateway, gateway], brandName: "样本", brief: "询价" }, { cookie }));
  const creator = await inquiry.json();
  assert.equal(creator.results.length, 1);
  assert.equal(creator.results[0].httpStatus, 403);
  assert.doesNotMatch(JSON.stringify(creator), /private provider/);
  assert.equal(orders.length, 4);
});

test("a signed-out customer cannot finish submitting a pending request", async () => {
  const cookie = createCustomer("pending-order");
  const request = jsonPost("/api/geo/publish-media", {}, { cookie });
  const pending = publish(request);
  logout(request, "customer");
  assert.equal((await pending).status, 401);
});

test("older saved plans inherit their original benefits and honor a configured zero allowance", async t => {
  const id = "legacy-plan";
  createCustomer(id);
  writeSetting("pricingPlans", [{ id: "cn-free", name: "定制免费版", instantReportQuota: 0 }]);
  t.after(() => writeSetting("pricingPlans", DEFAULT_PRICING_PLANS));
  const plan = customerPlan(id);
  assert.equal(plan.monthlyReportIncluded, false);
  assert.equal(plan.commentAuditPerRound, 5);
  await assert.rejects(withReportAllowance(id, "instant", async () => ({ title: "sample" })),
    (e: unknown) => e instanceof BusinessError && e.status === 403);
  assert.equal(instantReportsUsed(id), 0);
});

test("an unfinished report holds one slot and an expired worker cannot consume its replacement", async t => {
  const id = "report-reservation";
  createCustomer(id);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let release!: () => void;
  const pending = withReportAllowance(id, "instant", async () => {
    await new Promise<void>(resolve => { release = resolve; });
    return { title: "first" };
  });
  const next = () => withReportAllowance(id, "instant", async () => ({ title: "next" }));
  await assert.rejects(next(), (e: unknown) => e instanceof BusinessError && e.status === 409);
  assert.equal(instantReportsUsed(id), 0);
  t.mock.timers.tick(6 * 60_000);
  assert.deepEqual(await next(), { title: "next", instantReportUsedCount: 1 });
  release();
  await assert.rejects(pending, (e: unknown) => e instanceof BusinessError && e.status === 503);
  assert.equal(instantReportsUsed(id), 1);
  await assert.rejects(next(), (e: unknown) => e instanceof BusinessError && e.status === 403);
});
