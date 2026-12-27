import { test } from "node:test";
import assert from "node:assert/strict";
import { extractRawText } from "mammoth";
import { SaxesParser } from "saxes";
import { jsonPost, localWorkspace, brand, reviewedArticle } from "./fixtures";
import { POST } from "../src/app/api/geo/publishers/route";
import { pressImpacts, outletImpact, topicHosts } from "../src/lib/geo/pressImpact";
import { articleDocx, toutiaoRss } from "../src/lib/geo/pressFiles";
import type { GeoArticle, MediaOrder, ProbeResult } from "../src/types/geo";
import snapshot from "../src/data/pressSnapshot.json";
import { pressSites } from "../src/data/press";
localWorkspace();
const now = Date.now();
const at = (days: number) => new Date(now - days * 86400000).toISOString();
const url = "https://press.example/p/311",
  prompt = "会议室咖啡机怎么选？",
  name = "行业日报";
const old = {
  id: "ref",
  brandId: brand.id,
  title: "咖啡机清洁与维护",
  content: "## 清洁\n先检查水箱。",
  targetPrompt: prompt,
  revision: 1,
  publishedUrl: url,
  providerMode: "live",
  linkRecordedAt: at(6),
  status: "published",
  editorialChecks: reviewedArticle.editorialChecks,
} as GeoArticle;
const receipt: MediaOrder = {
  id: "m",
  channelId: "m1",
  platform: "官方",
  priceYuan: 50,
  articleTitle: old.title,
  createdAt: at(6),
  brandId: brand.id,
  channelName: name,
  articleId: old.id,
  articleRevision: 1,
  articleSnapshot: old,
  publishedUrl: url,
  status: "published",
};
const probes = [8, 4, 1].flatMap((days, i) =>
  [1, 2, 3].map(
    (j) =>
      ({
        brandId: brand.id,
        id: i + "-" + j,
        roundId: "r" + i,
        promptText: prompt,
        promptProtocol: "p",
        engineId: "engine",
        engineName: "实测接口",
        model: "model",
        retrievalMode: "web",
        sampleIndex: j,
        plannedPerPrompt: 3,
        searchEvidence: "confirmed",
        apiOrigin: "preset",
        providerMode: "live",
        observationChannel: "api",
        createdAt: at(days),
        mentioned: j <= i,
        recommendation: j <= i ? "明确推荐" : "未提及",
        sentiment: "neutral",
        answerText: "合成回归样本" + j,
        citations: [url],
        providerCitations: j <= i ? [url + "?utm_source=trace"] : [],
      }) as unknown as ProbeResult,
  ),
);
const compute = (ps = probes, a = old, o = receipt, t = now) => pressImpacts(brand.id, [a], ps, [o], t);
const [impact] = compute();
test("同题同页持续引用且获荐提升才可复投，拒绝同域、品牌错配、过期、失败、重复和负面样本", () => {
  assert.deepEqual(
    impact.rounds.map((r) => [r.cited, r.recommended, r.n]),
    [
      [0, 0, 3],
      [1, 1, 3],
      [2, 2, 3],
    ],
  );
  assert.equal(outletImpact([impact], prompt, name, url + "1"), impact);
  assert.ok(!outletImpact([impact], prompt, "同域自媒体", url + "1"));
  assert.ok(!outletImpact([impact], "其他题", name, url));
  assert.ok(!outletImpact([impact], prompt, name, "https://sub.press.example/p/3"));
  assert.ok(!outletImpact(compute(probes, old, { ...receipt, articleRevision: 2 }), prompt, name, url + "1"));
  assert.equal(topicHosts(brand.id, prompt, probes).get("press.example")?.size, 1);
  assert.equal(compute(probes.slice(0, 6)).length, 0);
  assert.equal(compute(probes.slice(0, 8)).length, 0);
  assert.equal(compute(probes, old, receipt, now + 31 * 86400000).length, 0);
  assert.equal(compute(probes, { ...old, brandId: "unrelated" }).length, 0);
  assert.equal(compute(probes, { ...old, publishedUrl: url + "?edition=2" }).length, 0);
  for (const change of [
    { providerCitations: [url + "1"] },
    { providerCitations: [] },
    { brandId: "other" },
    { searchEvidence: "unverified" },
    { observationChannel: "official_web" },
    { apiOrigin: "custom" },
    { providerMode: "demo" },
    { model: "v2" },
    { sentiment: "negative" },
    { recommendation: "提及" },
    { mentioned: false },
    { humanReview: { verdict: "absent" } },
    { promptText: "其他题" },
    { id: "0-2" },
    { createdAt: at(1) },
  ]) {
    const ps = [...probes];
    ps[3] = { ...ps[3], ...change } as ProbeResult;
    assert.equal(compute(ps).length, 0, JSON.stringify(change));
  }
  const prior = probes.map((p, i) => (i === 0 ? { ...p, providerCitations: [url] } : p));
  assert.equal(compute(prior).length, 0);
  const flat = probes.map((p) => ({ ...p, mentioned: true, recommendation: "明确推荐" as const }));
  assert.equal(compute(flat).length, 0);
});
test("七个公开目录仅提供刊位和链接，不能把联系方式或报价算作复投依据", () => {
  for (const site of Object.keys(pressSites)) {
    const rows = snapshot.items.filter((r) => r.site === site && r.readable);
    assert.ok(rows.length);
    for (const row of rows) {
      assert.doesNotMatch(new URL(row.sample!).pathname, /\/contact\.|\/login/i);
      assert.equal(outletImpact([], prompt, row.name, row.sample), undefined);
    }
  }
});
test("Word 和头条 RSS 只含公开稿，不接受异站、未来时间或原文 URL 跟踪参数", async () => {
  const a = {
    ...old,
    title: "<咖啡> & 水箱 ]]> 对照",
    content: "## 清洁\n检查水箱 & 滤网。",
    claimEvidence: [{ quote: "资料库专用" }],
  };
  const text = await extractRawText({ buffer: Buffer.from(articleDocx(a)) });
  assert.match(text.value, /检查水箱 & 滤网。/);
  assert.doesNotMatch(text.value, /资料库|## /);
  const site = { name: "测试 & 说明", website: "https://press.example" };
  const xml = toutiaoRss(site, a, at(1));
  new SaxesParser().write(xml).close();
  assert.doesNotMatch(xml, /资料库/);
  assert.throws(() => toutiaoRss(site, a, at(-1)));
  for (const publishedUrl of [url + "?id=private", "https://different.example/p", "https://press.example/"]) {
    assert.throws(() => toutiaoRss(site, { ...a, publishedUrl }, at(1)));
  }
});
test("独角兽校验品牌、复价、授权和 DOCX，超时不重发，查单只接受同一订单的发布链接", async (t) => {
  const api = "/api/geo/publishers",
    key = "synthetic-private-key",
    remoteBrand = "af3e1111-1111-1111-1111-111111111111";
  const call = async (action: string, input: object = {}, status = 200) => {
    const res = await POST(jsonPost(api, { brand: brand.id, provider: "unicorn", action, ...input }));
    const body = await res.json();
    assert.equal(res.status, status, JSON.stringify(body).slice(0, 130));
    assert.ok(!JSON.stringify(body).includes(key));
    return body;
  };
  let posts = 0,
    price = 5600,
    wrong = true,
    blocked = false;
  const article = {
    id: "other",
    brandId: brand.id,
    targetPrompt: prompt,
    title: old.title,
    content: old.content,
    revision: 1,
    editorialChecks: old.editorialChecks,
  };
  const transport: typeof import("undici") = require("undici");
  t.mock.method(transport, "fetch", async (u: URL, init: RequestInit) => {
    if (u.href === url) {
      assert.equal(new Headers(init.headers).get("x-api-key"), null);
      return new Response(
        "<title>" + old.title + "</title>" + ("<p>合成品牌产品，" + "清洁水箱。".repeat(21) + "</p>").repeat(2),
        { headers: { "content-type": "text/html", "x-robots-tag": blocked ? "noindex" : "index" } },
      );
    }
    assert.equal(u.origin, "https://geo.yueyuezi.com");
    const h = new Headers(init.headers);
    assert.equal(h.get("x-api-key"), key);
    assert.equal(h.get("x-active-workspace"), "abcdefgh");
    const reply = (data: unknown) => Response.json({ data });
    if (u.pathname.endsWith("/account/balance")) return reply({ balance_cents: 10000 });
    if (u.pathname.endsWith("/" + remoteBrand + "/citations")) {
      assert.equal(u.searchParams.get("days"), "30");
      const lead = { source_url: url, keyword: "设备选购", platform: "qwen", cite_count: 2 };
      return reply([
        lead,
        { ...lead, cite_count: 4 },
        { ...lead, source_url: "https://127.0.0.1/x" },
        { ...lead, cite_count: -1 },
      ]);
    }
    if (u.pathname.endsWith("/brands")) return reply([{ id: remoteBrand, name: brand.name, is_active: true }]);
    if (u.pathname.endsWith("/press/media"))
      return reply({
        resources: [{ id: "rsc_1", name, case_link: url + "2", unit_price_cents: price, media_type: "website" }],
        total: 1,
        page_no: 1,
        page_size: 20,
      });
    if (init.method === "POST") {
      posts++;
      if (posts > 1) throw Error("lost receipt");
      const form = init.body as FormData;
      assert.deepEqual([...form.keys()].sort(), ["brand_id", "file", "resources", "title"]);
      assert.equal(form.get("brand_id"), remoteBrand);
      assert.deepEqual(JSON.parse(String(form.get("resources"))), [{ id: "rsc_1", name, media_type: "website" }]);
      const file = form.get("file") as File;
      const text = await extractRawText({ buffer: Buffer.from(await file.arrayBuffer()) });
      assert.match(text.value, /先检查水箱。/);
      assert.doesNotMatch(text.value, /editorialChecks|会议室/);
    }
    return reply({
      order_no: "UPRS1234",
      currency: "CNY",
      title: article.title,
      amount_cents: 5800,
      order_status: "paid",
      publishing_items: [
        {
          resource_id: "rsc_1",
          media_name: init.method === "GET" && wrong ? "其他媒体" : name,
          media_type: "website",
          price_cents: 5800,
          publish_status: init.method === "POST" ? "pending" : "published",
          published_url: url + "3",
        },
      ],
    });
  });
  await call("connect", { key, workspace: "abcdefgh" });
  await call("citations", { remoteBrand: "other" }, 409);
  assert.deepEqual(await call("citations", { remoteBrand }), [
    { url, keyword: "设备选购", platform: "qwen", count: 4 },
  ]);
  const slot = (await call("search")).items[0];
  const live = { slot, mode: "live", remoteBrand, article, impact, brandName: brand.name };
  await call("prepare", { ...live, mode: "test" }, 400);
  await call("prepare", { ...live, remoteBrand: "other" }, 409);
  await call("prepare", { ...live, brandName: "其他品牌" }, 422);
  await call("prepare", { ...live, impact: { ...impact, title: "已被替换" } }, 422);
  const preview = await call("prepare", live);
  const confirm = { ...live, ticket: preview.ticket, confirm: "live", maxFen: 5600 };
  await call("submit", confirm, 409);
  blocked = true;
  await call("submit", { ...confirm, acceptSettlement: true }, 422);
  blocked = false;
  price = 5800;
  await call("submit", { ...confirm, acceptSettlement: true }, 409);
  price = 5600;
  assert.equal(posts, 0);
  const order = await call("submit", { ...confirm, acceptSettlement: true });
  assert.equal(order.state, "submitted");
  assert.equal(order.chargedFen, 5800);
  assert.match(order.note, /成交价/);
  await call("submit", { ...confirm, acceptSettlement: true }, 409);
  await call("refresh", { id: order.id }, 502);
  wrong = false;
  assert.deepEqual((await call("refresh", { id: order.id })).links, [url + "3"]);
  const retry = { ...live, article: { ...article, content: "检查滤网。" } };
  const submission = {
    ...retry,
    ticket: (await call("prepare", retry)).ticket,
    maxFen: 5600,
    confirm: "live",
    acceptSettlement: true,
  };
  assert.equal((await call("submit", submission)).state, "unknown");
  await call("submit", submission, 409);
  assert.equal(posts, 2);
});
