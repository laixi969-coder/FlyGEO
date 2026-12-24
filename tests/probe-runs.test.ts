import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import data from "../docs/flygeo/acceptance.json";
import { DEFAULT_TEXT_ENGINES, additionalProbeTarget, type ProbeTarget } from "../src/data/engines";
import { checkSnapshot, portablePrompt, type CheckReport } from "../src/lib/geo/quickCheck";
import { getBrandMeasurements, latestModelBatches } from "../src/lib/geo/measurements";
import { completeRun, replayPlan, validProbeRun } from "../src/lib/geo/probeRuns";
import { makeClientReport } from "../src/lib/geo/clientReport";
import { baselineFor, comparisonIssue } from "../src/lib/geo/verification";
import { hostedSamples } from "../src/lib/geo/creditQuote";
import { savedLocally } from "../src/store/workspaceStorage";
import type { BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "../src/types/geo";
import { localWorkspace, jsonPost } from "./fixtures";

const brand = data.brand as BrandProfile;
const prompts = data.prompts as MonitorPrompt[];
const engine = {
  ...DEFAULT_TEXT_ENGINES[0],
  apiKey: "fixture-key",
  model: "deepseek-chat",
  baseUrl: "https://model.example/v1",
};
const engines: ProbeTarget[] = [engine, additionalProbeTarget(engine, "deepseek-other")];
const draft = { brand: brand.name, region: brand.region, service: "咖啡机", question: prompts[0].text };
const quick: CheckReport = {
  ...draft,
  slots: [
    {
      id: "deepseek",
      name: "model",
      attempts: 1,
      answer: {
        engine: "model",
        model: engine.model,
        at: Date.now(),
        verdict: "明确推荐",
        text: "访客专用原文。推荐青岚吗？不推荐。",
        others: [],
        sources: [],
        search: "未观测到检索",
      },
    },
  ],
};

test("快检只接收四项全部匹配的成功原文，不随监测、报表或备份传出；恢复同题保留本机版本", async () => {
  assert.equal(checkSnapshot({ ...draft, brand: "其他品牌" }, quick), undefined);
  assert.equal(checkSnapshot({ ...draft, question: "其他问题" }, quick), undefined);
  assert.equal(
    checkSnapshot(draft, { ...quick, slots: [{ id: "m", name: "n", attempts: 1, failed: true }] }),
    undefined,
  );
  const p: MonitorPrompt = { ...prompts[0], origin: "quick-check", quickCheck: checkSnapshot(draft, quick) };
  assert.equal(p.quickCheck?.[0].verdict, "待判断");
  assert.doesNotMatch(JSON.stringify(portablePrompt(p)), /访客专用原文|quickCheck/);
  assert.equal(makeClientReport(brand, [p], []).questions[0].samples.length, 0);
  assert.doesNotMatch(JSON.stringify(makeClientReport(brand, [p], [])), /访客专用原文/);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
  const { useGeoStore } = await import("../src/store/useGeoStore");
  await useGeoStore.persist.rehydrate();
  useGeoStore.setState({ brands: [brand], prompts: [p], probes: [], probeRuns: [], activeBrandId: brand.id });
  await savedLocally();
  await useGeoStore.persist.rehydrate();
  const state = useGeoStore.getState;
  assert.equal(state().prompts[0].quickCheck?.[0].text, p.quickCheck![0].text);
  const restored = JSON.parse(state().exportWorkspaceBackup());
  assert.doesNotMatch(JSON.stringify(restored), /访客专用原文|quickCheck/);
  restored.prompts[0].quickCheck = [{ text: "未知导入内容" }];
  assert.equal(state().importWorkspaceBackup(JSON.stringify(restored)).ok, true);
  assert.equal(state().prompts[0].quickCheck?.[0].text, p.quickCheck![0].text);
  await savedLocally();
});

test("仅补失败位置，重试不放大分母，失败清单可刷新、去重、恢复并区分发布前后", async (t) => {
  localWorkspace();
  const { POST } = await import("../src/app/api/geo/probe/route");
  const undici: typeof import("undici") = require("undici");
  let remaining = new Set<number>(Array.from({ length: 12 }, (_, i) => i));
  let calls = 0;
  t.mock.method(undici, "fetch", async () => {
    const index = calls++;
    if (remaining.has(index)) throw Error("fixture-private 429");
    return new undici.Response(
      JSON.stringify({
        choices: [{ message: { content: "1. 推荐青岚。" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
  });
  const request = async (onlySlots?: number[]) =>
    POST(
      jsonPost("/api/geo/probe", {
        brand,
        prompts,
        engines,
        samplesPerPrompt: 3,
        mode: "live",
        onlySlots,
      }),
    );
  for (const slots of [[12], [-1], [0, 0], [], [1.5]]) assert.equal((await request(slots)).status, 400);
  assert.equal(calls, 0);
  const raw = await (await request()).json();
  const failed = completeRun(brand, prompts, engines, 3, raw);
  assert.equal(failed.run.failed.length, 12);
  assert.equal(failed.results.length, 0);
  assert.equal(calls, 12);
  assert.doesNotMatch(JSON.stringify(failed.run), /fixture-key|fixture-private|baseUrl|apiKey/);
  assert.equal(validProbeRun({ ...failed.run, failed: [...failed.run.failed, failed.run.failed[0]] }), false);
  assert.throws(() => replayPlan(failed.run, { ...brand, region: "其他" }, prompts, engines));
  assert.throws(() => replayPlan(failed.run, brand, [{ ...prompts[0], enabled: false }], engines));
  const { useGeoStore } = await import("../src/store/useGeoStore");
  const state = useGeoStore.getState;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
  await useGeoStore.persist.rehydrate();
  useGeoStore.setState({ brands: [brand], prompts, probes: [], probeRuns: [], activeBrandId: brand.id });
  await state().addProbeResults([], failed.run);
  await useGeoStore.persist.rehydrate();
  assert.equal(state().probeRuns[0].failed.length, 12);
  remaining = new Set([13, 22]); // Slots 1 (first question, primary) and 10 (second question, extra model).
  const firstPlan = replayPlan(state().probeRuns[0], brand, prompts, engines);
  const partial = completeRun(
    brand,
    prompts,
    engines,
    3,
    await (await request(firstPlan.onlySlots)).json(),
    failed.run,
  );
  assert.equal(partial.results.length, 10);
  assert.equal(getBrandMeasurements(partial.results, brand.id, brand).length, 10);
  await state().addProbeResults(partial.results, partial.run);
  const next = replayPlan(partial.run, brand, [...prompts].reverse(), [...engines].reverse());
  assert.deepEqual(next.onlySlots, [1, 10]);
  assert.equal(hostedSamples([engine, { ...engines[1], apiKey: "" }], 2, 3, next.onlySlots), 1);
  const done = await (await request(next.onlySlots)).json();
  assert.equal(calls, 26);
  assert.deepEqual(
    done.results.map((r: ProbeResult) => [r.promptId, r.engineId, r.sampleIndex]),
    [
      [prompts[0].id, engine.id, 2],
      [prompts[1].id, engines[1].probeId, 2],
    ],
  );
  const final = completeRun(brand, prompts, engines, 3, done, partial.run);
  await state().addProbeResults(final.results, final.run);
  await state().addProbeResults(final.results, final.run);
  await useGeoStore.persist.rehydrate();
  assert.equal(state().probeRuns.length, 1);
  assert.equal(state().probeRuns[0].failed.length, 0);
  assert.deepEqual(
    state().probeRuns[0].attempts.map((a) => a.scheduled),
    [12, 12, 2],
  );
  assert.equal(latestModelBatches(state().probes).length, 12);
  assert.equal(comparisonIssue(state().probes, state().probes), "");
  assert.throws(() => replayPlan(final.run, brand, prompts, engines));
  assert.throws(() =>
    completeRun(
      brand,
      prompts,
      engines,
      3,
      { ...done, results: [done.results[0], done.results[0]] },
      partial.run,
    ),
  );
  const release = {
    brandId: brand.id,
    targetPrompt: prompts[0].text,
    publishedUrl: "https://news.example/p",
    baselineRoundId: partial.run.id,
    linkRecordedAt: "2026-12-19T00:00:00.000Z",
  } as GeoArticle;
  const after = completeRun(
    brand,
    prompts,
    engines,
    3,
    { ...done, results: done.results.map((r: ProbeResult) => ({ ...r, createdAt: "2026-12-20T00:00:00Z" })) },
    partial.run,
    [release],
  );
  assert.equal(after.results[0].roundId, done.roundId);
  assert.equal(after.results[1].roundId, partial.run.id);
  const baseline = baselineFor(release, [
    ...partial.results.map((p) => ({ ...p, createdAt: "2026-12-18T00:00:00Z" })),
    ...after.results,
  ])!;
  assert.equal(baseline.list.length, 5);
  assert.match(comparisonIssue(baseline.list, baseline.list, true), /缺失/);
});
