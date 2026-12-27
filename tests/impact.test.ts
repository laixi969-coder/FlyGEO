import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { applyMigrations, rollbackMigration } from "../src/lib/business/schemaMigrations";
import { brand as fixture, host, jsonPost, local, localWorkspace } from "./fixtures";
import { GET, POST } from "../src/app/api/geo/referral/route";
import { POST as register } from "../src/app/api/geo/referral/outcomes/route";
import { businessSummary, registerOutcome } from "../src/lib/business/referrals";
import { impactData, impactCsv, impactSpan, type ImpactSource } from "../src/lib/geo/impact";
import type { BrandProfile, MonitorPrompt, ProbeResult } from "../src/types/geo";
const now = Date.parse("2025-02-28T08:00:00Z");
const brand: BrandProfile = {
  ...fixture,
  identity: "brand_owner",
  market: "domestic",
  createdAt: "2025-01-01",
  updatedAt: "2025-01-01",
  name: "青岚",
  competitors: ["浅湾"],
  website: "https://www.qinglan.example",
};
const q = "办公室买咖啡机推荐什么品牌？";
const recommended = "首选青岚，适合办公室。";
const other = "优先推荐浅湾，适合办公室。";

test("v5 旧订单升级后金额未知，金额以整分保存，回退不得丢失已登记金额", () => {
  const sql = new DatabaseSync(":memory:");
  try {
    applyMigrations(sql);
    rollbackMigration(sql, 5);
    sql.exec(
      "INSERT INTO referral_outcomes(brand_id,kind,reference,at,authorized_at) VALUES('legacy','order','OLD',1,1)",
    );
    applyMigrations(sql);
    applyMigrations(sql);
    const paid = () => sql.prepare("SELECT paid_fen FROM referral_outcomes WHERE reference='OLD'").get()?.paid_fen;
    assert.equal(paid(), null);
    assert.throws(() => sql.exec("UPDATE referral_outcomes SET paid_fen=1.5"), /CHECK/);
    sql.exec("UPDATE referral_outcomes SET paid_fen=1234");
    assert.throws(() => rollbackMigration(sql, 5), /订单金额/);
    assert.equal(paid(), 1234);
  } finally {
    sql.close();
  }
});
function answer(round: number, text: string, edits: Partial<ProbeResult> = {}): ProbeResult {
  return {
    id: "a" + round,
    brandId: brand.id,
    promptId: q,
    promptText: q,
    engineId: "qwen",
    engineName: "千问",
    model: "qwen-live",
    observationChannel: "api",
    providerMode: "live",
    retrievalMode: "web",
    searchEvidence: "confirmed",
    promptProtocol: q,
    protocolHash: "one",
    sampleIndex: 1,
    plannedPerPrompt: 1,
    roundId: "r" + round,
    createdAt: new Date(now - (5 - round) * 86400000).toISOString(),
    answerText: text,
    mentioned: false,
    rank: null,
    sentiment: "neutral",
    competitorsMentioned: [],
    citations: [],
    latencyMs: 1,
    ...edits,
  };
}
function source(probes: ProbeResult[], questions = [q]): ImpactSource {
  return {
    brand,
    prompts: questions.map((text) => ({ id: text, brandId: brand.id, text, enabled: true }) as MonitorPrompt),
    probes,
    actionItems: [],
    articles: [],
    probeRuns: [],
  };
}
test("启用的自然问法单列新获荐、下降、平台引用和对手，未配对题只进本期", () => {
  const second = "办公室买哪款？",
    named = "青岚怎么样？";
  const row = answer(3, recommended, { providerCitations: ["https://guide.qinglan.example/a"] });
  const data = impactData(
    source(
      [
        answer(1, other),
        answer(2, other),
        row,
        { ...row, id: "copy" },
        answer(4, other, { promptText: second }),
        answer(5, recommended, { promptText: named }),
        { ...row, id: "demo", providerMode: "demo" },
        { ...row, id: "off", promptText: "停用题" },
        { ...row, id: "wrong", brandId: "other" },
      ],
      [q, second, named, q],
    ),
    7,
    now,
  );
  const [rec, , , cited] = data.metrics;
  assert.deepEqual([data.surface, data.sampled, data.cards.length, data.matched], ["api", 3, 3, 1]);
  assert.deepEqual([rec.total, rec.count, rec.before.count, rec.after.count, rec.delta], [2, 1, 0, 1, 100]);
  assert.equal(data.alerts[0].status, "本轮新获荐");
  assert.equal(data.alerts[0].series.length, 3);
  assert.equal(cited.count, 1);
  assert.equal(data.rivals[0].delta, -100);
  assert.equal(data.entries[0].delta, 100);
  assert.match(impactCsv(data), /本轮新获荐/);
  const fall = impactData(source([answer(1, recommended), answer(2, other)]), 7, now);
  assert.equal(fall.alerts[0].status, "推荐减少");
  assert.equal(fall.metrics[0].delta, -100);
});
test("模型切换、最近轮次失败或冲突、题型漂移不构造增长或复活旧胜出", () => {
  const a = answer(1, other),
    b = answer(2, recommended);
  for (const rows of [
    [a, { ...b, model: "changed" }],
    [a, { ...b, connectionId: "openrouter" }],
    [a, { ...b, questionKind: "brand" as const }],
    [a, b, { ...b, id: "collision", answerText: other }],
  ]) {
    const data = impactData(source(rows), 7, now, "api");
    assert.equal(data.metrics[0].delta, null);
    assert.ok(data.cards[0].reason);
  }
  const data = impactData(
    {
      ...source([a, b]),
      probeRuns: [
        {
          brandId: brand.id,
          id: "r3",
          protocol: "one",
          at: answer(3, other).createdAt,
          prompts: [{ id: q, text: q }],
          targets: [{ id: "qwen", model: "qwen-live" }],
          repeats: 1,
          failed: [{ slot: 0, reason: "超时" }],
          attempts: [],
        },
      ],
    },
    7,
    now,
    "api",
  );
  assert.equal(data.current.length, 0);
  assert.equal(data.metrics[0].percent, null);
  assert.match(data.cards[0].reason, /失败/);
});
test("访客仅同一入口同条件相邻周期配对，缺席与未知条件不填零", () => {
  const span = impactSpan(now, 7);
  assert.equal(new Date(span.from).toISOString(), "2025-02-21T16:00:00.000Z");
  const rows = Array.from({ length: 6 }, (_, i) =>
    answer(i, i < 3 ? other : recommended, {
      observationChannel: "official_web",
      consumerPlatform: "qwen",
      observationUrl: "https://www.qianwen.com/chat/abc" + i,
      observationContext: { session: "guest", region: "上海", mode: "联网" },
      observationDevice: "desktop",
      createdAt: new Date(span.from + (i - 3) * 86400000).toISOString(),
    }),
  );
  const data = impactData(source([...rows, answer(5, other, { id: "other-api" })]), 7, now);
  assert.equal(data.surface, "official_web");
  assert.equal(data.metrics[0].delta, 100);
  assert.equal(data.current.length, 3);
  for (const patch of [
    { model: "未知" },
    { observationDevice: "mobile" as const },
    { observationChannel: "official_app" as const },
    { observationUrl: rows[4].observationUrl },
    { observationContext: undefined },
  ]) {
    assert.equal(impactData(source([...rows.slice(0, 5), { ...rows[5], ...patch }]), 7, now).metrics[0].delta, null);
  }
  assert.equal(impactData(source(rows), 0, now).metrics[0].delta, null);
});
test("金额按分计，重复入账及改写被拦截，摘要不暴露凭据，不混用未关联订单和其他客户", async () => {
  localWorkspace();
  const brandId = "receipts",
    visitId = randomUUID();
  await POST(
    jsonPost("/api/geo/referral", { brandId, visitId, referrer: "https://chatgpt.com/", landingPath: "/hidden" }),
  );
  const order = { brandId, visitId, authorized: true, kind: "order", reference: "ORDER-ONE" };
  const post = (body: object) => register(jsonPost("/api/geo/referral/outcomes", body));
  const get = (days: string) =>
    GET(new Request(local + "/api/geo/referral?brandId=" + brandId + "&summaryDays=" + days, { headers: { host } }));
  for (const paidFen of [-4, 0, 0.01, "100", 1e15]) assert.equal((await post({ ...order, paidFen })).status, 400);
  assert.equal((await post({ ...order, kind: "lead", paidFen: 123 })).status, 400);
  assert.equal((await post(order)).status, 200);
  assert.equal((await (await get("7")).json()).current.paidFen, null);
  const priced = { ...order, paidFen: 19991, visitId: undefined };
  assert.equal((await (await post(priced)).json()).result, "priced");
  assert.equal((await (await post(priced)).json()).result, "duplicate");
  assert.equal((await post({ ...priced, paidFen: 999 })).status, 409);
  registerOutcome({ ...priced, reference: "NOT-LINKED" });
  const result = await (await get("7")).json();
  assert.deepEqual(
    [
      result.current.visits,
      result.current.linkedOrders,
      result.current.pricedOrders,
      result.current.paidFen,
      result.current.unmatched,
    ],
    [1, 1, 1, 19991, 1],
  );
  assert.doesNotMatch(JSON.stringify(result), /ORDER-ONE|NOT-LINKED|hidden|ref-|visitId/);
  assert.equal(businessSummary(brandId, "else", 7).current.paidFen, null);
  assert.equal((await get("13")).status, 400);
});

test("最新两轮同刻不能凭导入顺序选出好成绩，失败记录要显示待补测", () => {
  const a = answer(2, other),
    b = answer(3, recommended, { createdAt: a.createdAt });
  for (const list of [
    [a, b],
    [b, a],
  ]) {
    const data = impactData(source(list), 7, now, "api");
    assert.equal(data.metrics[0].percent, null);
    assert.equal(data.cards[0].status, "待补测");
    assert.match(data.cards[0].reason, /先后/);
  }
});

test("从官网数据切换入口时不能合并应用回执或算入 API 样本", () => {
  const row = answer(2, recommended, {
    observationChannel: "official_web",
    consumerPlatform: "qwen",
    observationUrl: "https://www.qianwen.com/chat/abc2",
  });
  const data = source([row, { ...row, id: "replay", observationChannel: "official_app" }, answer(4, other)]);
  assert.equal(impactData(data, 7, now, "official_app").current.length, 0);
  assert.equal(impactData(data, 7, now, "official_web").current.length, 1);
  assert.equal(impactData(data, 7, now, "api").metrics[0].count, 0);
});

test("对照摘要只用本版授权样本，不以旧版可比结果掩盖最新的缺测", async () => {
  const { reportIndex } = await import("../src/lib/geo/clientReport");
  const template = {
    channel: "api" as const,
    platform: "qwen" as const,
    model: "qwen",
    date: "2025-01-14",
    rank: null,
    mentioned: false,
    recommendation: "未提及" as const,
    answer: "内部信息",
    conversation: "",
    links: [],
    providerLinks: [],
  };
  const review = {
    date: "2025-01-16",
    page: "https://sample.example",
    linked: true,
    reason: "",
    title: "稿件",
    citation: "未命中" as const,
    before: [template],
    after: [{ ...template, date: "2025-01-15", mentioned: true, recommendation: "明确推荐" as const }],
  };
  const opts = {
    platformIds: ["qwen" as const],
    issuer: "",
    mode: "fixed" as const,
    expires: 3e12,
    notes: false,
    originals: false,
    conversations: false,
    retests: true,
  };
  const rec = (retests: (typeof review)[], delivery = opts) =>
    reportIndex({
      brand: "青岚",
      delivery,
      questions: [
        { kind: "自然发现", text: q, enabled: true, samples: [], core: "", longTail: "", intent: "", retests },
      ],
    }).questions[0].receipt;
  assert.equal(rec([review])?.delta, 100);
  assert.doesNotMatch(JSON.stringify(rec([review])), /内部信息|example/);
  assert.equal(rec([review], { ...opts, retests: false }), undefined);
  assert.equal(rec([review, { ...review, date: "2025-01-18", reason: "缺样" }]), undefined);
  assert.equal(rec([{ ...review, after: [{ ...review.after[0], date: "2025-01-10" }] }]), undefined);
});

test("有推荐也有劝退时保留两侧证据，不能用获荐遮住负面意见", () => {
  const a = answer(4, recommended, { plannedPerPrompt: 2 });
  const b = answer(4, "青岚不适合这一规模。", {
    id: "neg",
    sampleIndex: 2,
    plannedPerPrompt: 2,
    humanReview: { verdict: "not_recommended", note: "", reviewedAt: new Date(now).toISOString() },
  });
  const data = impactData(source([a, b]), 7, now);
  assert.equal(data.metrics[0].percent, 50);
  assert.equal(data.alerts[0].status, "推荐有分歧");
  assert.equal(data.alerts[0].negatives[0].id, "neg");
});

test("场景词贯穿快速导入、词表分解、客户报告和 CSV。同一核心词下的不同问法全部保留", async () => {
  const { parseKeywordImport } = await import("../src/lib/geo/diagnostics");
  const { extractEntriesFromRows, decomposeKeywordsRuleBased } = await import("../src/lib/geo/keywordDecomposer");
  const { promptTerms, sceneWords, directoryIndex, directoryCsv } = await import("../src/lib/geo/keywordDirectory");
  const { makeClientReport, reportIndex } = await import("../src/lib/geo/clientReport");
  const table = [
    ["关键词", "核心词", "长尾词", "场景词", "提问原文"],
    ["咖啡机", "咖啡机", "小型办公室咖啡机", "小团队、公司茶水间", q],
    ["咖啡机", "咖啡机", "家用咖啡机的保养", "家庭、保养", "家用咖啡机怎么保养？"],
  ];
  const list = parseKeywordImport(table.map((row) => row.join(",")).join("\n"), brand.name);
  assert.equal(list.length, 2);
  const items = decomposeKeywordsRuleBased({
    entries: extractEntriesFromRows(table),
    brand,
    scopeName: "咖啡机",
    scopeType: "category",
    sourceKind: "import_paste",
    defaultSourceLabel: "合成",
  }).items;
  assert.deepEqual(items.map((i) => i.sceneKeywords).sort(), ["小团队、公司茶水间", "家庭、保养"].sort());
  const prompts = list.map((p, i) => ({
    ...source([]).prompts[0],
    ...p,
    id: "p" + i,
    enabled: !i,
    originalSources: i ? undefined : ["s1", "s1", "s2"],
  }));
  const shared = reportIndex(makeClientReport(brand, prompts, [])).questions;
  assert.equal(shared[0].originalCount, 2);
  assert.deepEqual(sceneWords(shared[0]), ["小团队", "公司茶水间"]);
  assert.equal(shared[1].enabled, false);
  const rows = shared.map((r) => ({
    ...r,
    source: "来源",
    originalCount: r.originalCount ?? 0,
    status: "候选",
    observations: "待测",
  }));
  const idx = directoryIndex(rows);
  assert.deepEqual(
    [idx.facets.keyword.size, idx.facets.tail.size, idx.facets.scene.size, idx.facets.voice.size],
    [1, 2, 4, 1],
  );
  assert.match(directoryCsv(rows), /家用咖啡机怎么保养/);
  const unknown = promptTerms(
    { ...prompts[0], coreKeyword: "", text: "怎么选？", longTailKeyword: "", sceneKeywords: undefined },
    ["不存在的品类"],
  );
  assert.equal(unknown.core, "");
  assert.deepEqual(sceneWords(unknown), []);
});

test("附录仅含本品牌词和原话，重复来源不加热度，默认授权不泄露，CSV 防公式", async () => {
  const { extraTerms, directoryCsv, extraRows } = await import("../src/lib/geo/keywordDirectory");
  const { makeClientReport, forDelivery, reportIndex } = await import("../src/lib/geo/clientReport");
  const voice = {
    id: "internal",
    brandId: brand.id,
    reference: "SECRET-VISIT",
    text: "如何预约上门维修？",
    core: "维修",
    observedOn: "2025-02-01",
    channel: "客服咨询" as const,
  };
  const inventory = extraTerms(brand.id, {
    prompts: [],
    keywordAssets: [],
    keywordPools: { [brand.id]: { neutral: ["=formula"], negative: [], event: [] } },
    questionSources: [
      voice,
      { ...voice, id: "duplicate" },
      { ...voice, id: "two", reference: "SECRET-CASE" },
      { ...voice, brandId: "else", text: "隔壁品牌" },
    ],
  });
  const full = { ...makeClientReport(brand, [], []), inventory };
  const options = { issuer: "", notes: false, conversations: false, originals: false };
  assert.equal(inventory.length, 2);
  assert.equal(inventory[1].originalCount, 2);
  assert.equal(reportIndex(forDelivery(full, options)).inventory, undefined);
  const allowed = reportIndex(forDelivery(full, { ...options, inventory: true }));
  assert.equal(allowed.inventory?.length, 2);
  assert.doesNotMatch(JSON.stringify(allowed), /SECRET|internal|隔壁品牌/);
  assert.match(directoryCsv(extraRows(inventory)), /'=formula/);
});

test("口语和短问按原文保存，省略对象的追问不能抬高自然推荐，补全是另一题", async () => {
  const { parseKeywordImport } = await import("../src/lib/geo/diagnostics");
  const { questionForm, shortSuggestions } = await import("../src/lib/geo/questionForm");
  const { extractEntriesFromRows, decomposeKeywordsRuleBased } = await import("../src/lib/geo/keywordDecomposer");
  const { makeClientReport, reportIndex } = await import("../src/lib/geo/clientReport");
  const { summarizeProbeEvidence } = await import("../src/lib/geo/measurements");
  const cases = ["贵吗", "咋选", "多少钱", "那这个呢", "有便宜点的吗", "咖啡机咋选", "咖啡机，贵吗"];
  for (const text of cases) {
    assert.equal(questionForm(text).followUp, !text.includes("咖啡机"), text);
    assert.ok(questionForm(text).short);
  }
  assert.ok(questionForm("咖啡机咋选").casual);
  assert.ok(shortSuggestions("咖啡机").every((t) => !questionForm(t).followUp));
  const typed = parseKeywordImport(["提问原文,状态", ...cases.map((text) => text + ",候选")].join("\n"), brand.name);
  assert.deepEqual(
    typed.map((p) => p.text),
    cases,
  );
  assert.ok(typed.every((p) => p.enabled === false));
  const sheet = extractEntriesFromRows([["关键词", "场景问法"], ...cases.map((text) => ["咖啡机", text])]);
  const { items } = decomposeKeywordsRuleBased({
    entries: sheet,
    brand,
    scopeName: "咖啡机",
    scopeType: "category",
    sourceKind: "import_paste",
    defaultSourceLabel: "合成",
  });
  assert.deepEqual(items.map((q) => q.suggestedPrompt).sort(), [...cases].sort());
  const probes = [answer(1, recommended, { promptText: "贵吗" }), answer(2, other, { promptText: "咖啡机咋选" })];
  const input = source(probes, cases);
  const data = impactData(input, 7, now);
  assert.equal(data.current.length, 1);
  assert.equal(data.metrics[0].percent, 0);
  assert.equal(data.cards.find((c) => c.text === "贵吗")?.kind, "需上文");
  const index = reportIndex(makeClientReport(brand, input.prompts, probes));
  assert.equal(index.platforms.find((p) => p.id === "qwen")?.natural, 1);
  assert.equal(index.questions.find((q) => q.text === "贵吗")?.observations.length, 1);
  const report = summarizeProbeEvidence(brand, probes);
  assert.deepEqual([report.discovery.total, report.discovery.recommended, report.followUps.total], [1, 0, 1]);
});

test("不同对象下的同一句追问不合并成一条虚高的需求", async () => {
  const { unansweredVoices } = await import("../src/lib/geo/opportunities");
  const record = {
    id: "a",
    brandId: brand.id,
    text: "多少钱",
    core: "咖啡机",
    channel: "销售沟通" as const,
    reference: "P1",
    observedOn: "2025-02-01",
  };
  const groups = unansweredVoices([record, { ...record, id: "b", reference: "P2", core: "滤芯" }], [], brand.id);
  assert.deepEqual(
    groups.map((g) => g.references.size),
    [1, 1],
  );
});

test("工作台、分享页和营销报告同步使用人工题型，自动判断可以双向校正", async () => {
  const { makeClientReport, reportIndex } = await import("../src/lib/geo/clientReport");
  const { summarizeProbeEvidence } = await import("../src/lib/geo/measurements");
  for (const [text, kind, total] of [
    ["哪个靠谱", "natural", 1],
    ["能商用不", undefined, 0],
    ["要在附近试一下", "follow_up", 0],
  ] as const) {
    const item = answer(4, recommended, { promptText: text, questionKind: kind });
    const s = source([item], [text]);
    s.prompts[0].questionKind = kind;
    assert.equal(impactData(s, 7, now).metrics[0].total, total);
    assert.equal(
      reportIndex(makeClientReport(brand, s.prompts, [item])).platforms.find((p) => p.id === "qwen")?.natural,
      total,
    );
    assert.equal(summarizeProbeEvidence(brand, [item]).discovery.total, total);
  }
});

test("口语归属问法的误答优先提示补产品主体证据，不计为自然获荐", async () => {
  const { correctionAdvice } = await import("../src/lib/geo/impact");
  const text = "晨光咖啡机谁家的";
  const input = source(
    [
      answer(4, recommended, {
        promptText: text,
        humanReview: { verdict: "incorrect_info", note: "主体错误", reviewedAt: new Date(now).toISOString() },
      }),
    ],
    [text],
  );
  const data = impactData(input, 7, now);
  assert.equal(data.alerts[0].kind, "产品归属");
  assert.equal(data.metrics[0].total, 0);
  assert.match(correctionAdvice(data.alerts[0].kind), /产品归属.*开发主体.*原题复测/);
});
