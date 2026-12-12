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
  tenantId?: string;
  at: number;
  feature: string;
  items: UsageItem[];
}
export interface UsageRate { input: number; output: number }
export function validUsageRate(rate: unknown): rate is UsageRate {
  if (!rate || typeof rate !== "object") return false;
  const { input, output } = rate as UsageRate;
  return Number.isFinite(input) && input >= 0 && Number.isFinite(output) && output >= 0;
}
export type UsageRates = Record<string, UsageRate>;
export type UsageTarget = Pick<UsageItem, "kind" | "provider" | "model">;
export const rateKey = (entry: UsageTarget) => JSON.stringify([entry.kind, entry.provider, entry.model]);

export const serviceTargets: UsageTarget[] = [
  ["DeepSeek", "网页搜索"], ["DeepSeek", "网页读取"], ["博查", "网页搜索"],
  ["Tavily", "网页搜索"], ["Serper", "网页搜索"], ["5118", "长尾词"], ["5118", "需求图谱"],
].map(([provider, model]) => ({ kind: "service", provider, model }));

export function shiftCalendarDays(time: number, count: number) {
  const date = new Date(time);
  return date.setDate(date.getDate() + count);
}

export function summarizeUsage(receipts: UsageReceipt[], rates: UsageRates, days: number[], until = Infinity) {
  function counters() {
    return { calls: 0, input: 0, output: 0, inputsReported: 0, outputsReported: 0, priced: 0, cost: 0, missingTokens: 0 };
  }
  const total = counters();
  const models = new Map<string, UsageTarget & ReturnType<typeof counters>>();
  const customers = new Map<string, ReturnType<typeof counters>>();
  const features = new Map<string, ReturnType<typeof counters>>();
  const daily = new Map(days.map(day => [day, counters()]));
  for (const receipt of receipts) {
    if (receipt.at > until) continue;
    const date = new Date(receipt.at);
    const day = daily.get(date.setHours(0, 0, 0, 0));
    if (!day) continue;
    const tenantId = receipt.tenantId ?? "";
    const customer = customers.get(tenantId) ?? counters();
    customers.set(tenantId, customer);
    const feature = features.get(receipt.feature) ?? counters();
    features.set(receipt.feature, feature);
    for (const item of receipt.items) {
      const key = rateKey(item);
      const row = models.get(key) ?? { kind: item.kind, provider: item.provider, model: item.model, ...counters() };
      const rate = rates[key];
      const missingTokens = item.kind === "model" && (item.input === null || item.output === null);
      const estimate = !validUsageRate(rate) || missingTokens ? NaN : item.kind === "service" ? rate.input :
        ((item.input ?? 0) * rate.input + (item.output ?? 0) * rate.output) / 1_000_000;
      const priced = Number.isFinite(estimate);
      const cost = priced ? estimate : 0;
      for (const target of [row, day, feature, customer, total]) {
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
  return { total, customers, features: [...features].map(([name, row]) => ({ name, ...row })).sort((a, b) => b.cost - a.cost || b.calls - a.calls), rows: [...models.values()], daily: [...daily].map(([day, row]) => ({ day, ...row })) };
}


export type UsageSummary = ReturnType<typeof summarizeUsage>;

export function compareUsage(current: UsageSummary, previous: UsageSummary) {
  const complete = (s: UsageSummary) => s.total.calls > 0 && s.total.priced === s.total.calls;
  if (!complete(current) || !complete(previous)) return null;
  const delta = current.total.cost - previous.total.cost;
  const oldCosts = new Map(previous.rows.map(row => [rateKey(row), row.cost]));
  const changes = current.rows.map(row => ({ ...row, change: row.cost - (oldCosts.get(rateKey(row)) ?? 0) }));
  // A model that stopped receiving calls can explain a cost decrease.
  const currentKeys = new Set(current.rows.map(rateKey));
  for (const row of previous.rows) {
    if (!currentKeys.has(rateKey(row))) changes.push({ ...row, change: -row.cost });
  }
  changes.sort((a, b) => delta < 0 ? a.change - b.change : b.change - a.change);
  return { delta, percent: previous.total.cost > 0 ? delta / previous.total.cost * 100 : null, driver: changes[0] };
}

const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 6 });
export const formatCost = (value: number) => value > 0 && value < 0.000001 ? "< ¥0.000001" : currency.format(value);
