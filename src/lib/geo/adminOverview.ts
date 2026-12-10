import { SUPER_ADMIN_EMAIL } from "@/data/pricing";
import type { GeoState } from "@/store/useGeoStore";
import type { MediaChannel, MediaOrder } from "@/types/geo";

type OverviewSource = Pick<GeoState, "adminTenants" | "pricingPlans" | "mediaChannels" |
  "probes" | "engines" | "mediaOrders" | "distributionGateways">;

export type OverviewPeriod = 7 | 30;
export type DailySamples = { day: number; live: number; demo: number };
export type ChartRow = { label: string; value: number };

const channelTypes: MediaChannel["channelType"][] = ["自媒体", "新闻媒体", "海外媒体"];
const orderStages: Record<MediaOrder["status"], string> = {
  pending: "待提交", submitted: "已提交", published: "已发布", cited: "已收录",
};

function midnight(date: Date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime();
}

export function buildAdminOverview(source: OverviewSource, period: OverviewPeriod, now: Date) {
  const days: DailySamples[] = Array.from({ length: period }, (_, i) => ({
    day: midnight(now, i + 1 - period), live: 0, demo: 0,
  }));
  const buckets = new Map(days.map(day => [day.day, day]));
  const start = days[0].day;
  const end = now.getTime();
  const inPeriod = (time: number) => time >= start && time <= end;

  const customers = source.adminTenants.filter(t => t.email.trim().toLowerCase() !== SUPER_ADMIN_EMAIL.toLowerCase());
  const planNames = new Map(source.pricingPlans.map(plan => [plan.id, plan.name]));
  const planCounts = new Map<string, number>();
  for (const customer of customers) {
    const label = planNames.get(customer.planId) ?? "未匹配套餐";
    planCounts.set(label, (planCounts.get(label) ?? 0) + 1);
  }
  const plans = Array.from(planCounts, ([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);

  const engineNames = new Map(source.engines.map(engine => [engine.id, engine.shortName]));
  const engines = new Map<string, { label: string; live: number; demo: number }>();
  let live = 0;
  let demo = 0;
  for (const probe of source.probes) {
    const date = new Date(probe.createdAt);
    if (!inPeriod(date.getTime()) || (probe.providerMode !== "live" && probe.providerMode !== "demo")) continue;
    const day = buckets.get(midnight(date))!;
    const mode = probe.providerMode;
    day[mode]++;
    if (mode === "live") live++;
    else demo++;
    const id = probe.connectionId || probe.engineId;
    const engine = engines.get(id) ?? { label: engineNames.get(id) || probe.engineName, live: 0, demo: 0 };
    engine[mode]++;
    engines.set(id, engine);
  }

  const orders = source.mediaOrders.filter(order => inPeriod(Date.parse(order.createdAt)));
  const enabledGateways = source.distributionGateways.filter(g => g.enabled);
  const passed = enabledGateways.filter(g => g.lastTestOk === true && g.lastTestedAt).length;
  const failed = enabledGateways.filter(g => g.lastTestOk === false && g.lastTestedAt).length;

  return {
    days, live, demo,
    engines: [...engines.values()].sort((a, b) => (b.live + b.demo) - (a.live + a.demo)),
    customers: customers.length,
    active: customers.filter(t => t.status === "active").length,
    newCustomers: customers.filter(t => inPeriod(Date.parse(t.createdAt))).length,
    credits: customers.reduce((sum, t) => sum + t.credits, 0),
    plans,
    channels: channelTypes.map(label => ({ label, value: source.mediaChannels.filter(c => c.channelType === label).length })),
    orderCount: orders.length,
    orderAmount: orders.reduce((sum, order) => sum + order.priceYuan, 0),
    stages: Object.entries(orderStages).map(([status, label]) => ({ label, value: orders.filter(o => o.status === status).length })),
    gateways: [
      { label: "测试通过", value: passed }, { label: "测试失败", value: failed },
      { label: "尚未测试", value: enabledGateways.length - passed - failed },
      { label: "已停用", value: source.distributionGateways.length - enabledGateways.length },
    ],
  };
}
