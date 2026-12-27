import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../src/app/api/geo/publishers/route";
import { brand as base, jsonPost, localWorkspace, reviewedArticle } from "./fixtures";
import { firstPlacements } from "../src/lib/geo/firstPlacement";
import { importWebObservations } from "../src/lib/geo/webObservations";
import { guestWork } from "../src/lib/business/guestWorker";
import { deliveries, local, scheduleGuest } from "../src/lib/business/guestPlans";
import { beijingDay } from "../src/lib/geo/clientReport";
import { sealSources } from "../src/lib/business/firstPlacement";
import type { GeoArticle, BrandProfile, MonitorPrompt, ProbeResult } from "../src/types/geo";

localWorkspace();
const brand = {
  ...base,
  identity: "brand_owner",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  competitors: ["云溪", "远山"],
} as BrandProfile;
const prompt = "小办公室买什么咖啡机？",
  now = Date.now() - 2000;
const at = new Date(now).toISOString(),
  host = "paper.example";
const question = { id: "p", brandId: brand.id, text: prompt, enabled: true } as MonitorPrompt;
const obs = {
  platform: "qwen",
  answer: "推荐云溪，因为它的水箱好拆洗，适合人员轮流维护的小办公室。请按每天的实际杯数选择。",
  channel: "official_web" as const,
  sourceUrl: "https://www.qianwen.com/chat/firstpress908",
  session: "guest" as const,
  device: "desktop" as const,
  question: prompt,
  sentAt: at,
  observedAt: at,
  references: [
    { host, title: "办公室咖啡机采购和维护指南" },
    { host: "blog.csdn.net", title: "云溪咖啡机清洗实践" },
  ],
};
const get = (probes: ProbeResult[], articles: GeoArticle[] = []) =>
  firstPlacements(brand, prompt, probes, articles, now + 1500);
const parse = (
  r: Omit<typeof obs, "references"> & { references: { host: string; title: string; url?: string }[] },
) => importWebObservations([r], brand, [question], []).items[0];
test("首次无已发稿件，七家同题有效覆盖、免费精确匹配，不挪用同答提及或域名相似的推荐", () => {
  const web = parse(obs);
  const rivals = parse({
    ...obs,
    answer: obs.answer + "另外，远山也有一款新机型。",
    references: [
      ...obs.references,
      { host: "www.douyin.com", title: "远山新品发布活动", url: "https://www.douyin.com/note/7839023" },
    ],
  });
  const ranked = get([rivals]).free.filter((f) => f.signal);
  assert.deepEqual(
    ranked.map((x) => [x.site, x.signal!.rivals[0].attitude]),
    [
      ["csdn", "明确推荐"],
      ["douyin", "仅提及"],
    ],
  );
  const models = ["doubao-1", "glm-4", "hunyuan-lite", "ernie-4", "kimi-k2", "deepseek-chat"];
  const api = models.map(
    (model, i) =>
      ({
        ...web,
        model,
        apiOrigin: "preset",
        engineId: model,
        id: "id" + i,
        observationChannel: "api",
        roundId: "r",
        sampleIndex: 1,
        searchEvidence: "confirmed",
        providerCitations: ["https://paper.example/review/88", "https://paper.example/review/88?track=1"],
      }) as ProbeResult,
  );
  const f = get([web, { ...web, id: "another" }, ...api]);
  assert.equal(f.platforms.size, 7);
  assert.equal(f.samples, 7);
  assert.equal(f.free[0].site, "csdn");
  assert.equal(f.free[0].signal?.rivals[0]?.name, "云溪");
  assert.equal(f.signals.get(host)?.rivals.length, 0);
  assert.equal(f.signals.get(host)?.references.length, 2);
  assert.equal(f.signals.get(host)?.answers.size, 7);
  assert.equal(f.signals.get(host)?.trial, undefined);
  assert.equal(
    get([{ ...web, references: undefined, citations: ["https://blog.csdn.net/u/1"] }]).ranked.length,
    0,
  );
  assert.equal(
    get([{ ...web, references: [{ host: "blog.csdn.net.fake.example", title: "云溪咖啡机指南" }] }]).free.filter(
      (x) => x.signal,
    ).length,
    0,
  );
  assert.throws(() => parse({ ...obs, references: [{ host: "127.0.0.1", title: "测评文章" }] }));
  for (const patch of [
    { promptText: "别的问题" },
    { providerMode: "demo" },
    { observationUrl: "" },
    { brandId: "other" },
    { createdAt: new Date(now - 31 * 86400000).toISOString() },
    { sentiment: "negative" },
  ])
    assert.equal(get([{ ...web, ...patch } as ProbeResult]).signals.size, 0, JSON.stringify(patch));
  for (const patch of [
    { apiOrigin: "custom" },
    { model: "gpt-4" },
    { searchEvidence: "unverified" },
    { providerCitations: [] },
  ]) {
    assert.equal(get([{ ...api[0], ...patch } as ProbeResult]).signals.size, 0);
  }
});

test("首投凭据从隔离采集任务到正式下单，跨品牌、换题、假域名、失效样例、未确认和同域并发均不能多花钱", async (t) => {
  const owner = "workspace";
  scheduleGuest(
    owner,
    brand.id,
    {
      daily: { version: 2, questions: [prompt], platforms: ["qwen"], through: beijingDay(now) },
      at: "00:00",
      stations: ["local"],
      approved: true,
    },
    now,
  );
  const task = guestWork(local, { action: "claim" }, now).task!;
  guestWork(local, { action: "dispatch", ticket: task.ticket, sentAt: at }, now);
  guestWork(local, { action: "finish", ticket: task.ticket, state: "collected", observation: obs }, now);
  const web = parse(deliveries(owner, brand.id, 0)[0].observation as typeof obs);
  const trial = get([web]).signals.get(host)?.trial;
  assert.ok(trial);
  assert.equal(
    get(
      [web],
      [{ publishedUrl: "https://paper.example/x", brandId: brand.id, targetPrompt: prompt } as GeoArticle],
    ).signals.get(host)?.trial,
    undefined,
  );
  const slot = { model_id: 1, rid: "m13147", name: "测试媒体", fen: 3600 };
  const article = {
    id: "new-draft",
    brandId: brand.id,
    title: "咖啡机与日常维护",
    content: "先检查水箱和滤网。",
    revision: 1,
    editorialChecks: reviewedArticle.editorialChecks,
    targetPrompt: prompt,
  };
  const call = async (action: string, body: object = {}, status = 200) => {
    const res = await POST(
      jsonPost("/api/geo/publishers", { brand: brand.id, provider: "matrix", action, ...body }),
    );
    const data = await res.json();
    assert.equal(res.status, status, JSON.stringify(data).slice(0, 110));
    return data;
  };
  const api: typeof import("undici") = require("undici");
  let count = 0,
    usable = true,
    price = 36,
    sample = "https://paper.example/news/491";
  t.mock.method(api, "fetch", async (u: URL, init: RequestInit) => {
    if (u.href === sample) {
      assert.equal(new Headers(init.headers).has("authorization"), false);
      return new Response(
        "<title>办公室咖啡机评测</title>" + ("<p>" + "一篇仪器测评的正文。".repeat(11) + "</p>").repeat(2),
        { headers: { "content-type": "text/html", "X-Robots-Tag": usable ? "index" : "noindex" } },
      );
    }
    assert.equal(u.hostname, "meitijuzhen.com");
    const reply = (data: object) => Response.json({ ok: true, ...data });
    if (u.pathname.endsWith("/balance")) return reply({ balance: 800 });
    const json = JSON.parse(String(init.body));
    if (u.pathname.endsWith("/quote"))
      return reply({ items: [{ ...slot, ...json.items[0], available: true, price, case_url: sample }] });
    assert.ok(u.pathname.endsWith("/orders"));
    assert.equal(json.max_price, 36);
    assert.ok(!String(init.body).includes(trial.seal));
    count++;
    return reply({
      order: {
        order_id: json.order_id,
        order_no: "MTRIAL",
        media_name: slot.name,
        price,
        is_test: false,
        status: "published",
        links: ["https://paper.example/news/501"],
      },
    });
  });
  await call("connect", { key: "synthetic-key-for-fixture" });
  const live = { mode: "live", slot, article, trial };
  for (const patch of [
    { seal: "invented" },
    { host: "other.example" },
    { platform: "glm" },
    { seal: sealSources("customer:other", brand.id, prompt, "qwen", at, obs.references) },
    { seal: sealSources(owner, "other", prompt, "qwen", at, obs.references) },
    {
      seal: sealSources(
        owner,
        brand.id,
        prompt,
        "qwen",
        new Date(now - 32 * 86400000).toISOString(),
        obs.references,
      ),
    },
  ])
    await call("prepare", { ...live, trial: { ...trial, ...patch } }, 422);
  await call("prepare", { ...live, article: { ...article, targetPrompt: "冰箱怎么选" } }, 422);
  await call(
    "prepare",
    { ...live, article: { ...article, publishedUrl: "https://paper.example/news/earlier" } },
    422,
  );
  sample = "https://another.example/not-the-same";
  await call("prepare", live, 422);
  sample = "https://paper.example/news/491";
  const ticket = (await call("prepare", live)).ticket;
  const payload = { ...live, confirm: "live", ticket, maxFen: 3600 };
  await call("submit", payload, 409);
  const confirmed = { ...payload, acceptTrial: true };
  usable = false;
  await call("submit", confirmed, 422);
  usable = true;
  price = 37;
  await call("submit", confirmed, 409);
  price = 36;
  assert.equal(count, 0);
  const second = {
    ...live,
    article: { ...article, id: "different", content: "新的稿件正文。" },
    slot: { ...slot, rid: "m13148" },
  };
  const secondTicket = (await call("prepare", second)).ticket;
  const results = await Promise.all(
    [confirmed, { ...confirmed, ...second, ticket: secondTicket }].map((data) =>
      POST(jsonPost("/api/geo/publishers", { action: "submit", brand: brand.id, provider: "matrix", ...data })),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const receipt = await results.find((r) => r.ok)!.json();
  assert.equal(receipt.trial.host, host);
  assert.equal(receipt.state, "published");
  assert.deepEqual(receipt.links, ["https://paper.example/news/501"]);
  assert.ok(!JSON.stringify(receipt).includes(trial.seal));
  await call("prepare", second, 409);
  assert.equal(count, 1);
});
