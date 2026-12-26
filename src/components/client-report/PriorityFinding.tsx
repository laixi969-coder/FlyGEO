import type { ClientReportIndex } from "@/lib/geo/clientReport";

const steps = {
  error: ["人工核验发现误答", "品牌负责人", "对照当期原始资料，标明错误和适用条件，更正公开页面后复测。"],
  negative: ["回答明确不推荐", "产品负责人", "复核不推荐的原因和适用人群，查清限制后再回应。"],
  rival: ["竞品获荐，本品牌未获明确推荐", "内容编辑", "核对竞品获荐的具体条件，用可查资料说明本品牌何时适合、何时不适合。"],
  official: ["已引用官网，未明确推荐", "官网编辑", "打开引用页，核对是否直接回答了原题，补充缺失的条件和例外。"],
};

export function PriorityFinding({ data, id, revision }: { data: ClientReportIndex; id: string; revision: number }) {
  const finding = data.priority;
  if (!finding) return null;
  const { kind, question, position, excerpt, platform } = finding;
  const [issue, owner, action] = steps[kind];
  return <section aria-label="优先核对" style={{borderInlineStart:"3px solid currentColor",paddingInlineStart:16,marginBlock:20,overflowWrap:"anywhere",lineHeight:1.7,fontSize:14}}>
    <b>优先核对 · {issue}</b>
    <p>{data.platforms.find(p => p.id === platform)?.name} · {data.questions[question].text}</p>
    {excerpt && <details>
      <summary style={{cursor:"pointer"}}>查看回答开头</summary>
      <blockquote style={{margin:"8px 0"}}>{excerpt}</blockquote>
      <a href={`/client-report/${id}/snapshot/${revision}/${question}/${position}`} target="_blank" rel="noreferrer">核对完整原文 ↗</a>
    </details>}
    <p>建议由{owner}处理。{action}</p>
  </section>;
}
