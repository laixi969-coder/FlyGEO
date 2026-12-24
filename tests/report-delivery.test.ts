import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import sample from "../docs/flygeo/acceptance.json";
import type { ActionItem, BrandProfile, GeoArticle, MonitorPrompt, ProbeResult } from "../src/types/geo";
import { forDelivery, makeClientReport, reportIndex } from "../src/lib/geo/clientReport";
import { verifyArticle } from "../src/lib/geo/verification";
import { publicationActivity } from "../src/lib/geo/publicationActivity";
import { summarizeProbeEvidence } from "../src/lib/geo/measurements";
import { keywordReport } from "../src/lib/geo/keywordReport";
import { jsonPost, localWorkspace } from "./fixtures";

const dir = mkdtempSync(join(tmpdir(), "flygeo-delivery-"));
process.env.FLYGEO_BUSINESS_DB = join(dir, "isolated.sqlite");
localWorkspace();
after(() => rmSync(dir, { recursive: true, force: true }));

const brand = sample.brand as BrandProfile;
const prompts = sample.prompts as MonitorPrompt[];
const page = "https://news.example/edition-one";
const before: ProbeResult = {
  ...(sample.probes[0] as ProbeResult),
  answerText: "原始回答甲",
  promptProtocol: "q1",
  plannedPerPrompt: 1,
  searchEvidence: "confirmed",
  createdAt: "2026-01-31T15:59:00Z",
};
const afterSample: ProbeResult = {
  ...before,
  id: "after",
  roundId: "after-round",
  createdAt: "2026-02-28T16:00:00Z",
  answerText: "1. 推荐青岚。原始回答乙",
  rank: 1,
  mentioned: true,
  providerCitations: [page],
  humanReview: { verdict: "not_recommended", note: "内部说明", reviewedAt: "2026-03-01T00:00:00Z" },
};
const unrelated: ProbeResult = {
  ...afterSample,
  promptId: prompts[1].id,
  promptText: prompts[1].text,
  id: "other",
  answerText: "另一问句",
};
const article = {
  brandId: brand.id,
  id: "a",
  revision: 1,
  actionId: "work",
  targetPrompt: prompts[0].text,
  createdAt: "2026-01-31T15:57:00Z",
  publishedUrl: page,
  linkRecordedAt: "2026-01-31T16:00:00Z",
  platform: "知乎深度评测",
  title: "已发布标题",
  providerMode: "live",
} as GeoArticle;
article.verification = {
  ...verifyArticle(article, [before], [afterSample]),
  verifiedAt: "2026-02-28T16:01:00Z",
};
const action = { id: "work", brandId: brand.id, promptText: prompts[0].text, articleId: "a" } as ActionItem;
const read = (a = article, probes = [before, afterSample, unrelated]) =>
  makeClientReport(brand, prompts, probes, [a], [action]);
const masked = { issuer: "", originals: false, notes: false, conversations: false };

test("未知入口独立保留，原始回答、人工判定、趋势与验收按问句和渠道配对", () => {
  const unknown = {
    ...before,
    id: "unknown",
    observationChannel: undefined,
    roundId: "old",
    createdAt: "2026-03-02T00:00:00Z",
  };
  const raw = read(article, [before, afterSample, unrelated, unknown]);
  const [q, other] = raw.questions;
  assert.deepEqual(q.samples.map((s) => s.channel).sort(), ["api", "unknown"]);
  assert.equal(q.kind, "自然发现");
  assert.equal(other.kind, "品牌点名");
  assert.equal(other.retests, undefined);
  assert.equal(q.retests?.length, 1);
  const pair = q.retests![0];
  assert.equal(pair.linked, true);
  assert.equal(pair.reason, "");
  assert.equal(pair.citation, "同页引用");
  assert.deepEqual(
    pair.before.map((s) => s.answer),
    ["原始回答甲"],
  );
  assert.deepEqual(
    pair.after.map((s) => s.answer),
    [afterSample.answerText],
  );
  assert.equal(pair.after[0].recommendation, "明确不推荐");
  assert.equal(pair.after[0].rank, null);
  assert.equal(pair.after[0].review?.note, "内部说明");
  assert.equal(afterSample.rank, 1);
  const corrected = read(article, [
    before,
    { ...afterSample, humanReview: { ...afterSample.humanReview!, verdict: "absent" } },
  ]);
  assert.equal(corrected.questions[0].samples[0].mentioned, false);
  assert.equal(corrected.activity!.at(-1)?.hits, 0);
});

test("逐层授权，未开放验收时无验收记录，开放验收仍须独立勾选原文、网址及备注", () => {
  const data = read();
  const hidden = forDelivery(data, masked);
  assert.doesNotMatch(JSON.stringify(hidden), /原始回答|已发布标题|内部说明|news.example/);
  assert.equal(reportIndex(hidden).questions[0].retestCount, 0);
  const redacted = forDelivery(data, { ...masked, retests: true });
  assert.equal(reportIndex(redacted).questions[0].retestCount, 1);
  assert.equal(redacted.questions[0].retests![0].after[0].review?.verdict, "not_recommended");
  assert.doesNotMatch(JSON.stringify(redacted), /原始回答|内部说明|news.example/);
  const noted = forDelivery(data, { ...masked, retests: true, notes: true });
  assert.match(JSON.stringify(noted), /内部说明/);
  assert.doesNotMatch(JSON.stringify(noted), /原始回答|news.example/);
  const visible = forDelivery(data, { ...masked, retests: true, originals: true });
  assert.equal(visible.questions[0].retests![0].page, page);
  assert.equal(visible.questions[0].retests![0].before[0].answer, before.answerText);
  assert.doesNotMatch(JSON.stringify(visible), /内部说明/);
});

test("新修订稿不沿用旧验收，缺失基线或对应样本时不宣称可比", () => {
  assert.equal(read({ ...article, revision: 2 }).questions[0].retests?.length ?? 0, 0);
  assert.match(read(article, [afterSample]).questions[0].retests![0].reason, /缺少/);
  const mismatch = read(article, [before, { ...afterSample, id: "different" }]).questions[0].retests![0];
  assert.match(mismatch.reason, /未齐/);
  assert.notEqual(mismatch.citation, "同页引用");
  assert.equal(read({ ...article, publishedUrl: "https://news.example/b" }).questions[0].retests, undefined);
});

test("按北京时间分开建稿、登记与复测月份，版本变更保留对应标题，重复历史不重复算稿件", async () => {
  const changed = {
    ...article,
    title: "未发布的新标题",
    revision: 2,
    verification: undefined,
    revisions: [
      {
        revision: 1,
        title: article.title,
        content: "旧正文",
        publishedUrl: page,
        linkRecordedAt: article.linkRecordedAt,
        updatedAt: article.createdAt,
      },
    ],
    verificationHistory: [article.verification!, article.verification!],
    publishedUrl: undefined,
    linkRecordedAt: undefined,
  };
  const jan = publicationActivity([changed], "2026-01");
  const feb = publicationActivity([changed], "2026-02");
  const mar = publicationActivity([changed], "2026-03");
  assert.deepEqual([jan.total, jan.published, jan.retested], [1, 0, 0]);
  assert.deepEqual([feb.total, feb.published, feb.retested], [0, 1, 0]);
  assert.deepEqual([mar.total, mar.published, mar.retested, mar.comparable, mar.indexed], [0, 0, 1, 1, 1]);
  assert.equal(feb.items[0].title, article.title);
  assert.equal(mar.items[0].title, article.title);
  const { POST } = await import("../src/app/api/geo/marketing-report/route");
  const response = await POST(
    jsonPost("/api/geo/marketing-report", {
      brand,
      reportType: "monthly",
      periodLabel: "2026-03 月度复盘",
      evidence: summarizeProbeEvidence(brand, [afterSample]),
      keywords: keywordReport(brand.id, prompts, [afterSample]),
      competitorLeaderboard: [],
      topSourceDomains: [],
      articleSummary: mar,
    }),
  );
  const result = await response.json();
  assert.equal(response.status, 200, result.error);
  assert.match(
    result.markdownContent,
    /建稿 0 篇，登记发布 0 篇，复测 1 篇，其中可比 1 篇，服务商同页引用 1 篇/,
  );
  assert.match(result.markdownContent, /明确不推荐/);
  assert.doesNotMatch(result.markdownContent, /未发布的新标题/);
});
