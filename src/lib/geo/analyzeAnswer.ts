import type { BrandProfile, HumanVerdict, ProbeResult, RecommendationVerdict, SentimentType } from "@/types/geo";
import { extractUrlsFromText } from "./sourceLinks";
import { analyzeSentimentScoped, answerBody, buildEntityMatcher, classifyQuestion } from "./diagnostics";
import { answerStatements, inspectQuickAnswer, recommendationClauses, recommendationVerdict } from "./quickCheck";

type Subject = Pick<BrandProfile, "name"> & Partial<Pick<BrandProfile, "aliases" | "competitors" | "archive">>;
export const reviewedVerdicts: Record<HumanVerdict, RecommendationVerdict> = {
  correct_recommend: "明确推荐",
  not_recommended: "明确不推荐",
  mentioned_not_recommended: "提及",
  incorrect_info: "信息有误",
  absent: "未提及",
};
const narrowChoice = /(?:追求|重视|面向|针对|若要|对于)[^,;。\n]{2,38},\s*(?:首选|优先推荐)/;

// A shorter tracked name inside another registered brand is not a separate mention.
function subjectText(prose: string, names: string[], others: string[]) {
  const own = names.map(n => n.normalize("NFKC").trim().toLowerCase()).filter(n => n.length >= 2);
  const longer = others.filter(n => {
    const other = n.normalize("NFKC").trim().toLowerCase();
    return !own.includes(other) && own.some(t => other.includes(t));
  });
  const blocker = buildEntityMatcher(longer.sort((a, b) => b.length - a.length));
  return blocker ? prose.replace(new RegExp(blocker.source, "giu"), "…") : prose;
}

function inspectProse(text: string, brand: Subject) {
  const names = [brand.name, ...(brand.aliases ?? [])].sort((a, b) => b.length - a.length);
  const matcher = buildEntityMatcher(names);
  const prose = subjectText(text, names, brand.competitors ?? []);
  const mentioned = Boolean(matcher?.test(prose));
  let recommendation: RecommendationVerdict = matcher ? recommendationVerdict(prose, matcher) : "待判断";
  if (matcher && recommendation==="明确推荐" && answerStatements(prose).some(
    line=>narrowChoice.test(line) && recommendationVerdict(line,matcher)==="明确推荐"
  )) recommendation="待判断";
  if (matcher && recommendation==="提及" && listedTools(prose).some(
    item=>item.attitude==="明确推荐" && matcher.test(item.name)
  )) recommendation="明确推荐";
  let listPosition: number | null = null;
  let rank: number | null = null;
  let sentiment: SentimentType = "neutral";
  if (mentioned && matcher) {
    const statements = answerStatements(prose);
    const numbered = statements.flatMap(line => {
      const item = line.match(/^\s*(?:#{1,4}\s*)?(\d{1,2})(?:\.(?!\d)|[、)）\]])\s*(.+)/);
      return item ? [item] : [];
    });
    const others = buildEntityMatcher(brand.competitors ?? []);
    const positions = new Set<number>();
    const repeated = new Set<number>();
    for (const item of numbered) {
      const position = Number(item[1]);
      if (positions.has(position)) repeated.add(position);
      positions.add(position);
    }
    const unordered = /排名不分|不分先后|排名无先后|in no particular order/i.test(prose);
    for (const item of numbered) {
      const position = Number(item[1]);
      const [claim] = recommendationClauses(item[2]);
      const subject = claim.replace(/^(?:首选|推荐|不推荐|recommend)\s*[:：]\s*/i, "")
        .split(/[:：]|\s[—–]\s/, 1)[0];
      if (position < 1 || position > 20 || !matcher.test(subject)) continue;
      // A tie, a second list or a comparison does not establish an exclusive position.
      const remainder = subject.replace(new RegExp(matcher.source, "giu"), " ");
      if (repeated.has(position) || unordered || others?.test(remainder) ||
          /并列|[、和与或/]|以及|\s(?:and|or)\s/i.test(remainder)) continue;
      listPosition ??= position;
      // Even on one line, a later endorsement can refer to a different choice than this item.
      if (recommendation === "明确推荐" && recommendationVerdict(claim, matcher) === "明确推荐") {
        rank = position;
        break;
      }
    }
    // An echo of the question or an endorsement of a rival is not positive sentiment about this brand.
    const scoped = statements.filter(line => !/[?？]$/.test(line)).map(line => recommendationClauses(line).filter(part =>
      matcher.test(part) || !brand.competitors?.some(n => part.includes(n))
    ).join(" ")).join("\n");
    const opinion = recommendation === "明确推荐"
      ? scoped.replace(/\b(?:recommend|recomiendo|recomendo|recomendamos|recommande|recommandons|empfehle|empfehlen)\b|おすすめ|お勧め|推奨|추천합니다/gi, " recommended ")
      : scoped.replace(/不推荐|不建议|值得推荐|推荐|首选|\brecommended\b|top choice/gi, "");
    sentiment = recommendation === "明确不推荐" ? "negative" : analyzeSentimentScoped(opinion, matcher);
  }
  return { mentioned, rank, listPosition, recommendation, sentiment };
}

function trackedNames(prose: string, brand: Subject, prior: string[] = [], raw=prose) {
  if (!brand.competitors) return prior;
  // Keep confirmed alias merges even if only the old spelling occurs in the source.
  const others = [brand.name, ...(brand.aliases ?? []), ...brand.competitors];
  return [...new Set(brand.competitors)].filter(name => {
    const matcher = buildEntityMatcher([name]);
    return matcher?.test(prose) ? matcher.test(subjectText(prose, [name], others)) : prior.includes(name) && !matcher?.test(raw);
  });
}

type Attitude = "明确推荐" | "条件推荐" | "仅提及" | "明确不推荐" | "待判断";
type Evidence = {name:string; quote:string; attitude:Attitude; context?:string; reason?:string; feature?:string};

// UI copies can put the label in a separate line or flatten a table into a stream of cells.
// Require a literal subject and bounded neighbouring cells. Do not extend a section heading through a whole answer.
function listedTools(prose: string) {
  const lines = prose.split(/\r?\n/).map(s => s.replace(/^ +|\s+$/g,"").replace(/\*\*/g, "")).filter(Boolean);
  const discussesTools = /工具|软件|创意|设计|AI\b/i.test(prose);
  const items: Evidence[] = [];
  const doubtful = /不推荐|不适合|不建议|不要选|并非首选|未必|是否|[?？]|\b(?:not recommended|do not recommend|avoid)\b/i;
  const valid = (s: string) => /^[\p{L}][\p{L}\d ·&-]{1,35}$/u.test(s) &&
    !/^(?:备忘录|表格|文档|共享文档|相册|手机|电脑|闹钟|文件夹|浏览器)$/.test(s) &&
    !/适合|用途|工具|建议|推荐|首选|创意|方案|如何|(?:优势|支持|操作|第一|负责|使用|模板|价格|选择|需要)|^(?:AI|官网|来源|注意|重点|功能|参考|定价|优点|缺点)$/i.test(s);
  for (let i=0; i<lines.length && items.length<30; i++) {
    const line = lines[i], next = lines[i+1] || "";
    const direct = line.match(/^(?:我|我们)?(?:优先|强烈|特别)?(?:推荐|首选)\s*:?\s*([\p{Script=Han}]{2,8}\s*AI|[A-Z][A-Za-z0-9-]{2,20})(?=$|[,(。;])/u);
    if (direct && valid(direct[1])) items.push({name:direct[1],attitude:"仅提及",quote:line.split("。")[0]});
    const choice = line.match(/(?:^|[,;])((?:追求|重视|面向|针对|若要|如果)[^,;。]{2,38},\s*(?:首选|优先推荐)\s*([\p{Script=Han}]{2,8}\s*AI|[A-Z][A-Za-z0-9-]{2,20}))(?=$|[。;])/u);
    if (choice && valid(choice[2])) items.push({name:choice[2],attitude:"条件推荐",quote:choice[1]});
    // A scenario limits the entire pair. Keep the stated reason with the pair, never the next sentence.
    const pair = line.match(/(?:^|[:。])\s*((?:对于|针对|面向)[^,;。?？]{2,65},\s*([^,;。:？?]{3,62}?)\s*(?:都是|是)最(?:合适|适合)的选择[^。;!?？]*)/);
    if (pair && !/[?？]|并非|不是|不一定|未必|可能|不建议|不推荐/.test(line)) {
      const subjects = pair[2].split(/\s*(?:和|与|、|\/)\s*/);
      if (subjects.length===2 && subjects.every(valid)) {
        for (const name of subjects) items.push({name,attitude:"条件推荐",quote:pair[1]});
      }
    }
    // Parenthesized examples name tools but do not endorse them, even under a positive category heading.
    for (const example of line.matchAll(/(?:工具|软件)\((?:例如|如)\s*([^()。;]{2,65})\)/g)) {
      const list = example[1].split(/等(?:,|$)|,\s*(?:以|具体|请)/,1)[0];
      for (const name of list.split(/\s*(?:[,、/]|或(?:国内的)?)\s*/)) {
        if (items.some(item=>item.name===name.replace(/(?:付费|专业|企业)版$/,""))) continue;
        if (valid(name)) items.push({ name, attitude:"仅提及", quote:example[0] });
      }
    }
    const workflow = line.match(/^(?:使用|用)\s*([\p{L}\d]{2,20})\([A-Za-z][\w -]{1,24}\)\s*(?:新建|创建|打开|导入)/u);
    if (workflow && valid(workflow[1])) items.push({name:workflow[1],attitude:"仅提及",quote:line.split("。")[0]});
    if (/^工具名称\t(?:核心优势|主要功能|用途)\t/.test(line)) {
      for (let j=i+1;j<i+45 && lines[j];j++) {
        if (!lines[j].includes("\t") && /[:。!?？]/.test(lines[j])) break;
        const [cell, description] = lines[j].split("\t");
        const name = cell.replace(/\s*\([^()]+\)$/, "").trim();
        if (description && valid(name)) items.push({name,attitude:"仅提及",quote:lines[j]});
      }
    }
    const parts = line.match(/^([^:]{2,38}):\s*((?:(?:非常|尤其|特别)适合|适合|侧重|覆盖|支持|提供|手机端|模板库|AI 视频生成|如果)[^。]*)/);
    const example = line.match(/^([\p{L}]{2,14})等(?:通用\s*AI|大模型工具):/iu);
    if (example && valid(example[1])) items.push({name:example[1],attitude:"仅提及",quote:line});
    for (const mention of line.matchAll(/(?:用|借助)\s*([A-Z][A-Za-z0-9-]{2,28})\s*等(?:免费|开源|专业)?(?:工具|软件)/g)) {
      if (valid(mention[1])) items.push({name:mention[1],attitude:"仅提及",quote:line});
    }
    if (parts && (discussesTools || parts[1].includes("/")) && /[a-zA-Z]{2,}|设计|软件|\//.test(parts[1])) {
      const names = parts[1].replace(/\([^)]*\)/g,"").split(/\s*\/\s*/);
      const limited = /^(?:(?:非常|尤其|特别)适合|如果[^,]{2,40},\s*可以直接)/.test(parts[2]) &&
        !/不适合|不推荐|不能|不建议|是否|可能|未必|[?？]/.test(parts[2]);
      for (const n of names) if (valid(n.trim()) && !/^(?:使用|如何|以|用|适合|方案|[0-9])|对应|方式|提示|建议|注意|优先|特点|必要|亮点|能力|好处|适用/.test(n)) {
        items.push({name:n.trim(),attitude:limited?"条件推荐":"仅提及",quote:line.split("。")[0]});
      }
    }
    if (/^工具\t(?:干什么用|用途|适用场景)\t上手难度$/.test(line) && next!==line) {
      for (let j=i+1;j<i+24 && lines[j]?.includes("\t");j++) {
        const [tool,task,difficulty]=lines[j].split("\t");
        const name=tool.replace(/\([^)]*\)$/,"").trim();
        if (valid(name) && task && difficulty && !doubtful.test(lines[j]))
          items.push({name,attitude:"仅提及",context:line,quote:lines[j],reason:task});
      }
    }
    if (/^(?:任务类别|工具类别|场景|制作环节|需求)\t推荐工具\t(?:特点|用途|推荐理由|适用范围|适合.{1,12}的理由)/.test(line)) {
      for(let j=i+1;j<i+45 && lines[j];j++){
        const cells=lines[j].split("\t");
        if (cells.length<3) {
          if (/[:?？!]|^#|^第/.test(lines[j]) || lines[j].length>20) break;
          continue;
        }
        if (!cells[2] || doubtful.test(cells[2])) continue;
        for (const name of cells[1].split(/\s*\/\s*/)) {
          const subject=name.replace(/\([^)]*\)$/,"").replace(/APP$/i,"").trim();
          if (valid(subject)) items.push({name:subject,attitude:"条件推荐",context:line,quote:lines[j].trim(),reason:cells[2]});
        }
      }
    }
    if (/^(?:制作环节|场景|使用场景|需求|步骤)$/.test(line) && next==="推荐工具" && /^(?:用途|推荐理由|适用范围)$/.test(lines[i+2])) {
      for (let j=i+3; j<i+48 && lines[j+2]; j+=3) {
        const name = lines[j+1].replace(/\([^)]{1,30}\)$/, "").trim();
        if (!valid(name) || !/^[\p{L}\d ]{2,16}$/u.test(lines[j]) || /[:!?？]/.test(lines[j+2]) || lines[j+2].length>50) break;
        if (!doubtful.test(lines[j+2])) items.push({name,attitude:"条件推荐",context:lines.slice(i,i+3).join("\n"),quote:lines.slice(j,j+3).join("\n")});
      }
    }
    if (/^工具\t[^\t]+\t为什么适合/.test(line)) {
      const heading = lines.slice(Math.max(0,i-3),i).find(s=>/工具推荐$/.test(s) && !/不|非|避免/.test(s));
      for(let j=i+1;j<i+18 && lines[j]?.includes("\t"); j++) {
        const [names,task,why] = lines[j].split("\t");
        if (!why || !task || doubtful.test(why)) continue;
        for (const name of names.split(/\s*\/\s*/)) {
          if (valid(name.trim())) items.push({name:name.trim(),attitude:heading?"条件推荐":"仅提及",context:heading,quote:lines[j]});
        }
      }
    }
    const name = line.replace(/^(?:#{1,4}\s*|\d{1,2}[.)、]\s*)/, "").split(":")[0].trim();
    if (!valid(name) || line.length>90 || /[?!？。]|不推荐|不建议|并非|不适合|替代|平替|竞品|如果/.test(line)) continue;
    const preferred = /^(?:优先|强烈|特别)推荐$/.test(next);
    const scoped = /^[\p{L} ]{2,16}首选$/u.test(next) && !/不|非|并未|未必|是否|不能/.test(next);
    if (preferred || scoped) {
      const first = lines[i+2] || "";
      const local = /^(适合|适用|用途):/.test(first) ? lines[i+3] : first;
      const reason = /^(优势|理由|原因|推荐理由):/.test(local) ? local : undefined;
      items.push({name,attitude:preferred?"明确推荐":"条件推荐",quote:line+"\n"+next,reason});
    } else if ((line.includes(":") || /^适合:/.test(next)) && lines.slice(i+1,i+9).some(s=>s==="打开 "+name || s==="官网:"+name)) {
      items.push({name,attitude:"仅提及",quote:line.includes(":")?line:line+"\n"+next});
    }
  }
  return items;
}

function reasonInStatement(quote:string, name:string, others:string[]) {
  const hit = buildEntityMatcher([name])?.exec(quote);
  if (!hit) return;
  const other = buildEntityMatcher(others.filter(n=>n!==name));
  const after = quote.slice(hit.index+hit[0].length);
  const cause = after.match(/^[,;: ]*(?:因为|由于|理由是|原因是|优势是|because\b)[^;]*/i)?.[0].trim();
  if (cause && !other?.test(cause)) return cause.replace(/^[,;: ]+/, "");
  const capability = after.match(/^(?:\([^)]{1,48}\))?[, :]\s*((?:支持|适合|可直接|可以|能|[^,;]{1,20}就能)[^;,]+)/)?.[1];
  if (capability && !other?.test(capability)) return capability;
}

export function toolEvidence(answerText:string, brand:Pick<BrandProfile,"name"|"aliases"|"competitors">, discover=true): Evidence[] {
  const prose = answerBody(answerText);
  const self = buildEntityMatcher([brand.name,...brand.aliases]);
  const listed = listedTools(prose);
  const names = new Set(brand.competitors);
  if (discover) for (const item of listed) {
    if (!self?.test(item.name) && !buildEntityMatcher(brand.competitors)?.test(item.name)) names.add(item.name);
  }
  const all = [brand.name,...brand.aliases,...names];
  const results:Evidence[] = [];
  const statements = answerStatements(prose).map(s=>s.trim()).filter(Boolean);
  for (const name of names) {
    const match = buildEntityMatcher([name]);
    if (!match || !match.test(prose)) continue;
    const scoped = subjectText(prose,[name],all);
    const verdict = recommendationVerdict(scoped,match);
    if (verdict==="未提及") continue;
    const lines = statements.filter(s=>match.test(s) && match.test(subjectText(s,[name],all)));
    const direct = lines.find(s=>recommendationVerdict(subjectText(s,[name],all),match)===verdict);
    const structured = listed.find(item=>item.attitude!=="仅提及" &&
      (match.test(item.name) || (!!item.context && item.quote.split("\n").length===3 && match.test(item.quote.split("\n")[1]))))
      ?? listed.find(item=>match.test(item.name));
    const negative = lines.some(s=>/不推荐|不建议|不适合|not recommended|do not recommend/i.test(s));
    const condition = !negative && lines.find(s=>(narrowChoice.test(s) || /如果|仅在|前提是|只有|当.{1,20}时|\b(?:if|provided that)\b/i.test(s)) &&
      !/[?？]|是否|不会|不能|无法|未必/.test(s) &&
      !buildEntityMatcher(all.filter(n=>n!==name))?.test(s) &&
      recommendationClauses(s).some(c=>recommendationVerdict(c.split(/\b(?:if|provided that)\b/i,1)[0],match)==="明确推荐"));
    if (condition && (verdict==="待判断" || direct===condition)) {
      results.push({name,quote:condition,attitude:"条件推荐"});
    } else if (verdict==="明确推荐" && direct) {
      results.push({name,quote:direct,attitude:verdict,reason:reasonInStatement(direct,name,all)});
    } else if (verdict==="明确不推荐" && direct) {
      results.push({name,quote:direct,attitude:verdict});
    } else if (structured && !negative && (verdict==="提及" ||
      (verdict==="待判断" && structured.attitude==="条件推荐" && structured.quote.includes(":如果") && lines.length===1))) {
      const reason = structured.reason;
      results.push({...structured,name,reason:reason && !buildEntityMatcher(all.filter(n=>n!==name))?.test(reason) ? reason : undefined});
    } else if (lines[0]) {
      // A feature label directly attached to a named tool is a use, never an endorsement.
      let feature: string | undefined;
      let quote=direct||lines[0];
      if(!negative && verdict==="提及")for(const line of lines){
        const local=subjectText(line,[name],all);
        const hit=match.exec(local);
        if(!hit||/不支持|不能|无法|并无|没有|未提供|是否|[?？]/.test(line)) continue;
        const label=local.slice(hit.index+hit[0].length).match(/^的?\s*(?:"([^"]{2,18})"|“([^”]{2,18})”|「([^」]{2,18})」)/);
        const value=label?.slice(1).find(Boolean);
        if(value&&/^(?:文本朗读|文字转语音|智能配音|自动字幕|字幕识别|智能抠图|批量导出|一键抠图)$/.test(value)){
          feature=value;
          quote=line;
          break;
        }
      }
      results.push({name,quote,attitude:verdict==="提及"?"仅提及":"待判断",...(feature?{feature,reason:"回答提到的功能 · "+feature}:{})});
    }
  }
  return results;
}

export function rivalRecommendations(row: ProbeResult, brand: Pick<BrandProfile, "name" | "aliases" | "competitors">) {
  if (!row.competitorsMentioned.length) return [];
  return toolEvidence(row.answerText,brand,false).filter(r=>r.attitude==="明确推荐" && row.competitorsMentioned.includes(r.name));
}

export function answerRisk(p: Pick<ProbeResult, "recommendation" | "sentiment">) {
  if (p.recommendation === "信息有误") return "人工标错";
  if (p.recommendation === "明确不推荐") return "明确不推荐";
  return p.sentiment === "negative" ? "负面线索" : "";
}

export function analyzeProbeAnswer(answerText: string, brand: Subject, explicitCitations: string[] = []) {
  const prose = answerBody(answerText);
  return {
    ...inspectProse(prose, brand),
    competitorsMentioned: trackedNames(prose, brand),
    citations: [...new Set([...explicitCitations, ...extractUrlsFromText(answerText, explicitCitations)])],
  };
}

/** Derived display/measurement view. Never overwrite the recorded machine verdict or human note. */
export function effectiveProbe(row: ProbeResult, brand: Subject): ProbeResult {
  const prose = answerBody(row.answerText);
  const automatic = inspectProse(prose, brand);
  const manual = row.humanReview?.verdict;
  const recommendation = manual ? reviewedVerdicts[manual] : automatic.recommendation;
  return {
    ...row,
    ...automatic,
    ...classifyQuestion(brand, { text: row.promptText, questionKind: row.questionKind }),
    recommendation,
    mentioned: manual ? manual !== "absent" : automatic.mentioned,
    rank: manual ? (manual === "correct_recommend" ? automatic.rank ?? automatic.listPosition : null) : automatic.rank,
    sentiment: manual === "absent" ? "neutral" : manual === "not_recommended" ? "negative" :
      manual === "correct_recommend" ? "positive" : automatic.sentiment,
    competitorsMentioned: trackedNames(prose, brand, row.competitorsMentioned, row.answerText.normalize("NFKC")),
  };
}

/** Candidate names are never counted until a user adds one to the tracked list. */
export function competitorCandidates(brand: BrandProfile, rows: ProbeResult[]) {
  const known = new Set([brand.name, ...brand.aliases, ...brand.competitors].map(n => n.trim().normalize("NFKC").toLowerCase()));
  const candidates = [];
  for (const row of rows) {
    if (row.brandId !== brand.id || row.providerMode !== "live") continue;
    const prose = answerBody(row.answerText);
    const structured = listedTools(prose);
    const suggestions = structured.length || /工具|软件/.test(prose)
      ? structured.map(item=>item.name) : inspectQuickAnswer(prose, brand.name).others;
    for (const name of suggestions) {
      const key = name.toLowerCase();
      if (known.has(key) || buildEntityMatcher([...known])?.test(name)) continue;
      known.add(key);
      candidates.push({ name, row });
      if (candidates.length === 5) return candidates;
    }
  }
  return candidates;
}
