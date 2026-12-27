import type { DailyPlan, SamplingTask } from "./samplingPlan";
import type { WebObservation } from "./webObservations";

export type Station = { station: string; city: string };
export type GuestSpec = { firstDay?: string; daily: DailyPlan; at: string; sites: Station[] };
export type Assignment = SamplingTask & { ticket: string; day: string };
export type Delivery = { id: string; seq: number; observation: WebObservation };
export const guestReasons = {
  login: "需登录",
  verification: "平台验证",
  payment: "需付费或免费额度耗尽",
  limited: "访问受限",
  restricted: "拒绝访问",
  network: "网络异常",
  browser: "浏览器不可用",
  no_input: "未找到输入框",
  timeout: "等待超时",
  redirect: "跳转站外",
  review: "未取得会话凭证",
  busy: "已有对话",
  overlay: "页面遮挡",
  unconfirmed: "原题未确认",
  duplicate: "会话重复",
  unknown: "发出后中断",
  invalid: "回执校验失败",
  outside_day: "跨日回执",
  interrupted: "发题前中断",
} as const;
export type Failure = keyof typeof guestReasons;
export type AttemptState = Failure | "opening" | "sent" | "collected";
export type GuestStatus = {
  eligible: boolean;
  stations: (Station & { online: boolean })[];
  plan?: GuestSpec & {
    feed: { count: number; last: string };
    id: string;
    state: "active" | "paused" | "cancelled" | "expired";
    start: string;
    days: number;
    due: number;
    count: number;
    today: number;
    todayDue: number;
    missed: number;
    rows: {
      station: string;
      platform: string;
      count: number;
      pending: number;
      error?: Failure;
      failedQuestion?: string;
    }[];
    history: { day: string; due: number; count: number }[];
  };
};
export type WorkerRequest =
  | { action: "claim" }
  | { action: "dispatch"; ticket: string; sentAt: string }
  | { action: "finish"; ticket: string; state: Failure | "collected"; observation?: WebObservation };
export type WorkerReply = { task?: Assignment };
