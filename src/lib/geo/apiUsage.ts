// Receipts contain usage metadata only. Monetary values use the workspace's CNY reference rates.
export interface UsageItem {
  kind: "model" | "service";
  provider: string;
  model: string;
  input: number | null;
  output: number | null;
}
export interface UsageReceipt {
  id: string;
  at: number;
  feature: string;
  items: UsageItem[];
}
export interface UsageRate { input: number; output: number }
export type UsageRates = Record<string, UsageRate>;
export type UsageTarget = Pick<UsageItem, "kind" | "provider" | "model">;
export const rateKey = (entry: UsageTarget) => JSON.stringify([entry.kind, entry.provider, entry.model]);

export const serviceTargets: UsageTarget[] = [
  ["DeepSeek", "网页搜索"], ["DeepSeek", "网页读取"], ["博查", "网页搜索"],
  ["Tavily", "网页搜索"], ["Serper", "网页搜索"], ["5118", "长尾词"], ["5118", "需求图谱"],
].map(([provider, model]) => ({ kind: "service", provider, model }));

export function summarizeUsage(receipts: UsageReceipt[], rates: UsageRates, days: number[]) {
  function counters() {
    return { calls: 0, input: 0, output: 0, inputsReported: 0, outputsReported: 0, priced: 0, cost: 0, missingTokens: 0 };
  }
  const total = counters();
  const models = new Map<string, UsageTarget & ReturnType<typeof counters>>();
  const features = new Map<string, ReturnType<typeof counters>>();
  const daily = new Map(days.map(day => [day, counters()]));
  for (const receipt of receipts) {
    const date = new Date(receipt.at);
    const day = daily.get(date.setHours(0, 0, 0, 0));
    if (!day) continue;
    const feature = features.get(receipt.feature) ?? counters();
    features.set(receipt.feature, feature);
    for (const item of receipt.items) {
      const key = rateKey(item);
      const row = models.get(key) ?? { kind: item.kind, provider: item.provider, model: item.model, ...counters() };
      const rate = rates[key];
      const missingTokens = item.kind === "model" && (item.input === null || item.output === null);
      const priced = Boolean(rate && !missingTokens);
      const cost = !priced ? 0 : item.kind === "service" ? rate.input :
        ((item.input ?? 0) * rate.input + (item.output ?? 0) * rate.output) / 1_000_000;
      for (const target of [row, day, feature, total]) {
        target.calls++;
        target.input += item.input ?? 0;
        target.output += item.output ?? 0;
        target.inputsReported += Number(item.input !== null);
        target.outputsReported += Number(item.output !== null);
        target.missingTokens += Number(missingTokens);
        target.priced += Number(priced);
        target.cost += cost;
      }
      models.set(key, row);
    }
  }
  return { total, features: [...features].map(([name, row]) => ({ name, ...row })).sort((a, b) => b.cost - a.cost || b.calls - a.calls), rows: [...models.values()], daily: [...daily].map(([day, row]) => ({ day, ...row })) };
}
