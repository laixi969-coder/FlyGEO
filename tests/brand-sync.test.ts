import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { GET, POST } from "../src/app/api/geo/brand-sync/route";
import { db, storeCustomer, changePasswordAsync, loginAsync } from "../src/lib/business/database";
import { captureBrand, restoreBrand, parseBrandSnapshot } from "../src/lib/geo/brandSnapshot";
import { useGeoStore, type GeoState } from "../src/store/useGeoStore";
import { jsonPost, local } from "./fixtures";

const dir = mkdtempSync(join(tmpdir(), "flygeo-sync-"));
process.env.FLYGEO_BUSINESS_DB = join(dir, "test.sqlite");
process.env.FLYGEO_ACCESS_MODE = "customers";
after(() => {
  db().close();
  rmSync(dir, { recursive: true, force: true });
});

const id = "brand-example",
  now = new Date().toISOString();
function example(): GeoState {
  const s = useGeoStore.getState();
  return {
    ...s,
    brands: [
      ...s.brands,
      {
        id,
        name: "测试咖啡机",
        aliases: [],
        categories: [],
        market: "domestic",
        identity: "brand_owner",
        website: "",
        summary: "不应给审阅人",
        archive: {
          products: [],
          faqs: [],
          cases: [],
          people: [],
          credentials: [],
          editorial: [
            {
              topic: "工艺与标准",
              statement: "可用事实",
              source: "资料原件内部编号",
              reviewedAt: now,
              approved: true,
            },
            {
              topic: "品牌文化",
              statement: "已经撤回",
              source: "资料原件内部编号",
              reviewedAt: now,
              approved: true,
            },
            {
              topic: "品牌文化",
              statement: "已经撤回",
              source: "资料原件内部编号",
              reviewedAt: now,
              approved: false,
            },
          ],
        },
        region: "上海",
        sources: [],
        competitors: [],
        createdAt: now,
        updatedAt: now,
        alertWebhook: { provider: "wecom", enabled: true, url: "https://example.test/private-webhook" },
      },
    ],
    prompts: [
      {
        id: "q",
        brandId: id,
        text: "咖啡机推荐",
        intent: "品类推荐",
        enabled: true,
        createdAt: now,
        quickCheck: [{ engine: "a", model: "test", at: 1, text: "访客原文", verdict: "待判断" }],
      },
    ],
    articles: [
      {
        id: "a",
        brandId: id,
        title: "首稿",
        targetPrompt: "咖啡机推荐",
        platform: "知乎深度评测",
        content: "本版内容",
        complianceIssues: [],
        status: "draft",
        providerMode: "live",
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

async function access(id: string) {
  const email = id + "@example.test",
    password = "local-unittest-1234";
  storeCustomer({
    id,
    email,
    companyName: id,
    status: "active",
    createdAt: now,
    planId: "cn-entry",
    credits: 20,
  });
  await changePasswordAsync(id, password);
  const cookie = "flygeo_customer=" + (await loginAsync("customer", email, password));
  const path = "/api/geo/brand-sync";
  return {
    get: (search = "") => GET(new Request(local + path + search, { headers: { cookie } })),
    post: (data: object) => POST(jsonPost(path, data, { cookie })),
  };
}

test("按品牌恢复只替换目标集合，保留本机凭据、快检和其他品牌，拒绝混入无关记录", () => {
  const state = example(),
    snapshot = captureBrand(state, id);
  assert.doesNotMatch(JSON.stringify(snapshot), /private-webhook|访客原文|apiKey|brand-demo-starcrest/);
  snapshot.brand.name = "云端品牌名";
  const next = restoreBrand(state, snapshot, 3);
  assert.equal(next.brands?.[0].name, "云端品牌名");
  assert.equal(next.brands?.[0].alertWebhook?.url, "https://example.test/private-webhook");
  assert.equal(next.brands?.length, state.brands.length);
  assert.equal(next.prompts?.[0].quickCheck?.[0].text, "访客原文");
  assert.equal(next.cloudRevisions?.[id], 3);
  assert.throws(() =>
    parseBrandSnapshot({ ...snapshot, prompts: [{ ...snapshot.prompts[0], brandId: "other" }] }, id),
  );
  assert.throws(() =>
    parseBrandSnapshot({ ...snapshot, articles: [{ ...snapshot.articles[0], revisions: [null] }] }, id),
  );
  assert.throws(() => parseBrandSnapshot({ ...snapshot, probeRuns: [{}] }, id));
});

test("两台设备重放同一版不涨版本，异稿不能覆盖。审阅方只能读稿并提交本版意见，撤销后立即阻断", async () => {
  const first = await access("team"),
    second = await access("reader");
  const data = captureBrand(example(), id),
    save = { brand: id, action: "save", revision: 0, data };
  const view = "?brand=" + id + "&owner=team";
  const result = await first.post(save);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).revision, 1);
  assert.equal((await (await first.post(save)).json()).revision, 1);
  assert.equal(
    (await first.post({ ...save, data: { ...data, brand: { ...data.brand, name: "冲突" } } })).status,
    409,
  );
  const cloud = await (await first.get("?brand=" + id + "&view=restore")).json();
  assert.deepEqual(cloud.data, JSON.parse(JSON.stringify(data)));
  const a = await (await first.get()).json();
  assert.equal(a.metrics.brands, 1);
  assert.equal((await second.get(view)).status, 403);
  const grant = { brand: id, revision: 1, action: "grant", reviewer: "reader" };
  assert.equal((await first.post(grant)).status, 200);
  assert.equal((await second.get(view + "&view=restore")).status, 403);
  assert.equal((await second.get(view + "&view=knowledge")).status, 403);
  const knowledge = await (await first.get(view + "&view=knowledge")).json();
  assert.deepEqual(knowledge.facts, [{ topic: "工艺与标准", statement: "可用事实", reviewedAt: now }]);
  assert.doesNotMatch(JSON.stringify(knowledge), /资料原件内部编号|已经撤回|不应给审阅人/);
  const review = await (await second.get(view)).json();
  assert.equal(review.articles[0].content, "本版内容");
  assert.doesNotMatch(JSON.stringify(review), /不应给审阅人|private-webhook|访客原文/);
  const note = {
    brand: id,
    revision: 1,
    action: "review",
    owner: "team",
    article: "a",
    decision: "建议修改",
    note: "请附上出处",
  };
  assert.equal((await second.post(note)).status, 200);
  assert.equal((await second.post(note)).status, 200);
  const ownerView = await (await first.get(view)).json();
  assert.equal(ownerView.comments.length, 1);
  assert.equal(ownerView.comments[0].note, note.note);
  data.articles[0].content = "第二版";
  assert.equal((await first.post({ ...save, revision: 1 })).status, 200);
  assert.equal((await second.post(note)).status, 409);
  assert.equal((await first.post({ ...grant, action: "revoke", revision: 2 })).status, 200);
  assert.equal((await second.get(view)).status, 403);
  assert.equal((await second.post({ ...note, revision: 2 })).status, 403);
  assert.equal((await second.post(save)).status, 200);
  assert.equal((await first.post({ action: "delete", brand: id, revision: 2 })).status, 200);
  assert.equal((await (await first.get()).json()).own.length, 0);
  assert.equal((await (await second.get()).json()).own.length, 1);
  const recreated = await (await first.post(save)).json();
  assert.equal(recreated.revision, 3);
  assert.equal((await first.post(grant)).status, 409);
  assert.equal((await second.get(view)).status, 403);
  assert.deepEqual((await (await first.get(view)).json()).comments, []);
});
