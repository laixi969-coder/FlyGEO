import type { UserQuestionSource, VoiceChannel } from "@/types/geo";
import { splitCsvLine } from "./diagnostics";

export const voiceChannels: VoiceChannel[] = ["客服咨询", "销售沟通", "用户访谈", "站内搜索", "公开社区"];
export const questionKey = (text: string) => text.normalize("NFKC").trim().toLowerCase();
export type SourceInput = Omit<UserQuestionSource, "brandId" | "id">;
const sourceKey = (s: SourceInput) => JSON.stringify([s.channel, s.reference.trim(), questionKey(s.text)]);

export function parseSourceFile(content: string): SourceInput[] {
  const lines: string[] = [];
  let record = "", quoted = false;
  for (const line of content.replace(/^\uFEFF/,"").split(/\r?\n/)) {
    record = record ? record + "\n" + line : line;
    for (const char of line) if (char === '"') quoted = !quoted;
    if (!quoted) { if (record.trim()) lines.push(record); record = ""; }
  }
  if (quoted) throw new Error("CSV 中有未闭合的引号。");
  const header = splitCsvLine(lines.shift() || "");
  for (const field of ["用户原话","核心词","来源渠道","来源编号或链接","提问日期"]) {
    if (!header.includes(field)) throw new Error("CSV 缺少列：" + field);
  }
  return lines.map((line, i) => {
    const cells = splitCsvLine(line);
    if (cells.length !== header.length) throw new Error("CSV 第 " + (i+2) + " 行列数与表头不符。");
    const get = (key: string) => cells[header.indexOf(key)] || "";
    return { text:get("用户原话"), core:get("核心词"), longTail:get("长尾词"), channel:get("来源渠道") as VoiceChannel,
      reference:get("来源编号或链接"), observedOn:get("提问日期") };
  });
}

export function collectSources(brandId: string, existing: UserQuestionSource[], input: SourceInput[], makeId: () => string) {
  const seen = new Set(existing.filter(s => s.brandId === brandId).map(sourceKey));
  const fresh: UserQuestionSource[] = [];
  for (const row of input) {
    const text = row.text.trim(), core = row.core.trim(), reference = row.reference.trim();
    if (!text || !core || !reference || !voiceChannels.includes(row.channel)) throw new Error("请填写原话、核心词和可回查的来源编号或链接。");
    if (text.length > 3000 || core.length > 160 || reference.length > 2000) throw new Error("单条原话、核心词或来源过长，请分条录入。");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.observedOn) || !Number.isFinite(Date.parse(row.observedOn)) || new Date(row.observedOn).toISOString().slice(0,10) !== row.observedOn) throw new Error("请填写有效的原话日期。");
    if (row.channel === "公开社区") {
      let url: URL | undefined;
      try { url = new URL(reference); } catch { /* A public post needs a link. */ }
      if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("公开社区来源需要可回查的网页链接。");
    }
    const key = sourceKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push({ id: makeId(), brandId, core, text, longTail:row.longTail?.trim().slice(0,500), channel:row.channel, reference, observedOn:row.observedOn });
  }
  return fresh;
}

export function groupSources(rows: UserQuestionSource[]) {
  const groups = new Map<string, UserQuestionSource[]>();
  for (const row of rows) {
    const key = questionKey(row.core);
    const current = groups.get(key);
    if (current) current.push(row); else groups.set(key, [row]);
  }
  return [...groups.values()].map(group => {
    const sorted = group.sort((a,b) => b.observedOn.localeCompare(a.observedOn));
    const references = new Set(sorted.map(s => JSON.stringify([s.channel,s.reference])));
    return { core:sorted[0].core, latest:sorted[0].observedOn, references:references.size, rows:sorted };
  }).sort((a,b) => b.references-a.references || b.latest.localeCompare(a.latest));
}
