import assert from "node:assert/strict";
import { test } from "node:test";
import data from "../docs/flygeo/acceptance.json";
import { diagnoseQuestions, journey, tracePages, unansweredVoices } from "../src/lib/geo/opportunities";
import {
  comparisonIssue,
  verifyArticle,
  checkpoints,
  confirmedCitation,
  pageKey,
} from "../src/lib/geo/verification";
import { getBrandMeasurements } from "../src/lib/geo/measurements";
import type { BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "../src/types/geo";

const brand = data.brand as BrandProfile;
const prompts = data.prompts as MonitorPrompt[];
const rows = getBrandMeasurements(data.probes as ProbeResult[], brand.id);
const article = {
  brandId: brand.id,
  targetPrompt: prompts[0].text,
  publishedUrl: "https://news.example/a",
  linkRecordedAt: "2026-11-02T10:00:00Z",
} as GeoArticle;
const previous: ProbeResult = {
  ...rows[0],
  protocolHash: "full",
  promptProtocol: "q1",
  plannedSamples: 1,
  plannedPerPrompt: 1,
  mentioned: true,
  answerText: "5. 推荐青岚。",
  recommendation: "明确推荐",
  rank: 5,
  searchEvidence: "confirmed",
};
const current: ProbeResult = {
  ...rows[1],
  protocolHash: "subset",
  promptProtocol: "q1",
  plannedSamples: 1,
  plannedPerPrompt: 1,
  rank: 2,
};
const verify = (url: string, provider = true) =>
  verifyArticle(
    article,
    [previous],
    [
      {
        ...current,
        citations: [url],
        providerCitations: provider ? [url] : [],
      },
    ],
  );

test("page identity keeps different paths, hostnames, schemes, article ids and app routes distinct", () => {
  assert.equal(pageKey("https://news.example/a?utm_source=qa#section"), article.publishedUrl);
  assert.equal(pageKey("https://news.example/a?b=1&a=4"), pageKey("https://news.example/a?a=4&b=1"));
  assert.equal(pageKey("javascript:alert(1)"), undefined);
  assert.equal(pageKey("https://user@news.example/a"), undefined);
  for (const raw of [
    "https://news.example/b",
    "https://news.example/a?id=1",
    "https://news.example/a#/other",
    "http://news.example/a",
  ])
    assert.equal(verify(raw).evidence?.kind, "domain");
  for (const raw of [
    "https://other.example/?page=news.example/a",
    "https://news.example.invalid/a",
    "https://other.example/news.example/a",
  ])
    assert.equal(verify(raw).evidence?.kind, "none");
});

test("only provider-confirmed same page counts as citation. Link, ranking improvement and legacy flags remain independent", () => {
  const same = verify("https://news.example/a?utm_medium=social");
  assert.equal(same.evidence?.kind, "provider");
  assert.equal(confirmedCitation({ ...article, verification: same }), true);
  assert.equal(
    confirmedCitation({ ...article, verification: { ...same, evidence: undefined }, status: "indexed" }),
    false,
  );
  assert.equal(
    confirmedCitation({ ...article, publishedUrl: "https://news.example/b", verification: same }),
    false,
  );
  const printed = verify(article.publishedUrl!, false);
  assert.equal(printed.evidence?.kind, "link");
  assert.equal(printed.verdict, "rank_up");
  assert.equal(printed.beforeRank, 5);
  assert.equal(printed.afterRank, 2);
  assert.equal(printed.urlCited, false);
  assert.equal(verifyArticle({ ...article, publishedUrl: "" }, [], [current]).evidence?.kind, "preview");
  assert.throws(() => verifyArticle(article, [], [{ ...current, brandId: "other" }]));
});

test("comparison rejects partial, mixed or changed sample sets even at equal size", () => {
  const after = { ...current, protocolHash: "full" };
  assert.equal(comparisonIssue([previous], [after]), "");
  for (const patch of [
    { promptText: "另一题" },
    { model: "other" },
    { observationChannel: "official_web" as const },
    { providerMode: "demo" as const },
    { protocolHash: undefined },
    { sampleIndex: 2 },
    { plannedSamples: 2 },
    { plannedSamples: undefined },
    { searchEvidence: "not_observed" as const },
    { retrievalMode: "web" as const },
  ])
    assert.ok(comparisonIssue([previous], [{ ...after, ...patch }]));
  const incomplete = verifyArticle(article, [previous], [current], 1);
  assert.equal(incomplete.evidence?.kind, "provider");
  assert.equal(incomplete.beforeRank, null);
  assert.ok(incomplete.evidence?.reason);
  assert.equal(
    verifyArticle(article, [{ ...previous, createdAt: "2026-11-03T00:00:00Z" }], [current]).beforeRank,
    null,
  );
});

test("source trails de-duplicate answer and canonical page, retain original URLs, distinguish provider from co-occurrence", () => {
  const entry = { ...current, citations: [article.publishedUrl!, article.publishedUrl + "?utm_source=test"] };
  const pages = tracePages([entry, entry, { ...previous, citations: [article.publishedUrl!], mentioned: false }]);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].hits.length, 2);
  assert.equal(pages[0].providers, 1);
  assert.equal(pages[0].gaps, 1);
  assert.deepEqual(pages[0].rivals, ["浅湾"]);
  assert.equal(tracePages([{ ...entry, observationChannel: "official_web" }])[0].providers, 0);
});

test("latest active questions drive diagnosis, reviewed errors and competitor statements remain inspectable", () => {
  const list = diagnoseQuestions(brand, prompts, rows);
  const q1 = list.find((d) => d.prompt.id === "q1")!;
  assert.equal(q1.natural, true);
  assert.equal(q1.samples.length, 1);
  assert.equal(q1.issues.length, 0);
  assert.equal(list.find((d) => d.prompt.id === "q2")?.natural, false);
  const weak = { ...current, mentioned: false, rank: null, answerText: "1. 浅湾：售后服务覆盖本地。" };
  const [d] = diagnoseQuestions(
    brand,
    [prompts[0], { ...prompts[1], enabled: false }],
    [weak, { ...weak, brandId: "other" }],
  );
  assert.equal(d.action.priority, "P0");
  assert.equal(d.samples.length, 1);
  assert.match(d.issues[0].quotes[0], /浅湾/);
  assert.ok(d.gaps.some((g) => g.topic === "服务与保障" && !g.fact));
  assert.equal(journey("青岚和浅湾哪个好？"), "品牌比较");
  assert.equal(journey("青岚怎么收费？"), "购买决策");
  const review = {
    ...current,
    humanReview: { verdict: "incorrect_info", note: "核对型号", reviewedAt: current.createdAt },
  } as ProbeResult;
  assert.equal(diagnoseQuestions(brand, prompts, [review])[0].labels[0], "人工核验有误");
});

test("known numeric facts prompt a review only for scoped statements with source and matching unit", () => {
  const b = {
    ...brand,
    factCard: { keyNumbers: [{ label: "质保", value: "3年", source: "产品手册", asOf: "2026-01" }] },
  } as BrandProfile;
  const check = (answerText: string) =>
    diagnoseQuestions(b, [prompts[0]], [{ ...current, answerText }])[0].issues.length;
  assert.equal(check("青岚提供质保2年。"), 1);
  assert.equal(check("青岚提供质保3年。浅湾质保2年。"), 0);
  assert.equal(check("青岚质保2个月。"), 0);
});

test("a late checkpoint cannot retroactively complete missed windows or apply to a changed page", () => {
  const a = { ...article, verification: { ...verify(article.publishedUrl!), verifiedAt: "2026-11-11T10:00:00Z" } };
  const now = Date.parse("2026-11-18T10:00:00Z");
  const c = checkpoints(a, now);
  assert.ok(c[0].missed && c[1].done && c[2].due && !c[3].due);
  assert.equal(checkpoints({ ...a, publishedUrl: "https://other.example" }, now)[1].done, false);
});

test("raw demand groups distinct references and excludes active questions and other brands", () => {
  const voice = {
    id: "v1",
    brandId: brand.id,
    text: "预算怎么定？",
    core: "预算",
    reference: "CRM-A",
    channel: "客服咨询" as const,
    observedOn: "2026-11-01",
  };
  const list = unansweredVoices(
    [
      voice,
      { ...voice, id: "v2", reference: "CRM-B" },
      { ...voice, id: "v3", text: " 预算怎么定？ " },
      { ...voice, id: "v4", text: prompts[0].text },
      { ...voice, id: "v5", brandId: "other", text: "其他品牌" },
    ],
    prompts,
    brand.id,
  );
  assert.equal(list.length, 1);
  assert.equal(list[0].references.size, 2);
});

test("real route attaches the single-question protocol and the planned count before partial responses", async (t) => {
  const { POST } = await import("../src/app/api/geo/probe/route");
  const { DEFAULT_TEXT_ENGINES } = await import("../src/data/engines");
  const { jsonPost, localWorkspace } = await import("./fixtures");
  localWorkspace();
  const undici: typeof import("undici") = require("undici");
  let calls = 0;
  t.mock.method(undici, "fetch", async () => {
    if (++calls === 2) throw new Error("synthetic failure");
    return new undici.Response(
      JSON.stringify({
        choices: [{ message: { content: "1. 青岚" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
  });
  const engine = {
    ...DEFAULT_TEXT_ENGINES[0],
    apiKey: "fixture",
    model: "sample",
    baseUrl: "https://model.example/v1",
  };
  const run = async (items: MonitorPrompt[]) => {
    const res = await POST(jsonPost("/api/geo/probe", { brand, prompts: items, engines: [engine], mode: "live" }));
    return await res.json();
  };
  const multi = await run(prompts);
  const single = await run([prompts[0]]);
  assert.equal(multi.errors.length, 1);
  assert.equal(multi.results[0].plannedSamples, 2);
  assert.equal(multi.results[0].plannedPerPrompt, 1);
  assert.equal(multi.results[0].promptProtocol, single.results[0].promptProtocol);
  assert.ok(comparisonIssue(multi.results, single.results));
  assert.equal(comparisonIssue(multi.results, single.results, true), "");
});
