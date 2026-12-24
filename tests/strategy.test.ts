import { test } from "node:test";
import assert from "node:assert/strict";
import data from "../docs/flygeo/acceptance.json";
import type { BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "../src/types/geo";
import { learnChannels, signalFrom, applyLearning } from "../src/lib/geo/strategy";
import { diagnoseQuestions } from "../src/lib/geo/opportunities";
import { verifyArticle } from "../src/lib/geo/verification";

const brand = data.brand as BrandProfile;
const prompt = data.prompts[0] as MonitorPrompt;
const raw = data.probes as ProbeResult[];
const article = {
  id: "article",
  brandId: brand.id,
  targetPrompt: prompt.text,
  platform: "微信公众号长文",
  providerMode: "live",
  publishedUrl: "https://news.example/a",
  linkRecordedAt: "2026-11-02T10:00:00Z",
} as GeoArticle;
const before = { ...raw[0], promptProtocol: "same", plannedPerPrompt: 1, searchEvidence: "confirmed" as const };
const after = { ...raw[1], promptProtocol: "same", plannedPerPrompt: 1 };
const verified = verifyArticle(article, [before], [after]);
const signal = signalFrom(article, verified)!;
const policy = { enabled: true, since: 0 };
const diagnostics = diagnoseQuestions(brand, [prompt], [before]);

test("learn comparable movement separately from exact provider citations, never from a failed, simulated, stale or unpaired absence", () => {
  assert.equal(signal.value, 1);
  const uncited = { ...after, providerCitations: [] };
  const check = (row: ProbeResult, prior = before) => signalFrom(article, verifyArticle(article, [prior], [row]));
  assert.equal(check(uncited)?.value, 0.65);
  assert.equal(
    check({ ...uncited, mentioned: false, rank: null }, { ...before, mentioned: true, recommendation: "明确推荐", rank: 1 })?.value,
    -0.65,
  );
  assert.equal(check({ ...uncited, rank: 5 }, { ...before, mentioned: true, recommendation: "明确推荐", rank: 2 })?.value, -0.65);
  assert.equal(check({ ...after, rank: 5 }, { ...before, mentioned: true, recommendation: "明确推荐", rank: 2 })?.value, 0.25);
  assert.equal(check({ ...uncited, promptProtocol: "changed" }), undefined);
  assert.equal(signalFrom({ ...article, providerMode: "demo" }, verified), undefined);
  assert.equal(signalFrom({ ...article, publishedUrl: "https://news.example/new" }, verified), undefined);
  assert.equal(signalFrom(article, verifyArticle(article, [before], [after], 1)), undefined);
});

test("one vote per normalized page across manual and server results, respecting brand and reset boundary", () => {
  const manual = { ...article, publishedUrl: article.publishedUrl + "?utm_source=ad" };
  const verification = verifyArticle(manual, [], [after]);
  const newer = { ...signal, at: signal.at + 1000, value: -0.65, cited: false };
  const model = learnChannels(
    brand.id,
    [{ ...manual, verification }],
    [signal, newer, { ...signal, page: "different", brandId: "other" }],
    policy,
  );
  assert.equal(model.length, 1);
  assert.deepEqual(model[0].rows, [newer]);
  assert.equal(learnChannels(brand.id, [], [signal], { ...policy, since: signal.at }).length, 0);
  assert.equal(learnChannels(brand.id, [], [signal], { ...policy, enabled: false }).length, 0);
});

test("two positive pages can change a weekly channel, never a different stage, a correction, or existing data", () => {
  const original = diagnostics[0].action.recommendedChannel;
  assert.notEqual(original, article.platform);
  const two = [signal, { ...signal, page: "https://news.example/b" }];
  const learn = (rows: typeof two) => learnChannels(brand.id, [], rows, policy);
  const learned = applyLearning(diagnostics, learn(two))[0];
  assert.equal(learned.chosen?.score, 0.5);
  assert.equal(learned.action.recommendedChannel, article.platform);
  assert.equal(diagnostics[0].action.recommendedChannel, original);
  assert.match(learned.action.reason, /2 个页面/);
  const guard = { ...diagnostics[0], labels: ["人工核验有误"] };
  assert.equal(applyLearning([guard], learn(two))[0].action.recommendedChannel, original);
  for (const rows of [
    [],
    [signal],
    two.map((r) => ({ ...r, stage: "other" })),
    two.map((r) => ({ ...r, value: -0.65 })),
    [signal, { ...two[1], value: -0.65 }],
  ]) {
    assert.deepEqual(applyLearning(diagnostics, learn(rows))[0].action, diagnostics[0].action);
  }
});

test("negative channel history demotes only otherwise equal tasks and disabling restores base order", () => {
  const d = diagnostics[0];
  const alternate = { ...d, action: { ...d.action, recommendedChannel: article.platform } };
  const issue = { ...d, labels: ["负面或明确不推荐"] };
  const tasks = [alternate, issue, d];
  const model = learnChannels(
    brand.id,
    [],
    [signal, { ...signal, page: "https://news.example/b" }].map((s) => ({ ...s, value: -0.65 })),
    policy,
  );
  assert.deepEqual(
    applyLearning(tasks, model).map((r) => r.index),
    [2, 1, 0],
  );
  assert.deepEqual(
    applyLearning(tasks, []).map((r) => r.index),
    [0, 1, 2],
  );
});

test("receiving a server round twice never duplicates samples or replaces a newer local verification", async () => {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    },
  });
  const { useGeoStore } = await import("../src/store/useGeoStore");
  const { mergeRetest } = await import("../src/lib/geo/retestClient");
  const newer = {
    ...verified,
    verifiedAt: new Date(Date.now() + 10000).toISOString(),
    evidence: { ...verified.evidence!, afterRound: "local" },
  };
  useGeoStore.setState({ articles: [{ ...article, verification: newer }], probes: [] });
  const result = {
    plan: "plan",
    brand: article.brandId,
    article: article.id,
    recordedAt: article.linkRecordedAt!,
    day: 3,
    verification: verified,
    results: [after],
  };
  mergeRetest({ ...result, recordedAt: "old" });
  assert.equal(useGeoStore.getState().probes.length, 0);
  mergeRetest(result);
  mergeRetest(result);
  const state = useGeoStore.getState();
  assert.equal(state.probes.length, 1);
  assert.equal(state.articles[0].verificationHistory?.length, 1);
  assert.equal(state.articles[0].verification?.evidence?.afterRound, "local");
});
