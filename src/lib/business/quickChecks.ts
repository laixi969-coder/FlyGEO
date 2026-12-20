import { randomBytes } from "node:crypto";
import { DEFAULT_TEXT_ENGINES } from "@/data/engines";
import { callTextEngine, isEngineLive } from "@/lib/llm/adapter";
import { inspectQuickAnswer, namesBrand, type CheckAnswer, type CheckReport } from "@/lib/geo/quickCheck";
import { safeLink } from "@/lib/geo/sourceLinks";
import { logEvent } from "@/lib/server/logger";
import { atomic, BusinessError, db, digest } from "./database";

export const day = 86400000;
export const today = () => Math.floor(Date.now() / day) * day;
export function dailyLimit() {
  const n = Number(process.env.FLYGEO_CHECK_DAILY_CALLS ?? 100);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}
export function checkEngines() {
  const ids = new Set((process.env.FLYGEO_CHECK_ENGINES || "").split(",").map((x) => x.trim()));
  return [...ids]
    .flatMap((id) => DEFAULT_TEXT_ENGINES.filter((e) => e.id === id && e.id !== "ollama" && isEngineLive(e)))
    .slice(0, 2);
}
export function field(raw: unknown, max: number, label: string, min = 1) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s.length < min || s.length > max || /[\p{Cc}\p{Cf}]/u.test(s))
    throw new BusinessError("请检查" + label + "，长度应为 " + min + "–" + max + " 个字符。");
  return s;
}
export function checkInput(raw: Record<string, unknown>) {
  const brand = field(raw.brand, 48, "品牌名称", 2);
  const service = field(raw.service, 48, "主营业务");
  const region = field(raw.region, 24, "目标地区");
  const question = field(
    typeof raw.question === "string" ? raw.question.replace(/\s+/g, " ") : "",
    180,
    "检测问题",
    6,
  );
  if (!/[\p{L}\d]/u.test(brand) || brand.normalize("NFKC").trim().length < 2)
    throw new BusinessError("请填写可识别的品牌名。");
  if (namesBrand(question, brand)) throw new BusinessError("请删掉问题里的品牌名，再观察自然推荐。");
  if (
    !/推荐|哪些|哪家|选|比较|口碑|靠谱|供应商|品牌|公司|服务商|有什么|怎么样|找谁|哪里|哪款|购买|买|哪种|哪几|团队|有没有|有.{1,40}吗/.test(
      question,
    ) ||
    /https?:|www\.|@|1[3-9]\d{9}/i.test(question)
  )
    throw new BusinessError("请填写购买或选择服务商的问题，不要包含网址、手机或邮箱。");
  return { brand, service, region, question };
}
export type Visit = { id: string; source: string; visitor: string; report?: CheckReport; booked: boolean };
export function createVisit(visitor: string, tag: unknown, segment:{entry:unknown;device:unknown;available:boolean}) {
  const now = Date.now();
  const source = typeof tag === "string" && /^[\p{L}\d_-]{1,32}$/u.test(tag) ? tag : "直接访问";
  const token = randomBytes(32).toString("hex");
  atomic(() => {
    const sql = db();
    sql.prepare("DELETE FROM quick_events WHERE at<?").run(now - 31 * day);
    sql.prepare("DELETE FROM quick_calls WHERE at<?").run(now - 31 * day);
    sql.prepare("DELETE FROM quick_segments WHERE visit IN (SELECT id FROM quick_visits WHERE created<?)").run(now-31*day);
    sql.prepare("DELETE FROM quick_visits WHERE created<?").run(now - 31 * day);
    sql.prepare("UPDATE quick_visits SET data=NULL WHERE created<? AND data IS NOT NULL").run(now - day);
    if (
      Number(sql.prepare("SELECT count(*) n FROM quick_visits WHERE created>=?").get(now - 60000)!.n) >= 240
    )
      throw new BusinessError("访问较多，请一分钟后重试。", 429);
    sql
      .prepare("INSERT INTO quick_visits(id,visitor,source,created) VALUES(?,?,?,?)")
      .run(digest(token), visitor, source, now);
    sql
      .prepare("INSERT INTO quick_segments VALUES(?,?,?,?)")
      .run(
        digest(token),
        segment.entry === "form" ? "表单" : "首屏诊断",
        segment.device === "mobile" ? "窄屏" : "桌面",
        Number(segment.available),
      );
  });
  return token;
}
export function visitFor(id: string, visitor: string): Visit {
  const row = db()
    .prepare("SELECT * FROM quick_visits WHERE id=? AND visitor=? AND created>=?")
    .get(id, visitor, Date.now() - day);
  if (!row) throw new BusinessError("本次快检已过期，请重新开始。", 410);
  return {
    id,
    visitor,
    source: String(row.source),
    report: row.data ? JSON.parse(String(row.data)) : undefined,
    booked: Boolean(row.booked),
  };
}
export function saveReport(visit: Visit, report: CheckReport) {
  db()
    .prepare("UPDATE quick_visits SET data=?,started=?,answered=? WHERE id=?")
    .run(
      JSON.stringify(report),
      Number(report.slots.length > 0),
      Number(report.slots.some((s) => s.answer)),
      visit.id,
    );
}
export function startCheck(visit: Visit, raw: Record<string, unknown>) {
  const input = checkInput(raw);
  if (visit.report) {
    if (Object.entries(input).some(([key, value]) => visit.report![key as keyof typeof input] !== value))
      throw new BusinessError("问题已提交，请重新开始。", 409);
    return visit.report;
  }
  const slots = checkEngines().map((e) => ({ id: e.id, name: e.shortName, attempts: 0 }));
  if (!slots.length || dailyLimit() === 0) throw new BusinessError("当前未开放实测，可申请人工解读。", 503);
  if (
    raw.confirmedEngines !== undefined &&
    JSON.stringify(raw.confirmedEngines) !== JSON.stringify(slots.map((s) => s.name))
  ) {
    throw new BusinessError("可用模型已更新，请刷新并重新确认。", 409);
  }
  const report = { ...input, slots };
  saveReport(visit, report);
  return report;
}

export function budgetUsed() {
  return Number(db().prepare("SELECT count(*) n FROM quick_calls WHERE at>=?").get(today())!.n);
}

// Claim one engine at a time. Never keep a SQLite transaction open across a model call.
export async function runSlot(
  id: string,
  visitor: string,
  target: string,
  retry: boolean,
  invoke = callTextEngine,
) {
  const claim = atomic(() => {
    const visit = visitFor(id, visitor);
    const report = visit.report;
    const slot = report?.slots.find((s) => s.id === target);
    if (!slot || !report) throw new BusinessError("该模型未参与本次快检。");
    const now = Date.now();
    if (slot.answer) return { cached: slot };
    if (slot.started && now - slot.started < 75000)
      throw new BusinessError("该模型仍在回答，请稍后查看。", 409);
    if (slot.attempts >= 2 || (slot.attempts > 0 && !retry))
      throw new BusinessError("本次请求已经处理，请查看检测结果。", 409);
    const engine = checkEngines().find((e) => e.id === target);
    if (!engine) throw new BusinessError("该模型暂时不可用。", 503);
    if (budgetUsed() >= dailyLimit())
      throw new BusinessError("今天的免费实测额度已用完，请稍后再试或预约人工解读。", 429);
    const used = db()
      .prepare("SELECT count(*) n FROM quick_calls WHERE visitor=? AND at>=?")
      .get(visitor, today())!;
    if (Number(used.n) >= 6) throw new BusinessError("今天已达到访客实测上限，请明天再试。", 429);
    db().prepare("INSERT INTO quick_calls VALUES(?,?,?)").run(id, visitor, now);
    slot.started = now;
    slot.attempts++;
    slot.failed = false;
    saveReport(visit, report);
    return { engine, input: report, now };
  });
  if (claim.cached) return claim.cached;
  const { engine, input, now } = claim;
  let answer: CheckAnswer | undefined;
  try {
    const res = await invoke({
      engine,
      userPrompt: input.question,
      systemPrompt:
        "仅回答用户关于购买、筛选品牌或服务商的问题。请客观回答，只有有依据时才推荐，不确定时明确说明。若列举公司，每行一个名称并说明理由。附可核实的来源。正文不超过 400 字。",
      temperature: 0.3,
      maxTokens: 1200,
      probeSearch: true,
      timeoutMs: 55000,
    });
    const text = res.text.trim();
    if (text && text.length <= 12000)
      answer = {
        engine: engine.shortName,
        model: res.model.slice(0, 120),
        at: Date.now(),
        text,
        ...inspectQuickAnswer(text, input.brand),
        search:
          res.searchEvidence === "confirmed"
            ? "已确认检索"
            : res.searchEvidence === "not_observed"
              ? "未观测到检索"
              : "检索状态未核验",
        sources: res.citations.filter((url) => url.length <= 1024 && safeLink(url)).slice(0, 8),
      };
  } catch (err) {
    /* Provider errors may contain private upstream details; log redacted error server-side only. */
    logEvent("warn", "quick_check.slot_failed", { engineId: engine.id, error: err });
  }
  return atomic(() => {
    const current = visitFor(id, visitor);
    const report = current.report!;
    const slot = report.slots.find((s) => s.id === target)!;
    if (slot.started !== now) throw new BusinessError("请求已更新。", 409);
    delete slot.started;
    slot.answer = answer;
    slot.failed = !answer;
    saveReport(current, report);
    return slot;
  });
}
