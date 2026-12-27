import {sourceCards,parsePublisherTitles} from "../geo/pressReferences";
import {sealSources} from "./firstPlacement";
import { randomUUID } from "node:crypto";
import { atomic, BusinessError, db } from "./database";
import {
  allowed,
  attemptState,
  dueAt,
  lease,
  persistentBlock,
  protectedQuestion,
  type NodeSite,
  type PlanRow,
  type Attempt,
} from "./guestPlans";
import {
  guestReasons,
  type GuestSpec,
  type Assignment,
  type WorkerRequest,
  type WorkerReply,
} from "../geo/guestMonitor";
import { beijingDay } from "../geo/clientReport";
import {
  conversationId,
  modeOnly,
  officialConversation,
  validConsumerAnswer,
  validObservationTime,
} from "../geo/consumerEvidence";
import { safeLink } from "../geo/sourceLinks";
import type { WebObservation } from "../geo/webObservations";

function claim(node: NodeSite, now: number): Assignment | undefined {
  const { station, city } = node,
    sql = db(),
    day = beijingDay(now);
  if (
    !sql
      .prepare(
        "INSERT INTO guest_stations VALUES(?,?,?) ON CONFLICT(station) DO UPDATE SET seen=excluded.seen WHERE city=excluded.city",
      )
      .run(station, city, now).changes
  )
    throw new BusinessError("采集点不能变更登记地区。", 409);
  if (
    sql
      .prepare("SELECT 1 FROM guest_attempts WHERE station=? AND state IN ('opening','sent') AND started>?")
      .get(station, now - lease)
  )
    return;
  const plans = sql
    .prepare(
      `SELECT p.* FROM guest_plans p WHERE state='active' AND through>=? AND (? IS NULL OR owner=?)
 ORDER BY (SELECT MAX(started) FROM guest_attempts WHERE plan=p.id AND station=?),created`,
    )
    .all(day, node.owner ?? null, node.owner ?? null, station) as PlanRow[];
  for (const plan of plans) {
    const { sites, daily, at, firstDay }: GuestSpec = JSON.parse(plan.spec);
    if (
      (firstDay && day < firstDay) ||
      now < dueAt(day, at) ||
      !sites.some((s) => s.station === station && s.city === city) ||
      !allowed(plan.owner)
    )
      continue;
    const rows = sql
      .prepare(
        "SELECT * FROM guest_attempts WHERE plan=? AND station=? AND (day=? OR state IN ('login','limited','verification','restricted'))",
      )
      .all(plan.id, station, day) as Attempt[];
    const blocked = new Set<string>();
    const used = new Map<string, Attempt>();
    for (const a of rows) {
      used.set(a.platform + "/" + a.question, a);
      const state = attemptState(a, now);
      if (persistentBlock(state) || (a.day === day && state !== "collected" && !canRetry(a, now)))
        blocked.add(a.platform);
    }
    for (const [i, question] of daily.questions.entries())
      for (const platform of daily.platforms) {
        if (blocked.has(platform)) continue;
        const prev = used.get(platform + "/" + i);
        if (prev && !canRetry(prev, now)) continue;
        if (protectedQuestion(plan.owner, plan.brand, [question])) {
          sql.prepare("UPDATE guest_plans SET state='paused' WHERE id=?").run(plan.id);
          return;
        }
        const ticket = randomUUID();
        sql
          .prepare(
            `INSERT INTO guest_attempts(plan,day,station,platform,question,ticket,state,started,tries) VALUES(?,?,?,?,?,?,'opening',?,1)
    ON CONFLICT(plan,day,station,platform,question) DO UPDATE SET ticket=excluded.ticket,started=excluded.started,state='opening',tries=tries+1`,
          )
          .run(plan.id, day, station, platform, i, ticket, now);
        return { ticket, platform, question, day };
      }
  }
}
function canRetry(a: Attempt, now: number) {
  return (
    a.tries < 2 && (attemptState(a, now) === "interrupted" || (a.state === "network" && now - a.started >= 60000))
  );
}

function accept(task: Assignment, node: NodeSite, sent: string, r: WebObservation | undefined, now: number,owner:string,brand:string) {
  if (
    !r ||
    r.question !== task.question ||
    r.platform !== task.platform ||
    r.sentAt !== sent ||
    r.channel !== "official_web" ||
    r.device !== "desktop" ||
    r.session !== "guest" ||
    !validConsumerAnswer(task.question, r.answer) ||
    r.answer.trim().length < 30 ||
    !validObservationTime(r.observedAt) ||
    Date.parse(r.observedAt) < Date.parse(sent) ||
    Date.parse(r.observedAt) > now + 60000 ||
    (r.citations !== undefined &&
      (!Array.isArray(r.citations) || r.citations.length > 200 || r.citations.some((v) => !safeLink(v)))) ||
    [r.mode, r.model].some((v) => v !== undefined && (typeof v !== "string" || v.length > 100))
  )
    return "invalid";
  const sourceUrl = officialConversation(task.platform, r.sourceUrl);
  if (!sourceUrl) return "invalid";
  if (beijingDay(r.observedAt) !== task.day) return "outside_day";
  const references=sourceCards(r.references);
  if(r.references!==undefined&&(!Array.isArray(r.references)||references.length!==r.references.length))return "invalid";
  const titles = parsePublisherTitles(r.publisherTitles);
  if (!titles) return "invalid";
  const observation: WebObservation = {
    ...(titles.length ? { publisherTitles: titles } : {}),
    ...(references.length?{references,pressSeal:sealSources(owner,brand,task.question,task.platform,r.observedAt,references)}:{}),
    question: task.question,
    platform: task.platform,
    sentAt: sent,
    observedAt: r.observedAt,
    answer: r.answer,
    sourceUrl,
    session: "guest",
    device: "desktop",
    channel: "official_web",
    region: node.city || "未核实",
    ...(node.city ? { station: node.station } : {}),
    mode: r.mode,
    model: modeOnly(r.model) ? undefined : r.model,
    citations: r.citations,
  };
  const receipt = JSON.stringify([task.platform, conversationId(sourceUrl)]);
  return db()
    .prepare(
      `INSERT INTO guest_answers(plan,ticket,receipt,observation) SELECT plan,ticket,?,? FROM guest_attempts WHERE ticket=? ON CONFLICT(receipt) DO NOTHING`,
    )
    .run(receipt, JSON.stringify(observation), task.ticket).changes
    ? "collected"
    : "duplicate";
}

export function guestWork(node: NodeSite, request: WorkerRequest, now = Date.now()): WorkerReply {
  return atomic(() => {
    if (request.action === "claim") return { task: claim(node, now) };
    if (!["dispatch", "finish"].includes(request.action) || typeof request.ticket !== "string")
      throw new BusinessError("任务无效。");
    const sql = db();
    const row = sql
      .prepare(
        `SELECT a.*,p.state AS planState,p.spec,p.owner,p.brand FROM guest_attempts a JOIN guest_plans p ON a.plan=p.id WHERE ticket=? AND station=?`,
      )
      .get(request.ticket, node.station);
    if (!row || (node.owner && row.owner !== node.owner)) throw new BusinessError("任务不属于该采集点。", 403);
    const { daily, sites }: GuestSpec = JSON.parse(String(row.spec));
    if (!sites.some((s) => s.station === node.station && s.city === node.city))
      throw new BusinessError("采集点不符。", 403);
    // Duplicate delivery after a lost acknowledgement is safe. Dispatch is never replayed.
    if (request.action === "finish" && row.state !== "sent" && row.state !== "opening") return {};
    if (now - Number(row.started) >= lease) throw new BusinessError("任务已过期。", 409);
    if (request.action === "dispatch") {
      const sent = request.sentAt;
      if (
        row.state !== "opening" ||
        row.planState !== "active" ||
        !allowed(String(row.owner)) ||
        protectedQuestion(String(row.owner), String(row.brand), [daily.questions[Number(row.question)]]) ||
        row.day !== beijingDay(now) ||
        !validObservationTime(sent) ||
        beijingDay(sent) !== row.day ||
        Math.abs(Date.parse(sent) - now) > 60000
      )
        throw new BusinessError("发题授权已失效。", 409);
      sql
        .prepare("UPDATE guest_attempts SET sent=?,state='sent',started=? WHERE ticket=?")
        .run(sent, now, request.ticket);
      return {};
    }
    const task = {
      ticket: request.ticket,
      question: daily.questions[Number(row.question)],
      platform: daily.platforms.find((p) => p === row.platform)!,
      day: String(row.day),
    };
    let state = request.state;
    if (state === "collected") {
      if (row.state !== "sent") throw new BusinessError("没有发题凭据。", 409);
      state = accept(task, node, String(row.sent), request.observation, now,String(row.owner),String(row.brand));
    } else if (
      typeof state !== "string" ||
      !Object.hasOwn(guestReasons, state) ||
      state === "interrupted" ||
      state === "unknown"
    )
      throw new BusinessError("无效采样状态。");
    else if (row.state === "sent" && ["browser", "network"].includes(state)) state = "unknown";
    sql.prepare("UPDATE guest_attempts SET state=? WHERE ticket=?").run(state, request.ticket);
    return {};
  });
}
