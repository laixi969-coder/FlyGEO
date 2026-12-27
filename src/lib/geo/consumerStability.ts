import type { ConsumerContext, ConsumerPlatformId, ProbeResult } from "@/types/geo";
import { consumerEntry, consumerReceipt, validConsumerAnswer, validObservationTime } from "./consumerEvidence";
import { distinctSamples } from "./measurements";

const priority = { mixed: 0, consistent: 1, single: 2, unverified: 3, no_evidence: 4 };

type Group = {
  question: string;
  platform: ConsumerPlatformId;
  channel: "official_web" | "official_app";
  session: ConsumerContext["session"];
  region: string;
  station?: string;
  mode: string;
  model: string;
  device: ProbeResult["observationDevice"];
  status: keyof typeof priority;
  missing: string[];
  total: number;
  recommended: number;
  rate: number | null;
  ids: string[];
};

function known(value?: string) {
  const text = value?.trim() ?? "";
  return /^(?:[-—?？]|未知|不详|不明|未填写|无|unknown|unverified|n\/?a|not (?:recorded|shown))$|未(?:记录|显示|核验|核实|验证|查明|知晓|注明|披露|公开|标注|指定|确认|识别)|·\s*(?:官网|应用)对话$/i.test(text) ? "" : text;
}

/** Accept reviewed rows before evidence filtering. Never expose screenshot hashes or session URLs. */
export function consumerStability(brandId: string, samples: ProbeResult[]) {
  const buckets = new Map<string, Group>();
  const candidates = samples.filter(p => p.brandId === brandId && p.providerMode === "live" && consumerEntry(p));
  const distinct = distinctSamples(candidates);
  const duplicates = candidates.length - distinct.length;
  let noEvidence = 0, unverified = 0;
  for (const p of distinct) {
    const platform = consumerEntry(p), channel = p.observationChannel;
    if (!platform || (channel !== "official_web" && channel !== "official_app")) continue;
    const question = p.promptText?.trim(), answer = p.answerText?.trim();
    const context = p.observationContext;
    const missing: string[] = [];
    if (!validConsumerAnswer(question,answer)) missing.push("有效问答");
    if (!validObservationTime(p.createdAt)) missing.push("采样时间");
    if (!missing.length && !consumerReceipt(p)) missing.push("会话凭据");
    const hasEvidence = missing.length === 0;

    const session = context?.session || "unknown";
    const mode = known(context?.mode), region = known(context?.region), device = p.observationDevice;
    const model = /^(?:自动|默认|auto|default)$/i.test(p.model?.trim()) ? "" : known(p.model);
    if (session !== "guest" && session !== "signed_in") missing.push("登录状态");
    if (!region) missing.push("地区");
    if (!mode) missing.push("模式");
    if (!model) missing.push("模型");
    if (device !== "desktop" && device !== "mobile") missing.push("设备");
    if (!p.humanReview && (!p.recommendation || p.recommendation === "待判断")) missing.push("推荐判定");
    if (!hasEvidence) noEvidence++;
    else if (missing.length) unverified++;

    // Two unknown conditions do not establish a match. Retain those observations individually.
    const key = JSON.stringify([platform, channel, question, session, region, context?.station, mode, model, device, missing.length ? p.id : null]);
    let group = buckets.get(key);
    if (!group) {
      group = {
        platform, channel, question, session, region, station:context?.station, mode, model, device, missing,
        status: !hasEvidence ? "no_evidence" : missing.length ? "unverified" : "single",
        ids: [], total: 0, recommended: 0, rate: null,
      };
      buckets.set(key, group);
    }
    group.ids.push(p.id);
    group.total++;
    const hit = p.humanReview ? p.humanReview.verdict === "correct_recommend" : p.recommendation === "明确推荐";
    if (hasEvidence && hit) group.recommended++;
    if (group.total > 1) {
      group.status = group.recommended > 0 && group.recommended < group.total ? "mixed" : "consistent";
      group.rate = Math.round(1000 * group.recommended / group.total) / 10;
    }
  }
  const groups = [...buckets.values()].sort((a, b) => priority[a.status] - priority[b.status]);
  return {
    groups, duplicates, noEvidence, unverified,
    singles: groups.filter(g => g.status === "single").length,
    mixed: groups.filter(g => g.status === "mixed").length,
    repeated: groups.filter(g => g.total > 1).length,
  };
}
