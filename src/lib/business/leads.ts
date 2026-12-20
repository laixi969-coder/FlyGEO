import { DEFAULT_CREDIT_PACKS } from "@/data/pricing";
import { stages, type Lead, type LeadOverview } from "@/lib/geo/quickCheck";
import { atomic, BusinessError, customer, db, digest, readSetting, rows } from "./database";
import { customerPlans } from "./entitlements";
import {
  budgetUsed,
  checkEngines,
  checkInput,
  dailyLimit,
  day,
  field,
  today,
  type Visit,
} from "./quickChecks";

function insertLead(
  key: string,
  info: Pick<Lead, "source" | "brand" | "contact" | "purpose" | "customerId" | "report" | "concern">,
) {
  const id = digest(key);
  const lead: Lead = {
    ...info,
    id,
    created: Date.now(),
    version: 1,
    status: stages[0],
    owner: "",
    history: [],
  };
  db().prepare("INSERT OR IGNORE INTO sales_leads VALUES(?,?,?)").run(id, lead.created, JSON.stringify(lead));
  return { ok: true };
}
export function book(visit: Visit, raw: Record<string, unknown>) {
  if (raw.consent !== true) throw new BusinessError("请先确认本次联系授权。");
  if (visit.booked) return { ok: true };
  const contact = field(raw.contact, 80, "联系方式", 5);
  if (!/^(?:[+\d][\d ()-]{6,21}|[A-Za-z][\w-]{4,29}|[^\s@]+@[^\s@]+\.[^\s@]+)$/.test(contact))
    throw new BusinessError("请填写可用的电话、微信号或邮箱。");
  const report = visit.report ?? { ...checkInput(raw), slots: [] };
  if (report.slots.some((s) => s.started && Date.now() - s.started < 75000))
    throw new BusinessError("还有模型正在回答，请稍后提交。", 409);
  const count = db()
    .prepare("SELECT count(*) n FROM quick_visits WHERE visitor=? AND booked=1 AND created>=?")
    .get(visit.visitor, Date.now() - day)!;
  if (
    Number(count.n) >= 3 ||
    Number(
      db()
        .prepare("SELECT count(*) n FROM sales_leads WHERE created>=?")
        .get(Date.now() - 60000)!.n,
    ) >= 40
  )
    throw new BusinessError("预约过于频繁，请稍后再试。", 429);
  const purpose =
    raw.purpose === "深度诊断" ? "深度诊断" : raw.purpose === "持续监测" ? "持续监测" : "免费解读";
  const concern =
    typeof raw.concern === "string" && raw.concern.trim()
      ? field(raw.concern.replace(/\s+/g, " "), 300, "核对需求")
      : undefined;
  const key = JSON.stringify([
    "check",
    today(),
    contact.toLowerCase(),
    report.brand,
    report.question,
    purpose,
  ]);
  const result = insertLead(key, {
    source: visit.source,
    brand: report.brand,
    contact,
    purpose,
    report,
    concern,
  });
  db().prepare("UPDATE quick_visits SET booked=1 WHERE id=?").run(visit.id);
  return result;
}

export function requestPlan(customerId: string, raw: Record<string, unknown>) {
  const t = customer(customerId);
  if (!t || t.status !== "active") throw new BusinessError("请重新登录。", 401);
  const plans = customerPlans();
  const pack = (readSetting<typeof DEFAULT_CREDIT_PACKS>("creditPacks") ?? DEFAULT_CREDIT_PACKS).find(
    (p) => p.enabled && p.id === raw.pack,
  );
  const plan = plans.find((p) => p.enabled && p.id === raw.plan);
  const cycle =
    raw.cycle === "monthly"
      ? "月付"
      : raw.cycle === "quarterly"
        ? "季付"
        : raw.cycle === "annual"
          ? "年付"
          : "";
  const purpose = pack
    ? "点数申请 · " + pack.name
    : plan && cycle
      ? "套餐申请 · " + plan.name + " · " + cycle
      : "";
  if (!purpose) throw new BusinessError("该方案暂不可用，请刷新后重试。");
  return insertLead(JSON.stringify(["pricing", today(), customerId, purpose]), {
    customerId,
    source: "客户工作台",
    brand: t.companyName,
    contact: t.email,
    purpose,
  });
}
export function getLeads(
  page: number,
  status = "",
  cursor?: { beforeCreated?: number; beforeId?: string },
): LeadOverview {
  if (status && !stages.some((s) => s === status)) throw new BusinessError("未知跟进状态。");
  const filter = "WHERE (? = '' OR json_extract(data, '$.status') = ?)";
  const since = Date.now() - 30 * day;
  const useCursor =
    cursor && Number.isSafeInteger(cursor.beforeCreated) && typeof cursor.beforeId === "string" && cursor.beforeId.length > 0;
  const leadList = useCursor
    ? rows<Lead>(
        "SELECT data FROM sales_leads " +
          filter +
          " AND (created < ? OR (created = ? AND id < ?)) ORDER BY created DESC, id DESC LIMIT 20",
        status,
        status,
        cursor.beforeCreated!,
        cursor.beforeCreated!,
        cursor.beforeId!,
      )
    : rows<Lead>(
        "SELECT data FROM sales_leads " + filter + " ORDER BY created DESC, rowid DESC LIMIT 20 OFFSET ?",
        status,
        status,
        page * 20,
      );
  return {
    leads: leadList,
    total: Number(
      db()
        .prepare("SELECT count(*) n FROM sales_leads " + filter)
        .get(status, status)!.n,
    ),
    segments: db()
      .prepare(
        `SELECT v.source,s.entry,s.device,count(*) visits,sum(s.available) available,
      sum(v.answered*s.available) answered,
      sum(s.available*(SELECT count(*) FROM quick_calls c WHERE c.visit=v.id)) calls
      FROM quick_visits v JOIN quick_segments s ON v.id=s.visit
      WHERE v.created>=? GROUP BY v.source,s.entry,s.device ORDER BY visits DESC`,
      )
      .all(since) as LeadOverview["segments"],
    channels: db()
      .prepare(
        `WITH traffic AS (SELECT source,count(*) visits,sum(started) started,sum(answered) answered,sum(viewed) viewed,sum(booked) booked,
      sum(EXISTS(SELECT 1 FROM quick_events WHERE visit=quick_visits.id AND action='evidence')) evidence,
      sum(EXISTS(SELECT 1 FROM quick_events WHERE visit=quick_visits.id AND action='share')) shared,
      sum(EXISTS(SELECT 1 FROM quick_events WHERE visit=quick_visits.id AND action='monitor')) monitor,
      sum(EXISTS(SELECT 1 FROM quick_events WHERE visit=quick_visits.id AND action='imported')) imported,
      sum(EXISTS(SELECT 1 FROM quick_events WHERE visit=quick_visits.id AND action='sample')) sample,
      sum((SELECT count(*) FROM quick_calls WHERE visit=quick_visits.id)) calls
      FROM quick_visits WHERE created>=? GROUP BY source),
      sales AS (SELECT json_extract(data,'$.source') source,
        sum(json_extract(data,'$.status')='已报价') quoted,
        sum(json_extract(data,'$.status')='已成交') won
        FROM sales_leads WHERE created>=? AND json_type(data,'$.report')='object' GROUP BY source)
      SELECT traffic.*,coalesce(quoted,0) quoted,coalesce(won,0) won
      FROM traffic LEFT JOIN sales USING(source) ORDER BY visits DESC`,
      )
      .all(since, since) as LeadOverview["channels"],
    engines: checkEngines().map((e) => e.shortName),
    limit: dailyLimit(),
    used: budgetUsed(),
  };
}
export function updateLead(raw: Record<string, unknown>) {
  return atomic(() => {
    const lead = rows<Lead>("SELECT data FROM sales_leads WHERE id=?", field(raw.id, 64, "咨询编号", 64))[0];
    if (!lead) throw new BusinessError("咨询不存在。", 404);
    if (lead.version !== raw.version) throw new BusinessError("记录已更新，请刷新后重试。", 409);
    const status = stages.find((x) => x === raw.status);
    if (!status) throw new BusinessError("请选择跟进状态。");
    const owner = field(raw.owner, 48, "跟进人", 0);
    const note = field(raw.note, 500, "跟进备注", 0);
    if (raw.customerId && !lead.customerId) {
      const id = field(raw.customerId, 180, "客户");
      if (!customer(id)) throw new BusinessError("未找到关联客户。");
      lead.customerId = id;
    }
    lead.owner = owner;
    lead.status = status;
    lead.version++;
    lead.history.unshift({ at: Date.now(), status, owner, note });
    db().prepare("UPDATE sales_leads SET data=? WHERE id=?").run(JSON.stringify(lead), lead.id);
    return lead;
  });
}
