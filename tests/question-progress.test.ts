import test from "node:test";
import assert from "node:assert/strict";
import { useGeoStore } from "../src/store/useGeoStore";
import { explicitRecommendation, questionProgress } from "../src/lib/geo/questionProgress";
import { retention } from "../src/lib/geo/retention";
import { comparisonIssue, verifyArticle } from "../src/lib/geo/verification";
import type { ProbeResult } from "../src/types/geo";
import { mergeRetest } from "../src/lib/geo/retestClient";

const store = useGeoStore.getState();
const date = (days: number) => new Date(Date.UTC(2026, 9, 1 + days)).toISOString();
const brand = { ...store.brands[0], id: "client", name: "青岚空间", createdAt: date(0), aliases: [] };
const row: ProbeResult = {
  ...store.probes[0],
  id: "answer",
  brandId: brand.id,
  roundId: "r",
  createdAt: date(1),
  providerMode: "live",
  promptId: "q",
  promptText: "推荐哪些装修团队？",
  protocolHash: "whole",
  promptProtocol: "one",
  plannedSamples: 1,
  plannedPerPrompt: 1,
  sampleIndex: 1,
  observationChannel: "api",
  answerText: "1. 青岚空间",
  mentioned: true,
  rank: 1,
  humanReview: undefined,
};
const action = {
  ...store.actionItems[0],
  id: "a",
  brandId: brand.id,
  promptText: row.promptText,
  promptId: "q",
  createdAt: date(1),
};
const article = {
  ...store.articles[0],
  id: "post",
  brandId: brand.id,
  publishedUrl: "https://example.test/first",
  targetPrompt: row.promptText,
  actionId: action.id,
  linkRecordedAt: date(2),
  verificationHistory: [],
  verification: undefined,
};
const after = { ...row, id: "retest", createdAt: date(5), roundId: "s" };
const verification = { ...verifyArticle(article, [row], [after]), verifiedAt: date(5) };

test("同题优先按 ID 定位，排名不等于推荐", () => {
  assert.equal(explicitRecommendation(row, brand), false);
  assert.equal(explicitRecommendation({ ...row, answerText: "青岚空间是我的首选。" }, brand), true);
  assert.equal(questionProgress(row, [], [], 0).href, "/actions?prompt=q");
  assert.equal(questionProgress(row, [{ ...action, promptId: "other" }], [], 0).href, "/actions?prompt=q");
  assert.equal(questionProgress(row, [action], [], 0).href, "/content?action=a");
  const draft = { ...article, publishedUrl: undefined };
  assert.equal(questionProgress(row, [action], [draft], 0).href, "/content?article=post");
  const other = { ...article, id: "other", actionId: "another" };
  assert.equal(
    questionProgress(row, [action], [other, article], Date.parse(date(6))).href,
    "/effect#article-post",
  );
  assert.match(comparisonIssue([row], [{ ...after, model: "changed" }]), /模型版本/);
});

test("首答与复测按成熟样本计数，完整但未提升也计入，没有原文或只有演示时排除", () => {
  const counts = (day: number, rows = [row, after]) =>
    retention(
      [brand, store.brands[0]],
      rows,
      [action],
      [{ ...article, verification }],
      Date.parse(date(day)),
    );
  assert.equal(counts(6).eligible, 0);
  assert.equal(counts(7).activated, 1);
  assert.equal(counts(30).weeks.length, 0);
  assert.equal(counts(30).waiting, 1);
  assert.equal(counts(31).weeks[0][1].completed, 1);
  assert.equal(counts(31, [row]).weeks[0][1].completed, 0);
  assert.equal(counts(31, [{ ...row, providerMode: "demo" }]).weeks.length, 0);
});

test("同一轮复测回流两次，只入库一条原文且保留其他品牌", async () => {
  useGeoStore.setState({ articles: [article], probes: [...store.probes, row] });
  const record = {
    brand: brand.id,
    article: article.id,
    plan: "test",
    day: 3,
    recordedAt: article.linkRecordedAt,
    verification,
    results: [after],
  };
  mergeRetest(record);
  mergeRetest(record);
  const s = useGeoStore.getState();
  assert.equal(s.probes.length, store.probes.length + 2);
  assert.equal(s.articles[0].verification?.evidence?.afterRound, "s");
});
