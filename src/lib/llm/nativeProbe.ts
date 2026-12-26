import { extractUrlsFromText, safeLink } from "@/lib/geo/sourceLinks";
import type { LlmCallResult } from "./adapter";

type Row = Record<string, unknown>;
const row = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const items = (v: unknown): Row[] => Array.isArray(v) ? v.map(row) : [];
const partial = "联网探测未取得完整回答，本条未计入统计。";

// Gemini's segment offsets refer to UTF-8 bytes. When both text and a
// position are supplied they must refer to the same visible passage.
function supportsSegment(part:string, segment:Row) {
  const {startIndex=0,endIndex,text}=segment;
  if (text !== undefined && (typeof text !== "string" || !text.trim())) return false;
  if (endIndex===undefined && segment.startIndex===undefined)
    return typeof text === "string" && part.includes(text);
  if (typeof startIndex!=="number" || typeof endIndex!=="number" ||
      !Number.isSafeInteger(startIndex) || !Number.isSafeInteger(endIndex) ||
      startIndex<0 || endIndex<=startIndex || endIndex>Buffer.byteLength(part)) return false;
  const bytes=Buffer.from(part);
  // Continuation bytes cannot be the start or end of a UTF-8 slice.
  if ((bytes[startIndex] & 0xc0)===0x80 || (endIndex<bytes.length && (bytes[endIndex]&0xc0)===0x80)) return false;
  const selected = bytes.toString("utf8",startIndex,endIndex);
  return !!selected.trim() && (text===undefined || selected===text);
}

// The provider must attach a URL to an answer, independently of whether a tool ran.
// Search inventories, model-written Markdown and raw URLs are never provider citations.
export function nativeProbeResult(id: string, raw: unknown): Pick<LlmCallResult, "text" | "citations" | "providerCitations" | "searchEvidence"> {
  const data = row(raw);
  const citations = new Set<string>();
  const cite = (url: unknown) => {
    if (typeof url === "string" && safeLink(url)) citations.add(url.trim());
  };
  const output: string[] = [];
  let searched = false;
  if (id === "gemini") {
    const candidate = items(data.candidates)[0];
    if (candidate?.finishReason !== "STOP") throw Error(partial);
    const parts = items(row(candidate.content).parts);
    for (const part of parts) if (!part.thought && typeof part.text === "string") output.push(part.text);
    const meta = row(candidate.groundingMetadata);
    searched = Array.isArray(meta.webSearchQueries) && meta.webSearchQueries.some(q => typeof q === "string" && !!q.trim());
    const chunks = items(meta.groundingChunks);
    for (const support of items(meta.groundingSupports)) {
      const segment = row(support.segment);
      const index = segment.partIndex === undefined ? 0 : segment.partIndex;
      if (typeof index!=="number" || !Number.isSafeInteger(index) || index<0) continue;
      const part = parts[index];
      if (!part || part.thought || typeof part.text !== "string" || !Array.isArray(support.groundingChunkIndices)) continue;
      if (!supportsSegment(part.text,segment)) continue;
      for (const i of support.groundingChunkIndices) {
        if (Number.isSafeInteger(i) && i >= 0) cite(row(chunks[i]?.web).uri);
      }
    }
  } else if (id === "claude") {
    if (data.stop_reason !== "end_turn" && data.stop_reason !== "stop_sequence") throw Error(partial);
    searched = Number(row(row(data.usage).server_tool_use).web_search_requests) > 0;
    for (const block of items(data.content)) {
      if (block.type === "web_search_tool_result") {
        if (!Array.isArray(block.content)) throw Error("Claude 搜索工具未成功返回，本条未计入统计。");
        if (items(block.content).some(hit => hit.type === "web_search_result")) searched = true;
      }
      if (block.type !== "text" || typeof block.text !== "string" || !block.text.trim()) continue;
      output.push(block.text);
      for (const c of items(block.citations)) if (c.type === "web_search_result_location") cite(c.url);
    }
  } else {
    if (data.status !== "completed" || data.error || data.incomplete_details) throw Error(partial);
    for (const item of items(data.output)) {
      if (item.type === "web_search_call") {
        if (item.status !== "completed") throw Error(partial);
        searched = true;
      }
      if (item.type !== "message" || (item.role && item.role !== "assistant")) continue;
      if (item.status && item.status !== "completed") throw Error(partial);
      for (const part of items(item.content)) {
        if (part.type === "refusal") throw Error(partial);
        if (part.type !== "output_text" || typeof part.text !== "string" || !part.text.trim()) continue;
        output.push(part.text);
        for (const c of items(part.annotations)) {
          // Grok can list every encountered site without a positional reference.
          if (c.type === "url_citation" && typeof c.start_index === "number" && typeof c.end_index === "number" &&
              Number.isSafeInteger(c.start_index) && Number.isSafeInteger(c.end_index) &&
              c.start_index >= 0 && c.end_index > c.start_index && c.end_index <= part.text.length) cite(c.url);
        }
      }
    }
  }
  const text = output.join("\n").trim();
  if (!text) throw Error(partial);
  return {
    text, providerCitations: [...citations],
    citations: [...new Set([...citations, ...extractUrlsFromText(text)])],
    searchEvidence: searched ? "confirmed" : "not_observed",
  };
}
