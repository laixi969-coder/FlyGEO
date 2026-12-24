import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/lib/business/database";
import { portfolio } from "../src/lib/business/portfolio";
import { verifyArticle } from "../src/lib/geo/verification";
import { DEMO_BRAND_ID } from "../src/lib/geo/measurements";
import fixture from "../docs/flygeo/acceptance.json";
import type { ProbeResult } from "../src/types/geo";

const dir = mkdtempSync(join(tmpdir(), "flygeo-portfolio-"));
process.env.FLYGEO_BUSINESS_DB = join(dir, "test.sqlite");
after(() => {
  db().close();
  rmSync(dir, { recursive: true, force: true });
});
const at = (day: number) => new Date(Date.UTC(2026, 5, day + 1)).toISOString();
const brand = { ...fixture.brand, name: "仅内部可见", id: "same-brand", createdAt: at(0) };
const prompt = { ...fixture.prompts[0], brandId: brand.id, enabled: true };
const before: ProbeResult = {
  ...(fixture.probes[0] as ProbeResult),
  brandId: brand.id,
  providerMode: "live",
  observationChannel: "api",
  createdAt: at(1),
  promptProtocol: "prompt",
  protocolHash: "full",
  plannedPerPrompt: 1,
  plannedSamples: 1,
  answerText: "没有推荐",
};
const afterRow: ProbeResult = {
  ...before,
  id: "after",
  roundId: "new",
  createdAt: at(5),
  humanReview: { verdict: "not_recommended", reviewedAt: at(6), note: "不要外传" },
};
const action = { id: "action", brandId: brand.id, promptId: prompt.id, promptText: prompt.text };
const article = {
  id: "article",
  brandId: brand.id,
  targetPrompt: prompt.text,
  publishedUrl: "https://example.test/p",
  linkRecordedAt: at(2),
  actionId: action.id,
};
const verification = { ...verifyArticle(article, [before], [afterRow]), verifiedAt: at(5) };
const data = {
  brand,
  prompts: [prompt],
  probes: [before, afterRow, afterRow],
  actionItems: [action],
  articles: [{ ...article, verification }],
};

test("按账户区分同 ID 品牌，只汇总主动同步的真实样本，异常快照隔离，不返回身份或原文", () => {
  const save = db().prepare(
    "INSERT INTO brand_snapshots(owner, brand, revision, name, data, updated) VALUES(?, ?, 1, 'n', ?, 1)",
  );
  save.run("alice", brand.id, JSON.stringify(data));
  save.run("bob", brand.id, JSON.stringify({ ...data, probes: [before], articles: [], actionItems: [] }));
  save.run(
    "bob",
    "internal",
    JSON.stringify({ ...data, brand: { ...brand, id: "internal", excludeFromMetrics: true } }),
  );
  save.run("bob", DEMO_BRAND_ID, JSON.stringify({ ...data, brand: { ...brand, id: DEMO_BRAND_ID } }));
  save.run("broken", "bad", "[");
  const time = Date.parse(at(31));
  const all = portfolio(undefined, time);
  assert.equal(all.brands, 2);
  assert.equal(all.skipped, 1);
  assert.equal(all.eligible, 2);
  assert.equal(all.activated, 2);
  assert.deepEqual(all.weeks, [["2026-06-01", { eligible: 2, completed: 1 }]]);
  assert.equal(all.gaps, 2);
  assert.equal(all.scheduled, 1);
  assert.equal(all.published, 1);
  assert.equal(all.retested, 1);
  assert.equal(all.reviewed, 1);
  assert.equal(all.agreed, 1);
  assert.doesNotMatch(JSON.stringify(all), /alice|bob|same-brand|不要外传|内部可见|example\.test|没有推荐/);
  assert.equal(portfolio("alice", time).weeks[0][1].completed, 1);
  assert.equal(portfolio("bob", time).weeks[0][1].completed, 0);
  assert.equal(portfolio("none", time).brands, 0);
  assert.equal(portfolio("alice", Date.parse(at(30))).waiting, 1);
  assert.equal(portfolio("alice", Date.parse(at(6))).pending, 1);
});
