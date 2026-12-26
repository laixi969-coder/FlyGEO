import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArticleClaimEvidence, GeoArticle } from "../src/types/geo";
import { publicationEvidenceIssue } from "../src/lib/geo/articleEvidence";
import { publishIssue } from "../src/lib/geo/publication";
import { EDITORIAL_DIMENSIONS } from "../src/lib/geo/diagnostics";
import cases from "./fixtures/editorial-challenge.json";

type Challenge = [string, string, "拦截" | "放行", string, string, Partial<ArticleClaimEvidence>?];

test("预先标注的合成挑战集，逐句审校与五项审校完成后的发稿门槛保持一致", t => {
  const now = "2026-12-26T04:00:00Z";
  t.mock.method(Date, "now", () => Date.parse(now));
  const errors: string[] = [];
  for (const [id, kind, expected, sentence, quote, extra] of cases as Challenge[]) {
    const article: GeoArticle = {
      title: "服务说明", content: sentence, revision: 1, id, brandId: "fixture", platform: "知乎深度评测",
      targetPrompt: "购买前需要确认什么？", status: "draft", createdAt: now, updatedAt: now, providerMode: "demo",
      complianceIssues: [],
      editorialChecks: EDITORIAL_DIMENSIONS.map(({ key }) => ({
        key, status: "checked", note: "", checkedAt: now, revision: 1,
      })),
      claimEvidence: [{
        position: 2, revision: 1, sentence, quote, source: "门店公示", location: "第2页", sourceDate: "2026-11",
        permission: "public", scopeChecked: true, ...extra,
      }],
    };
    const evidence = publicationEvidenceIssue(article);
    const publication = publishIssue(article);
    assert.equal(publication, evidence, id);
    if (Boolean(evidence) !== (expected === "拦截")) errors.push(id + " " + kind + " " + (evidence || "误放"));
  }
  assert.deepEqual(errors, []);
});
