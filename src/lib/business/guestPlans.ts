import { randomUUID } from "node:crypto";
import { atomic, BusinessError, customer, db, secretEqual } from "./database";
import { customerMode } from "./access";
import { personalKeysOnly } from "./entitlements";
import { parseDailyPlan, validStation, protectedNames, questionIssue } from "../geo/samplingPlan";
import type { BrandSnapshot } from "../geo/brandSnapshot";
import { questionForm } from "../geo/questionForm";
import { beijingDay } from "../geo/clientReport";
import { DEMO_BRAND_ID } from "../geo/measurements";
import type { GuestSpec, Station, GuestStatus, Failure, AttemptState, Delivery } from "../geo/guestMonitor";

export const local: Station = { station: "local", city: "" };
export type NodeSite = Station & { owner?: string };
function registry(): (Required<NodeSite> & { token: string })[] {
  const sites = JSON.parse(process.env.FLYGEO_GUEST_STATIONS || "[]");
  if (
    !Array.isArray(sites) ||
    sites.length > 64 ||
    sites.some(
      (s) =>
        !s ||
        !validStation(s.station, s.city) ||
        s.station === "local" ||
        typeof s.token !== "string" ||
        !/^[a-zA-Z0-9_-]{32,160}$/.test(s.token) ||
        typeof s.owner !== "string" ||
        !/^(workspace|customer:[\w-]{1,180})$/.test(s.owner),
    ) ||
    ["token", "station"].some((k) => new Set(sites.map((s) => s[k])).size !== sites.length)
  )
    throw new BusinessError("采集点登记无效。", 503);
  return sites;
}
export function authenticateStation(header: string | null): NodeSite {
  const site = registry().find((s) => secretEqual("Bearer " + s.token, header || ""));
  if (!site) throw new BusinessError("采集点身份无效。", 403);
  return { station: site.station, city: site.city, owner: site.owner };
}
export function allowed(owner: string) {
  if (!customerMode()) return owner === "workspace";
  return (
    owner.startsWith("customer:") &&
    customer(owner.slice(9))?.status === "active" &&
    !personalKeysOnly(owner.slice(9))
  );
}
function sites(owner: string) {
  return [
    local,
    ...registry()
      .filter((s) => s.owner === owner)
      .map(({ station, city }) => ({ station, city })),
  ];
}
export const dayMs = 86400000;
export const dueAt = (day: string, at: string) => Date.parse(day + "T" + at + ":00+08:00");
export const lease = 5 * 60000;
export type PlanRow = {
  id: string;
  spec: string;
  owner: string;
  brand: string;
  state: "active" | "paused" | "cancelled";
  created: number;
  cancelled: number | null;
};
export type Attempt = {
  day: string;
  station: string;
  platform: string;
  question: number;
  started: number;
  state: AttemptState;
  tries: number;
};
function latest(owner: string, brand: string) {
  return db()
    .prepare("SELECT * FROM guest_plans WHERE owner=? AND brand=? ORDER BY created DESC,rowid DESC LIMIT 1")
    .get(owner, brand) as PlanRow | undefined;
}
// Only use brand details already held by this owner. Private names never travel to a station.
export function protectedQuestion(owner: string, brand: string, questions: string[]) {
  if (owner === "workspace") return false;
  const actor = owner.slice(9);
  const org = customer(actor)?.companyName;
  const row = db().prepare("SELECT data FROM brand_snapshots WHERE owner=? AND brand=?").get(actor, brand);
  const profile = row && (JSON.parse(String(row.data)) as BrandSnapshot).brand;
  const names = profile ? [...protectedNames(profile, org), ...profile.competitors] : org ? [org] : [];
  return questions.some((q) => !!questionIssue(q, names));
}
export function scheduleGuest(
  owner: string,
  brand: string,
  input: { daily: unknown; at: string; stations: string[]; approved: boolean },
  now = Date.now(),
) {
  const daily = parseDailyPlan(input.daily);
  const today = beijingDay(now);
  if (!allowed(owner) || brand === DEMO_BRAND_ID || input.approved !== true)
    throw new BusinessError("请使用有托管权限的正式品牌，确认可外发的原题和平台。", 403);
  if (protectedQuestion(owner, brand, daily.questions))
    throw new BusinessError("题目含客户、品牌或受保护的信息。");
  if (daily.questions.some((q) => questionForm(q).followUp)) throw new BusinessError("请排除需要上文的原题。");
  if (typeof input.at !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.at) || daily.through < today)
    throw new BusinessError("请检查北京时间与截止日。");
  const known = sites(owner);
  const stations = input.stations;
  if (
    !Array.isArray(stations) ||
    !stations.length ||
    new Set(stations).size !== stations.length ||
    stations.length * daily.questions.length * daily.platforms.length > 2000
  )
    throw new BusinessError("请选择有效采集点，每日总量最多 2000 项。");
  const spec: GuestSpec = {
    daily,
    at: input.at,
    sites: stations.map((id) => {
      const site = known.find((s) => s.station === id);
      if (!site) throw new BusinessError("未登记此采集点。");
      return site;
    }),
  };
  const data = JSON.stringify(spec);
  return atomic(() => {
    const previous = latest(owner, brand);
    if (previous && previous.state !== "cancelled" && JSON.parse(previous.spec).daily.through >= today) {
      if (JSON.stringify({ ...JSON.parse(previous.spec), firstDay: undefined }) === data) return previous.id;
      throw new BusinessError("已有执行计划，请先停止。", 409);
    }
    if (
      db()
        .prepare(
          "SELECT 1 FROM guest_attempts a JOIN guest_plans p ON p.id=a.plan WHERE p.owner=? AND p.brand=? AND a.day=? LIMIT 1",
        )
        .get(owner, brand, today)
    ) {
      if (daily.through === today)
        throw new BusinessError("今天已经执行过任务，选择明天或以后的截止日即可自动接续。", 409);
      spec.firstDay = beijingDay(now + dayMs);
    }
    const id = randomUUID();
    db()
      .prepare("INSERT INTO guest_plans(id,owner,brand,spec,created,through,state) VALUES(?,?,?,?,?,?,'active')")
      .run(id, owner, brand, JSON.stringify(spec), now, daily.through);
    return id;
  });
}
export function controlGuest(
  owner: string,
  brand: string,
  id: string,
  action: "pause" | "resume" | "cancel",
  now = Date.now(),
) {
  const state = action === "pause" ? "paused" : action === "resume" ? "active" : "cancelled";
  if (state === "active" && !allowed(owner)) throw new BusinessError("当前账户不能托管。", 403);
  atomic(() => {
    if (
      !db()
        .prepare(
          "UPDATE guest_plans SET state=?,cancelled=? WHERE id=? AND owner=? AND brand=? AND state!='cancelled' AND through>=?",
        )
        .run(state, state === "cancelled" ? now : null, id, owner, brand, beijingDay(now)).changes
    )
      throw new BusinessError("计划已变更或已结束。", 409);
    // A browser still opening the site must obtain a fresh ticket after a pause.
    if (state !== "active")
      db()
        .prepare("UPDATE guest_attempts SET state='interrupted',tries=0 WHERE plan=? AND state='opening'")
        .run(id);
  });
}
export function deliveries(owner: string, brand: string, after: number) {
  if (!Number.isSafeInteger(after) || after < 0) throw new BusinessError("回执位置无效。");
  return db()
    .prepare(
      "SELECT seq,plan,observation FROM guest_answers a JOIN guest_plans p ON a.plan=p.id WHERE owner=? AND brand=? AND seq>? ORDER BY seq LIMIT 20",
    )
    .all(owner, brand, after)
    .map(
      (row) =>
        ({
          id: "guest-" + row.plan + "-" + row.seq,
          seq: Number(row.seq),
          observation: JSON.parse(String(row.observation)),
        }) satisfies Delivery,
    );
}

export function attemptState(row: Attempt, now: number): AttemptState {
  if (row.state === "sent" && now - row.started >= lease) return "unknown";
  if (row.state === "opening" && now - row.started >= lease) return "interrupted";
  return row.state;
}
export const persistentBlock = (state: string) =>
  ["login", "verification", "restricted", "limited"].includes(state);
export function guestStatus(owner: string, brand: string, now = Date.now()): GuestStatus {
  const stations = sites(owner).map((site) => {
    const row = db().prepare("SELECT seen,city FROM guest_stations WHERE station=?").get(site.station);
    const busy =
      row &&
      db()
        .prepare("SELECT 1 FROM guest_attempts WHERE station=? AND state IN ('opening','sent') AND started>?")
        .get(site.station, now - lease);
    return { ...site, online: !!row && row.city === site.city && (!!busy || now - Number(row.seen) < 90000) };
  });
  const plan = latest(owner, brand);
  const eligible = allowed(owner);
  if (!plan) return { stations, eligible };
  const deliveries = db()
    .prepare(
      "SELECT COUNT(*) AS total,MAX(seq) AS seq,plan FROM guest_answers a JOIN guest_plans p ON a.plan=p.id WHERE owner=? AND brand=?",
    )
    .get(owner, brand)!;
  const feed = {
    count: Number(deliveries.total),
    last: deliveries.seq ? "guest-" + deliveries.plan + "-" + deliveries.seq : "",
  };
  const spec: GuestSpec = JSON.parse(plan.spec);
  const { at, daily, sites: points } = spec;
  const today = beijingDay(now),
    start = spec.firstDay ?? beijingDay(plan.created);
  const end = Math.min(plan.cancelled ?? now, dueAt(daily.through, at));
  const days = Math.max(0, Math.floor((end - dueAt(start, at)) / dayMs) + 1);
  const size = points.length * daily.questions.length * daily.platforms.length;
  const counts = new Map(
    db()
      .prepare("SELECT day,COUNT(*) AS n FROM guest_attempts WHERE plan=? AND state='collected' GROUP BY day")
      .all(plan.id)
      .map((r) => [String(r.day), Number(r.n)]),
  );
  const history = Array.from({ length: days }, (_, i) => {
    const day = beijingDay(dueAt(start, at) + i * dayMs);
    return { day, due: size, count: counts.get(day) ?? 0 };
  });
  const todayDue = history.at(-1)?.day === today ? size : 0;
  const count = history.reduce((sum, h) => sum + h.count, 0);
  const todayCount = counts.get(today) ?? 0;
  const attempts = db()
    .prepare(
      "SELECT * FROM guest_attempts WHERE plan=? AND (day=? OR state IN ('login','verification','restricted','limited'))",
    )
    .all(plan.id, today) as Attempt[];
  const rows = points.flatMap(({ station }) =>
    daily.platforms.map((platform) => {
      const attemptsHere = attempts.filter((a) => a.station === station && a.platform === platform);
      const success = attemptsHere.filter((a) => a.state === "collected").length;
      const failure = attemptsHere.find((a) => !["opening", "sent", "collected"].includes(attemptState(a, now)));
      return {
        station,
        platform,
        count: success,
        pending: todayDue ? daily.questions.length - success : 0,
        ...(failure
          ? { error: attemptState(failure, now) as Failure, failedQuestion: daily.questions[failure.question] }
          : {}),
      };
    }),
  );
  return {
    eligible,
    stations,
    plan: {
      ...spec,
      feed,
      id: plan.id,
      state: plan.state !== "cancelled" && daily.through < today ? "expired" : plan.state,
      start,
      days,
      due: size * days,
      count,
      today: todayCount,
      todayDue,
      missed: size * days - count - (todayDue - todayCount),
      rows,
      history,
    },
  };
}
