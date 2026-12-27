import { factTopics, type EditorialFact } from "@/types/geo";
import { publicTextIssue } from "./articleEvidence";
import { validObservationTime } from "./consumerEvidence";

export function validFact(value: unknown): value is EditorialFact {
  if (!value || typeof value !== "object") return false;
  const row = value as EditorialFact;
  return (
    factTopics.includes(row.topic) &&
    typeof row.approved === "boolean" &&
    typeof row.statement === "string" &&
    !!row.statement.trim() &&
    row.statement.length <= 1200 &&
    typeof row.source === "string" &&
    row.source.trim().length >= 3 &&
    row.source.length <= 300 &&
    !/^(?:待补充?|待核实|未提供|暂无|不详|未知|无|n\/a|[-—]+)$/i.test(row.source.trim()) &&
    !publicTextIssue(row.source) &&
    (!row.approved || !publicTextIssue(row.statement)) &&
    validObservationTime(row.reviewedAt)
  );
}

// A withdrawn version must supersede an approval even when both were saved in one millisecond.
export function currentFacts(rows: EditorialFact[] | undefined) {
  const current = new Map<EditorialFact["topic"], EditorialFact>();
  if (Array.isArray(rows))
    for (const row of rows) {
      if (!validFact(row)) continue;
      const old = current.get(row.topic);
      if (!old || Date.parse(old.reviewedAt) <= Date.parse(row.reviewedAt)) current.set(row.topic, row);
    }
  return factTopics.flatMap((topic) => (current.has(topic) ? [current.get(topic)!] : []));
}
const relevance = [
  /历史|起源|多久|哪年|创立|成立/,
  /工艺|标准|制造|酿|产地|生产|加工|原料|配料/,
  /品牌|文化|理念/,
  /产品|款|品类|系列|区别|对比/,
  /家宴|送礼|宴请|适合|场景|预算|怎么选|咋选|早餐|聚餐/,
  /口碑|评价|靠不靠谱|奖项|评测/,
];
export function relevantFacts(rows: EditorialFact[] | undefined, text: string, today: string) {
  return currentFacts(rows).filter(
    (f) =>
      f.approved &&
      new Date(Date.parse(f.reviewedAt) + 8 * 3600000).toISOString().slice(0, 7) === today.slice(0, 7) &&
      relevance[factTopics.indexOf(f.topic)].test(text),
  );
}

// Machine-readable, owner-only projection. Private source labels and review drafts stay in the archive.
export function agentKnowledge(rows: EditorialFact[] | undefined, today: string) {
  const month = today.slice(0, 7);
  return {
    version: 1,
    month,
    timezone: "Asia/Shanghai",
    facts: currentFacts(rows)
      .filter(
        (f) => f.approved && new Date(Date.parse(f.reviewedAt) + 8 * 3600000).toISOString().slice(0, 7) === month,
      )
      .map(({ topic, statement, reviewedAt }) => ({ topic, statement, reviewedAt })),
  };
}
