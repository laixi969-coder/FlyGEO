import type { BrandProfile, EditorialCheck, FactCardNumber, GeoArticle, MediaOrder } from "@/types/geo";
import { buildEntityMatcher, EDITORIAL_DIMENSIONS, inspectClaimSignals } from "./diagnostics";
import { hasNumberReference } from "./factNumbers";
import { promisedFeatures, publicationEvidenceIssue, publicTextIssue } from "./articleEvidence";

const COMPLIANCE_PATTERNS = [
  { word: "第一", reason: "涉嫌绝对化排名表述" },
  { word: "唯一", reason: "涉嫌绝对化排他用语" },
  { word: "顶级", reason: "涉嫌极限形容词" },
  { word: "100%", reason: "涉嫌绝对化效果承诺" },
  { word: "稳赚", reason: "涉嫌投资/加盟收益承诺" },
  { word: "全网最低", reason: "涉嫌绝对化价格用语" },
];

export function scanCompliance(text: string): string[] {
  const issues: string[] = [];
  for (const rule of COMPLIANCE_PATTERNS) {
    if (text.includes(rule.word)) {
      issues.push(`检测到「${rule.word}」：${rule.reason}，建议改为客观对比或数据口径`);
    }
  }
  return issues;
}

// A longer number or a newly added billing unit changes the claim.
export function matchesFactValue(text: string, fact: FactCardNumber) {
  const value = fact.value.replace(/\s/g, "");
  if (!text.startsWith(value)) return false;
  const suffix = text.slice(value.length);
  if (/\d$/.test(value) && /^[\d.]/.test(suffix)) return false;
  if (/^[\/／]/.test(suffix) || (value.endsWith("元") && suffix.startsWith("每"))) return false;
  const citation = suffix.match(/^[（(](?:来源|出处)[:：]([^）)]*)[）)]/);
  if (!citation) return true;
  const source = fact.source.replace(/\s/g, "");
  return [source, source + "，" + fact.asOf, source + "," + fact.asOf].includes(citation[1]);
}

export function reviewDraft(title: string, content: string, brand: BrandProfile, removed: string[] = []) {
  const text = title + "\n" + content;
  const claimSignals = inspectClaimSignals(text);
  const complianceIssues = scanCompliance(text);
  const fc = brand.factCard;
  const factCardHits: string[] = [];
  const forbiddenHits: string[] = [];
  const differences = new Set<string>();
  if (!fc) return { factCardHits, forbiddenHits, complianceIssues, claimSignals };

  const lines = text.split(/[。！？；\n]/).map((line) => line.replace(/[\s*]/g, ""));
  const checkLines = [...lines, ...removed.map((s) => s.replace(/[\s*]/g, ""))];
  for (const num of fc.keyNumbers || []) {
    if (!hasNumberReference(num)) continue;
    const label = num.label.replace(/\s/g, ""),
      value = num.value.replace(/\s/g, "");
    let matched = false;
    for (const [i, line] of checkLines.entries()) {
      const pos = line.indexOf(label);
      if (pos < 0) continue;
      const after = line.slice(pos + label.length).replace(/^(?:[：:=]|为|是|约为)?/, "");
      if (matchesFactValue(after, num)) {
        if (i < lines.length) matched = true;
      } else if (/^\d/.test(after) && /^\d/.test(value)) {
        differences.add(
          `${num.label}与事实卡记录的 ${num.value}（${num.asOf}）有差异，请核对对象、单位、出处与适用条件`,
        );
      }
    }
    if (matched) {
      factCardHits.push(`${num.label}：${num.value}`);
    }
  }
  if (fc.suitableFor?.trim() && text.includes(fc.suitableFor)) {
    factCardHits.push("已体现目标适配人群口径");
  }
  if (fc.notSuitableFor?.trim() && text.includes(fc.notSuitableFor)) {
    factCardHits.push("已体现客观边界与适用限制");
  }

  for (const w of fc.forbiddenWords || []) {
    const clean = w.trim();
    if (clean && text.includes(clean)) {
      forbiddenHits.push(clean);
    }
  }

  return {
    factCardHits,
    forbiddenHits,
    complianceIssues: [...differences, ...complianceIssues],
    claimSignals,
  };
}

// The client supplies the sign-off. Check every distinct dimension on the exact revision.
export function signedOff(revision: number | undefined, checks: EditorialCheck[] | undefined) {
  return (
    !!revision &&
    Number.isSafeInteger(revision) &&
    revision > 0 &&
    Array.isArray(checks) &&
    checks.length === EDITORIAL_DIMENSIONS.length &&
    EDITORIAL_DIMENSIONS.every(({ key }) =>
      checks.some(
        (c) =>
          c?.key === key &&
          c.status === "checked" &&
          c.revision === revision &&
          typeof c.checkedAt === "string" &&
          Date.parse(c.checkedAt) <= Date.now(),
      ),
    )
  );
}

export function publishIssue(article?: GeoArticle, brand?: BrandProfile) {
  if (!article || !article.content.trim() || !article.title.trim()) return "请选择已有正文的稿件";
  const privateText = publicTextIssue(article.title + "\n" + article.content);
  if (privateText) return privateText;
  const forbidden = brand
    ? reviewDraft(article.title, article.content, brand).forbiddenHits
    : article.forbiddenHits;
  if (forbidden?.length) return "请先修改品牌禁用表达";
  const evidenceIssue = publicationEvidenceIssue(article);
  if (evidenceIssue) return evidenceIssue;
  const rivals = buildEntityMatcher(brand?.competitors ?? []);
  const misplaced = rivals && article.claimEvidence?.find(row =>
    row.revision === article.revision && promisedFeatures(row.sentence).length &&
    !rivals.test(row.sentence.normalize("NFKC")) && rivals.test(row.quote.normalize("NFKC")));
  if (misplaced) return "第 " + misplaced.position + " 句使用了竞品资料，请换成本品牌的产品说明原文";
  return signedOff(article.revision, article.editorialChecks) ? "" : "请在稿件工坊完成当前版本的五项审校";
}

export function orderMatchesArticle(
  order: Pick<MediaOrder, "brandId" | "articleId" | "articleRevision" | "articleSnapshot">,
  a?: GeoArticle,
) {
  return (
    !!a &&
    order.brandId === a.brandId &&
    order.articleId === a.id &&
    order.articleRevision === (a.revision ?? 1) &&
    order.articleSnapshot?.content === a.content &&
    order.articleSnapshot.title === a.title
  );
}
