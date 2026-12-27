import { clearUnusedPreset, DEFAULT_DISTRIBUTION_GATEWAYS } from "../src/data/gatewayTemplates";
import { dispatchToGateway } from "../src/lib/geo/gatewayDispatcher";
import { test } from "node:test";
import assert from "node:assert/strict";
import { jsonPost, localWorkspace, reviewedArticle, brand } from "./fixtures";
import { POST } from "../src/app/api/geo/publishers/route";
import { db } from "../src/lib/business/database";
import { publisherAction, pollNextPublication } from "../src/lib/business/publishers";
import { DEMO_BRAND_ID } from "../src/lib/geo/measurements";
import { enterpriseReview } from "../src/lib/geo/enterpriseReview";
import type { BrandProfile, MediaOrder } from "../src/types/geo";

localWorkspace();
const transport: typeof import("undici") = require("undici");
const key = "synthetic-key-for-fixture";
const article = {
  brandId: brand.id,
  id: "a",
  targetPrompt: "办公室怎么选咖啡机？",
  title: "选择咖啡机",
  content: "## 清洁\n先检查水箱。",
  revision: 1,
  editorialChecks: reviewedArticle.editorialChecks,
};
const slot = { model_id: 1, rid: "001m42", name: "模拟期刊", fen: 3035 };
const path = "/api/geo/publishers";
const post = (action: string, input: object = {}) =>
  POST(jsonPost(path, { brand: brand.id, provider: "matrix", action, ...input }));
async function ok(action: string, input: object = {}) {
  const r = await post(action, input);
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body).slice(0, 180));
  assert.ok(!JSON.stringify(body).includes(key));
  return body;
}
const impact = {
  title: "选择咖啡机的清洁方案",
  brandId: brand.id,
  prompt: article.targetPrompt,
  channel: slot.name,
  articleId: "p",
  engine: "对照引擎",
  url: "https://journal.example/p/110",
  rounds: [0, 1, 2].map((i) => ({
    id: "impact-" + i,
    n: 3,
    at: Date.now() - (3 - i) * 172800000,
    cited: i,
    recommended: i,
  })),
};
const live = { article, slot, mode: "live", impact, brandName: brand.name };
const submit = (ticket: string) => ({ ...live, ticket, confirm: "live", maxFen: slot.fen });
test("按账号和品牌隔离、只存密文，过期、改价、改稿、重复确认均不再扣款，超时按原单取回", async (t) => {
  let price = 30.35,
    credit = 100,
    charges = 0,
    ref = "",
    example = false;
  const media = {
    model_id: 1,
    rid: slot.rid,
    name: slot.name,
    case_url: "https://journal.example/p/999",
    available: true,
  };
  t.mock.method(transport, "fetch", async (url: URL, init: RequestInit) => {
    if (url.href === impact.url) {
      assert.equal(new Headers(init.headers).get("authorization"), null);
      return new Response(
        "<title>" +
          impact.title +
          "</title>" +
          ("<p>合成品牌的清洁方法，" + "清洁水箱。".repeat(20) + "</p>").repeat(2),
        { headers: { "content-type": "text/html" } },
      );
    }
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + key);
    assert.equal(url.origin, "https://meitijuzhen.com");
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const reply = (data: object) => Response.json({ ok: true, ...data });
    if (url.pathname.endsWith("/balance")) return reply({ balance: credit });
    if (url.pathname.endsWith("/media")) {
      assert.equal(url.searchParams.get("geo"), "1");
      assert.equal(url.searchParams.get("price_max"), "40");
      return reply({
        items: [
          { ...media, price },
          { ...media, model_id: 13, price },
        ],
        total: 2,
      });
    }
    if (url.pathname.endsWith("/quote")) {
      assert.deepEqual(body.items, [{ model_id: 1, rid: slot.rid }]);
      return reply({ items: [{ ...media, price }] });
    }
    if (url.pathname.endsWith("/orders")) {
      charges++;
      ref = body.order_id;
      assert.equal(body.is_test, false);
      assert.equal(body.max_price, 30.35);
      assert.deepEqual(Object.keys(body).sort(), [
        "content_html",
        "is_test",
        "max_price",
        "model_id",
        "order_id",
        "rid",
        "title",
      ]);
      throw Error("lost response");
    }
    assert.ok(url.pathname.endsWith("/orders/" + ref));
    return reply({
      order: {
        order_id: ref,
        order_no: "MJ332",
        media_name: slot.name,
        status: "published",
        price,
        is_test: example,
        links: [
          "https://example.com/meitijuzhen-test/1",
          "http://127.0.0.1/secret",
          "https://journal.example/p/123",
          "https://journal.example/p/123",
        ],
      },
    });
  });
  assert.equal((await post("connect", { brand: DEMO_BRAND_ID, key })).status, 403);
  await ok("connect", { key });
  assert.deepEqual(await ok("home", { brand: "different" }), {
    polling: process.env.FLYGEO_PUBLISHER_POLLING !== "0",
    accounts: [],
    orders: [],
  });
  assert.deepEqual(await publisherAction("another", { action: "home", brand: brand.id }, () => {}), {
    polling: process.env.FLYGEO_PUBLISHER_POLLING !== "0",
    accounts: [],
    orders: [],
  });
  const stored = String(
    db().prepare("SELECT secret FROM publisher_accounts WHERE provider='matrix'").get()?.secret,
  );
  assert.ok(stored.startsWith("enc:v1:") && !stored.includes(key));
  assert.equal((await ok("search", { max: "40" })).items.length, 1);
  assert.equal((await post("prepare", { ...live, article: { ...article, revision: 2 } })).status, 422);
  const preview = await ok("prepare", live);
  assert.match(preview.html, /<h2>清洁/);
  const request = submit(preview.ticket);
  for (const change of [
    undefined,
    { ...impact, brandId: "other" },
    { ...impact, channel: "其他媒体" },
    { ...impact, url: "https://another.example/x" },
    { ...impact, rounds: [impact.rounds[0], impact.rounds[2], impact.rounds[2]] },
    { ...impact, rounds: impact.rounds.map((r) => ({ ...r, cited: 0 })) },
  ]) {
    assert.equal((await post("submit", { ...request, impact: change })).status, 422);
  }
  for (const patch of [{ confirm: "test" }, { maxFen: 0 }, { article: { ...article, content: "已变化。" } }]) {
    assert.equal((await post("submit", { ...request, ...patch })).status, 409);
  }
  price = 31;
  assert.equal((await post("submit", request)).status, 409);
  price = 30.35;
  credit = 0;
  assert.equal((await post("submit", request)).status, 422);
  credit = 100;
  db().prepare("UPDATE publisher_quotes SET expires=0").run();
  assert.equal((await post("submit", request)).status, 409);
  const stale = await ok("prepare", live);
  await ok("connect", { key });
  assert.equal((await post("submit", submit(stale.ticket))).status, 409);
  assert.equal(charges, 0);
  const current = submit((await ok("prepare", live)).ticket);
  const both = await Promise.all([post("submit", current), post("submit", current)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.ok(ref);
  assert.equal(charges, 1);
  assert.equal((await ok("home")).orders[0].state, "unknown");
  example = true;
  assert.equal((await post("refresh", { id: ref })).status, 502);
  example = false;
  const due = Date.now() + 125000;
  assert.equal(await pollNextPublication(false, due), false);
  assert.deepEqual((await Promise.all([pollNextPublication(true, due), pollNextPublication(true, due)])).sort(), [
    false,
    true,
  ]);
  assert.equal(await pollNextPublication(true, due + 600000), false);
  const o = (await ok("home")).orders[0];
  assert.equal(o.state, "published");
  assert.deepEqual(o.links, ["https://journal.example/p/123"]);
  assert.equal((await post("prepare", live)).status, 409);
  assert.equal(charges, 1);
  await ok("forget");
  assert.equal((await ok("home")).accounts.length, 0);
  assert.equal((await ok("home")).orders.length, 1);
});
test("公众号只用所选永久封面，提交不等于发布，拒绝串号或非微信回链", async (t) => {
  const provider = "wechat",
    user = "wx1234567890abcdef";
  let task = "134",
    link = "https://mp.weixin.qq.com/s/abc",
    writes = 0;
  t.mock.method(transport, "fetch", async (url: URL, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.pathname.endsWith("/stable_token")) {
      assert.deepEqual(body, { grant_type: "client_credential", appid: user, secret: key, force_refresh: false });
      return Response.json({ access_token: "stub" });
    }
    assert.equal(url.searchParams.get("access_token"), "stub");
    if (url.pathname.endsWith("/batchget_material"))
      return Response.json({ item: [{ media_id: "cover-1", name: "图" }], total_count: 1 });
    if (url.pathname.endsWith("/draft/add")) {
      writes++;
      assert.equal(body.articles[0].thumb_media_id, "cover-1");
      return Response.json({ media_id: "wx-draft" });
    }
    if (url.pathname.endsWith("/freepublish/submit")) {
      assert.equal(body.media_id, "wx-draft");
      return Response.json({ errcode: 0, publish_id: 134 });
    }
    assert.equal(url.pathname, "/cgi-bin/freepublish/get");
    return Response.json({
      publish_id: task,
      publish_status: 0,
      article_detail: { item: [{ article_url: link }] },
    });
  });
  await ok("connect", { provider, key, user });
  assert.equal((await ok("covers", { provider, page: 1 })).items[0].id, "cover-1");
  const payload = { provider, mode: "live", article, cover: "cover-1" };
  assert.equal(
    (await post("prepare", { ...payload, article: { ...article, title: "中".repeat(33) } })).status,
    422,
  );
  const { ticket } = await ok("prepare", payload);
  const params = { ...payload, ticket, maxFen: 0, confirm: "live" };
  assert.equal((await post("submit", { ...params, cover: "other" })).status, 409);
  const order = await ok("submit", params);
  assert.equal(writes, 1);
  assert.equal(order.state, "submitted");
  assert.deepEqual(order.links, []);
  const refresh = { provider, id: order.id };
  task = "135";
  assert.equal((await post("refresh", refresh)).status, 502);
  task = "134";
  link = "https://mp.weixin.qq.com.example/s/not-wx";
  assert.equal((await post("refresh", refresh)).status, 502);
  link = "https://mp.weixin.qq.com/s/abc";
  assert.deepEqual((await ok("refresh", refresh)).links, [link]);
});
for (const provider of ["wordpress", "ghost"]) {
  test(provider + " 读权限验证、草稿带链接不计发布、拒绝伪成功、写请求不自动重试", async (t) => {
    const wp = provider === "wordpress",
      site = "https://articles.example/blog";
    let valid = false,
      writes = 0;
    t.mock.method(transport, "fetch", async (url: URL, init: RequestInit) => {
      if (!init.body) {
        assert.equal(url.pathname, wp ? "/blog/wp-json/wp/v2/users/me" : "/blog/ghost/api/admin/posts/");
        if (!valid) return new Response("<html>OK</html>");
        return Response.json(wp ? { id: 1 } : { posts: [] });
      }
      writes++;
      const data = JSON.parse(String(init.body));
      const item = wp ? data : data.posts[0];
      if (item.status !== "draft") return new Response("timeout", { status: 504 });
      return Response.json(
        wp
          ? { id: 26, status: "draft", link: site + "/p/26" }
          : { posts: [{ id: "26", url: site + "/p/26", status: "draft" }] },
      );
    });
    const config = { provider, user: "fixture", key: wp ? key : "abc:" + "ab".repeat(32), site };
    assert.equal((await post("connect", { ...config, site: "https://127.0.0.1" })).status, 400);
    assert.equal((await post("connect", config)).status, 422);
    valid = true;
    await ok("connect", config);
    for (const mode of ["draft", "live"]) {
      const payload = { provider, mode, article };
      const { ticket } = await ok("prepare", payload);
      const o = await ok("submit", { ...payload, ticket, confirm: mode, maxFen: 0 });
      assert.equal(o.state, mode === "draft" ? "draft" : "unknown");
      assert.deepEqual(o.links, []);
    }
    assert.equal(writes, 2);
  });
}
test("月报仅纳入本品牌正式回执，按页面去重，发文不直接计为引用", () => {
  const o = {
    brandId: brand.id,
    articleTitle: article.title,
    status: "published",
    providerReceipt: {
      links: ["https://press.example/1", "https://press.example/1?utm_source=fixture", "https://press.example/2"],
      recordedAt: "2026-10-12T02:10:00Z",
    },
  } as MediaOrder;
  const review = enterpriseReview(
    {
      brand: {
        ...brand,
        market: "domestic",
        identity: "brand_owner",
        createdAt: "2026-09-10",
        updatedAt: "2026-10-10",
      } satisfies BrandProfile,
      articles: [],
      prompts: [],
      probes: [],
      mediaOrders: [
        o,
        {
          ...o,
          status: "submitted",
          providerReceipt: { ...o.providerReceipt!, links: ["https://press.example/3"] },
        },
        { ...o, brandId: "other", providerReceipt: { ...o.providerReceipt!, links: ["https://press.example/4"] } },
      ],
    },
    {
      month: "2026-10",
      quarter: false,
      platforms: ["doubao"],
      surface: "api",
      now: Date.parse("2026-10-24T01:00:00Z"),
    },
  );
  assert.equal(review.pages.length, 2);
  assert.ok(review.pages.every((p) => !p.confirmed));
});

test("旧参考模板只清理未使用的预填地址，HTTP 200 的失败、测试或草稿链接不作为出稿", async (t) => {
  const g = { ...DEFAULT_DISTRIBUTION_GATEWAYS[0], endpointUrl: "https://api.meijiehezi.com/v1/order/submit" };
  assert.equal(clearUnusedPreset(g).endpointUrl, "");
  for (const saved of [
    { ...g, apiKey: key },
    { ...g, enabled: true },
    { ...g, endpointUrl: "https://publisher.example/orders" },
  ])
    assert.deepEqual(clearUnusedPreset(saved), saved);
  const gateway = {
    ...g,
    preset: "custom_webhook" as const,
    endpointUrl: "https://publisher.example/orders",
    enabled: true,
  };
  let upstream = {};
  t.mock.method(transport, "fetch", async () => Response.json(upstream));
  const payload = {
    title: article.title,
    content: article.content,
    brandName: "",
    platform: "",
    channelName: "",
    channelId: "",
  };
  for (const result of [
    { status: "failed" },
    { success: false },
    { status: "draft" },
    { is_test: true },
    { status: "pending" },
  ]) {
    upstream = { ...result, orderId: "demo", publishedUrl: "https://press.example/false" };
    const receipt = await dispatchToGateway({ gateway, kind: "media", mediaPayload: payload });
    assert.equal(receipt.publishedUrl, undefined);
    if (result.status === "failed" || result.success === false) assert.equal(receipt.ok, false);
  }
});
