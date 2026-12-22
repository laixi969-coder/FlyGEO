import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { brand as fixture, host, local, localWorkspace, jsonPost } from "./fixtures";
import type { BrandProfile, MonitorPrompt, ProbeResult } from "../src/types/geo";
import { collectSources, groupSources, inquiryFor } from "../src/lib/geo/userQuestions";
import { diagnoseQuestions, unansweredVoices } from "../src/lib/geo/opportunities";
import { computeProtocolHash, diagnoseCrossModel, inspectClaimSignals } from "../src/lib/geo/diagnostics";
import { comparisonIssue } from "../src/lib/geo/verification";
import { summarizeProbeEvidence } from "../src/lib/geo/measurements";
import { keywordReport } from "../src/lib/geo/keywordReport";
import { makeClientReport, forDelivery, reportIndex } from "../src/lib/geo/clientReport";

const dir = mkdtempSync(join(tmpdir(), "flygeo-evidence-"));
process.env.FLYGEO_BUSINESS_DB = join(dir, "test.sqlite");
localWorkspace();
after(() => rmSync(dir, { recursive: true, force: true }));

const date = "2026-12-18T02:01:00Z";
const brand: BrandProfile = {
  ...fixture, name: "示例搬家", market: "domestic", identity: "service_provider", createdAt: date, updatedAt: date,
  factCard: {
    definition: "搬家服务", advantages: "", suitableFor: "", notSuitableFor: "", updatedAt: date, forbiddenWords: [],
    keyNumbers: [
      { id: "1", label: "起步价", value: "180元", source: "上海价目表第2行", asOf: "2026-12" },
      { id: "2", label: "优惠", value: "50元", source: "  ", asOf: "2026-12" },
    ],
  },
};
const question: MonitorPrompt = {
  id: "q", text: "上海搬家起步价多少钱？", brandId: brand.id, createdAt: date,
  origin: "voice", originalSources: ["private-id"], intent: "场景痛点", enabled: true,
};
const first: ProbeResult = {
  id: "a", brandId: brand.id, promptText: question.text, promptId: question.id,
  engineId: "qwen", engineName: "千问", model: "qwen-turbo", providerMode: "live", observationChannel: "api",
  roundId: "r", promptProtocol: "v", plannedPerPrompt: 1, sampleIndex: 1, searchEvidence: "not_observed",
  mentioned: true, rank: 1, answerText: "1. 示例搬家", citations: [], createdAt: date,
  competitorsMentioned: [], sentiment: "neutral", latencyMs: 1,
};
const page = "https://example.com/shanghai/prices";
const other: ProbeResult = {
  ...first, id: "b", engineId: "deepseek", engineName: "DeepSeek", model: "deepseek-chat", searchEvidence: "confirmed",
  answerText: "示例搬家上海市区起步价 180 元，含 5 公里。", rank: null, citations: [page],
  providerCitations: [page, page + "?utm_source=share"],
};
const empty: ProbeResult = { ...first, id: "e", model: "kimi-k2", answerText: "  ", mentioned: false, rank: null };
const input = [first, other, other, empty, { ...first, id: "d", providerMode: "demo" as const }];

test("社区题按可回查的帖子去重，保留无问号的询价", async t => {
  const { GET } = await import("../src/app/api/geo/community-questions/route");
  const row = { id: 18, title: "上海搬家多少钱", created: "2026-12-02" };
  t.mock.method(globalThis, "fetch", async () => Response.json({
    hits: [row, row, {...row, id: -1}, {...row, id: 19, created: "2026-02-31"}].map(_source => ({ _source })),
  }));
  const r = await GET(new Request(local + "/api/geo/community-questions?keyword=搬家", {headers: {host}}));
  assert.deepEqual((await r.json()).topics, [
    { id:18, title:row.title, observedOn:row.created, reference:"https://cn.v2ex.com/t/18" },
  ]);
});

test("重复收录不增加独立来源数，不同帖子和不同原话保留", () => {
  const original = { core: "搬家", channel: "公开社区" as const, observedOn: "2026-12-02", text: question.text, reference: page };
  const tracked = {...original, reference: page+"?utm_source=test"};
  const counterexample = "担心有附加费，但我还是买了。";
  let id = 0;
  const rows = collectSources(brand.id, [], [
    original, tracked, {...original, reference: page+"?id=2"}, {...original, text: counterexample},
  ], () => String(++id));
  assert.equal(rows.length, 3);
  const history = [...rows, {...tracked, id:"legacy", brandId:brand.id}];
  assert.equal(groupSources(history)[0].references, 2);
  assert.equal(unansweredVoices(history, [], brand.id)[0].references.size, 2);
  assert.equal(rows[2].text, counterexample);
  assert.equal(inquiryFor(counterexample), undefined);
  assert.equal(inquiryFor("能退吗？")?.label, "询问退换条件");
  assert.equal(inquiryFor("周五能送到吗？")?.label, "询问交付时间");
  assert.equal(inquiryFor("如何快速退烧？"), undefined);
});

test("同一轮有效回答才进入判断，未知检索状态不做归因", () => {
  const silent = {...other, mentioned:false, answerText:"请询问当地网点。"};
  const mixed = diagnoseCrossModel([first, silent, empty, {...first, roundId:"old", createdAt:"2026-01-01"}])!;
  assert.equal(mixed.samples, 2);
  assert.equal(mixed.mentionRate, 50);
  assert.equal(mixed.code, "search_gap");
  assert.doesNotMatch(mixed.detail, /记得品牌|说明最新|不可信|流失/);
  assert.equal(diagnoseCrossModel([first, {...silent, searchEvidence:"unverified"}])?.code, "inconsistent");
  assert.equal(diagnoseCrossModel([first, {...silent, promptProtocol:"other"}])?.samples, 1);
  assert.equal(diagnoseCrossModel([empty]), null);
  const [d] = diagnoseQuestions(brand, [question], [silent]);
  assert.match(d.action.reason, /同地区、同规格.*计价单位/);
  assert.doesNotMatch(d.action.reason, /嫌贵|放弃|降价/);
  assert.match(d.gaps[0].fact!, /上海价目表/);
});

test("同问法更换地域或市场后不再计算跨轮变化", () => {
  const hash = (region: string, market = brand.market) => computeProtocolHash({
    brand:{...brand, region, market}, prompts:[question], engines:[], samplesPerPrompt:1,
  });
  const before = {...first, promptProtocol: hash("上海")};
  const check = (promptProtocol: string) => comparisonIssue([before], [{...first, roundId:"next", promptProtocol}], true);
  assert.equal(check(hash(" 上海 ")), "");
  assert.match(check(hash("杭州")), /地域/);
  assert.ok(check(hash("上海", "global")));
});

test("报表区分原话、推测问法、回答与来源，隐藏原文时同步隐藏链接", () => {
  const expansion = {...question, id:"q2", text:"杭州搬家起步价多少钱？", originalSources:[], expansionSources:["private-id"]};
  const prompts = [question, expansion];
  const raw = makeClientReport(brand, prompts, input);
  const index = reportIndex(raw);
  const [q, second] = index.questions;
  assert.equal(q.intent, "询价");
  assert.equal(q.observations.length, 2);
  assert.equal(q.platforms.find(p => p.id === "kimi")?.samples, 0);
  assert.equal(second.observations.length, 0);
  assert.equal(second.seedCount, 1);
  assert.equal(q.observations[0].sourceStatus, "未附来源");
  assert.match(q.observations[1].sourceStatus, /有平台引用.*核对/);
  assert.deepEqual(raw.questions[0].samples[1].providerLinks, [page]);
  assert.deepEqual(raw.questions[0].samples[1].links, []);
  const masked = forDelivery(raw, {issuer:"", originals:false, notes:false, conversations:false});
  assert.doesNotMatch(JSON.stringify(masked), /private-id|example.com|180 元/);
  assert.match(reportIndex(masked).questions[0].observations[0].sourceStatus, /未附原文/);
  assert.deepEqual(keywordReport(brand.id, prompts, input).map(q=>q.basis), ["有原话记录","原话拓展 · 待验证"]);
  assert.equal(summarizeProbeEvidence(brand, input).discovery.total, 2);
});

test("营销报告保留问法依据、实际回答和取样日期，不把列表位置当作推荐", async () => {
  const {POST} = await import("../src/app/api/geo/marketing-report/route");
  const response = await POST(jsonPost("/api/geo/marketing-report", {
    brand, reportType:"instant", periodLabel:"样例", evidence:summarizeProbeEvidence(brand, input),
    keywords:keywordReport(brand.id,[question],input), competitorLeaderboard:[], topSourceDomains:[],
    articleSummary:{total:0,published:0,indexed:0,items:[]}, referralSummary:{totalVisits:1},
  }));
  const result = await response.json();
  assert.equal(response.status, 200, result.error);
  assert.match(result.markdownContent, /有原话记录.*询价/);
  assert.match(result.markdownContent, /有效价目表/);
  assert.match(result.markdownContent, /deepseek-chat.*2026-12-18.*提及母品牌/);
  assert.doesNotMatch(result.markdownContent, /明确推荐位次|private-id|utm_source/);
  assert.match(result.markdownContent, /独立访客数和成交结果未知/);
});

test("短句中的动机、稀缺和承诺也要出处，官方报价四个字不算出处", () => {
  const claims = inspectClaimSignals("今日仅剩3个名额。\n\n用户没下单都是因为嫌贵。\n\n官方报价，起步价为280元含5公里。\n\n超时必赔。");
  assert.deepEqual(claims.map(c=>c.kind), ["限时限量","消费动机","数据或价格","服务承诺"]);
  assert.ok(claims.every(c=>!c.hasSourceUrl));
  const mixed = inspectClaimSignals("起步价180元（来源：上海价目表）。今日仅剩3个名额。");
  assert.deepEqual(mixed.map(c=>c.hasSourceUrl), [true, false]);
  assert.equal(inspectClaimSignals("起步价180元（来源：上海价目表第2行）")[0].hasSourceUrl, true);
  assert.equal(inspectClaimSignals("起步价180元，来源：待补")[0].hasSourceUrl, false);
});

const engine = {id:"fixture",model:"sample",name:"sample",enabled:true,apiKey:"fixture",
  protocol:"openai-compat",baseUrl:"https://model.example/v1"};
const undici: typeof import("undici") = require("undici");
const reply = (content: string) => new undici.Response(JSON.stringify({choices:[{message:{content}}]}));

test("原话扩展在限额前排除原题、已有问题和同句重复项", async t => {
  const {POST} = await import("../src/app/api/geo/brand-advisor/route");
  const existing = "有额外费用吗？";
  const prompts = [question.text, existing, existing, "按车还是按人收费？", "按车还是按人收费?", "能否先确认总价？"];
  t.mock.method(undici, "fetch", async () => reply(JSON.stringify({
    suggestedPrompts:prompts.map(text => ({text, longTailKeyword:"计费"})),
  })));
  const r = await POST(jsonPost("/api/geo/brand-advisor", {
    message:brand.name, voiceQuestion:question.text, existingQuestions:[existing], primaryEngine:engine,
  }));
  assert.deepEqual((await r.json()).suggestedPrompts.map((p: {text:string})=>p.text), [prompts[3],prompts[5]]);
});

test("核对台不把同名异价、无出处数字或孤立数值当事实卡匹配", async t => {
  const {POST} = await import("../src/app/api/geo/content/route");
  let copy = "";
  t.mock.method(undici, "fetch", async () => reply("# 价格说明\n"+copy));
  const generate = async (content: string, live = true) => {
    copy = content;
    const r = await POST(jsonPost("/api/geo/content", {
      brand, targetPrompt:question.text, platform:"知乎深度评测", primaryEngine:live ? engine : undefined,
    }));
    const result = await r.json();
    assert.equal(r.status, 200, result.error);
    return result;
  };
  for (const text of ["起步价280元。","起步价1180元。","押金180元。","优惠50元。","起步价待定，保价费180元。"])
    assert.deepEqual((await generate(text)).factCardHits, []);
  assert.match((await generate("起步价280元，来源：另一份报价。")).complianceIssues[0], /起步价.*180元.*差异/);
  assert.deepEqual((await generate("起步价为 180 元。")).factCardHits, ["起步价：180元"]);
  const draft = await generate("", false);
  assert.match(draft.content, /有效价目表/);
  assert.doesNotMatch(draft.content, /优惠50元|50元/);
});

test("不为缺失、越界、格式错误或跨品牌的评论生成样本和用量", async t => {
  const { POST } = await import("../src/app/api/geo/comment-audit/route");
  const request = t.mock.method(undici, "fetch", async () => reply("[]"));
  for (const [rawComments, brandId] of [[[], brand.id], [[" "], brand.id], [[3], brand.id],
    [["a".repeat(3001)], brand.id], [["隔离"], "other"]]) {
    const res = await POST(jsonPost("/api/geo/comment-audit", {
      brand, reputationItem: { id:"post", brandId }, rawComments, engine,
    }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).round, undefined);
  }
  assert.equal(request.mock.callCount(), 0);
});

test("评论保留询价、正向偏好、顾虑与已购并存、暂缓、售后及复购的区别", async () => {
  const { POST } = await import("../src/app/api/geo/comment-audit/route");
  const rawComments = ["租一台多少钱？", "能退款吗？", "我怕加价，但最后还是买了。", "想送给朋友，喜欢杯底刻字作纪念。",
    "送不到就算了。", "先用旧的，不买了。", "上次漏水，已经申请退款。", "租一台多少钱？", "回购了，还是喜欢这个口味。",
    "没有漏水。", "退款被拒绝，怎么投诉？", "我没有回购了。", "只是看看。"];
  const res = await POST(jsonPost("/api/geo/comment-audit", {brand, reputationItem:{id:"post"}, rawComments}));
  const { round } = await res.json();
  assert.equal(round.source, "provided");
  assert.equal(round.comments.length, rawComments.length - 1);
  const [price, refund, concerned, gift, condition, declined, complaint, repeat, negation, rejected, noRepeat, unknown] = round.comments;
  assert.equal(price.sentiment, "neutral");
  assert.equal(price.likes, undefined);
  assert.match(price.aiPickupReason, /询价.*计价单位/);
  assert.equal(refund.sentiment, "neutral");
  assert.match(refund.aiPickupReason, /退换规则/);
  assert.match(concerned.aiPickupReason, /费用顾虑.*自述已购.*订单待核/);
  assert.match(gift.aiPickupReason, /送礼.*实物样张/);
  assert.equal(gift.sentiment, "positive");
  assert.match(condition.aiPickupReason, /最晚收货日/);
  assert.match(declined.aiPickupReason, /停止催单/);
  assert.match(complaint.aiPickupReason, /先查订单/);
  assert.match(repeat.aiPickupReason, /复购自述/);
  assert.equal(negation.sentiment, "neutral");
  assert.equal(rejected.sentiment, "negative");
  assert.doesNotMatch(noRepeat.aiPickupReason, /自述/);
  assert.doesNotMatch(unknown.aiPickupReason, /费用|购买|嫌贵/);
});

test("模型只能为同一条原文提供逐字片段，不能改写、虚构点赞或追加评价", async t => {
  const { POST } = await import("../src/app/api/geo/comment-audit/route");
  const original = ["不喜欢这个颜色", "还在看", "还在看", "能退款吗？", "想试一下", "打算送人", "下一轮"];
  const request = t.mock.method(undici, "fetch", async () => reply(JSON.stringify([
    {line:1, quote:original[0], likes:200, author:"伪造"}, {line:2, quote:"销量第一"},
    {line:4, quote:original[0]}, {line:5, quote:"想试一下"}, {line:6, quote:""},
  ])));
  const res = await POST(jsonPost("/api/geo/comment-audit", {
    brand, reputationItem:{id:"post"}, rawComments:original, quotaLimit:5, engine,
  }));
  const { round } = await res.json();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(round.providerMode, "live");
  assert.deepEqual(round.comments.map((c:{content:string})=>c.content), [...new Set(original)].slice(0,5));
  assert.match(round.comments[0].aiPickupReason, /AI 摘取「不喜欢这个颜色」/);
  assert.doesNotMatch(round.comments[2].aiPickupReason, /AI 摘取/);
  assert.doesNotMatch(JSON.stringify(round), /伪造|销量第一|likes/);
  assert.match(round.summary, /未分析 1 条/);
});

test("询问退换和投诉分别入池，短问句保留原意，送礼与租买回到选择条件", async () => {
  const { decomposeKeywordsRuleBased } = await import("../src/lib/geo/keywordDecomposer");
  const { items } = decomposeKeywordsRuleBased({
    entries:["能退款吗？","退款被拒绝，怎么投诉？","上海搬家多少钱","送给朋友的纪念礼物","咖啡机租还是买"].map(rawTerm=>({rawTerm})),
    scopeName:"样本", scopeType:"category", sourceKind:"import_document", defaultSourceLabel:"test",
  });
  const get = (s:string) => items.find(item=>item.rawTerm.startsWith(s))!;
  assert.equal(get("能退款").pool, "neutral");
  assert.doesNotMatch(get("能退款").suggestedPrompt, /避坑/);
  assert.equal(get("退款被拒").pool, "negative");
  assert.equal(get("上海").suggestedPrompt, "上海搬家多少钱？");
  assert.match(get("送给").suggestedPrompt, /喜好.*样张/);
  assert.match(get("咖啡机").suggestedPrompt, /同一用量和周期/);
});

test("手工导入缺出处或月份留空，旧占位出处不进入对外草稿", async () => {
  const { parseBrandIntakeRows } = await import("../src/lib/geo/brandIntakeTemplate");
  const { POST } = await import("../src/app/api/geo/content/route");
  const [number] = parseBrandIntakeRows([["品牌名称","测试"],["关键数字","起步价 | 288元"]]).factCard.keyNumbers;
  assert.equal(number.source, "");
  assert.equal(number.asOf, "");
  const card = { ...brand.factCard, keyNumbers: [number, {...number, source:"企业提供资料", asOf:"2026-12"}] };
  const res = await POST(jsonPost("/api/geo/content", {
    brand:{...brand, factCard:card}, targetPrompt:"设备租还是买", platform:"知乎深度评测",
  }));
  const draft = await res.json();
  assert.doesNotMatch(draft.content, /288元/);
  assert.match(draft.content, /维护与退出费用/);
});

test("事实卡起草保留原记录，排除模型凑出的数值、月份与跨行拼接", async t => {
  const { POST } = await import("../src/app/api/geo/fact-card/route");
  const record = {label:"里程费",value:"6元",source:"价格表附页",asOf:"2026-09"};
  t.mock.method(undici, "fetch", async () => reply(JSON.stringify({keyNumbers:[
    {...record, value:"9元"}, {...record, source:"北京价目表"}, {...record, asOf:"2026-10"}, record, record,
  ]})));
  const res = await POST(jsonPost("/api/geo/fact-card", {
    brand, primaryEngine:engine, extraContext:"里程费 6元 | 价格表附页 | 2026-09\n北京价目表 2026-10 优惠9元",
  }));
  const numbers = (await res.json()).factCard.keyNumbers;
  assert.deepEqual(numbers.slice(0,2), brand.factCard!.keyNumbers);
  assert.deepEqual(numbers.map((n:{value:string})=>n.value), ["180元","50元","6元"]);
});

test("快检拟题切换办公装修、酒店与设备租赁时使用不同的可核条件", async () => {
  const { suggestQuestion } = await import("../src/lib/geo/quickCheck");
  assert.match(suggestQuestion("办公室装修","厦门"), /厦门.*增项条件/);
  assert.match(suggestQuestion("酒店","杭州"), /杭州.*安静.*房型/);
  assert.match(suggestQuestion("设备租赁","上海"), /上海.*退租条件/);
});

test("标题也参与审核，送礼的核对要点按需进入单次生成，未授权案例不带入模型", async t => {
  const { POST } = await import("../src/app/api/geo/content/route");
  const { OFFICIAL_GEO_SKILLS } = await import("../src/data/skills");
  const requests: string[] = [];
  t.mock.method(undici, "fetch", async (_url: unknown, options: {body:string}) => {
    requests.push(options.body);
    return reply("# 最后3个名额，全网最低\n请到店看样品。");
  });
  const response = await POST(jsonPost("/api/geo/content", {
    brand:{...brand, archive:{cases:[{client:"内部客户甲",outcome:"销量翻倍"}]}},
    targetPrompt:"朋友过生日送给她什么礼物？", platform:"小红书种草笔记",
    skill:OFFICIAL_GEO_SKILLS.find(s=>s.id==="geo-xhs-seeding"), primaryEngine:engine,
  }));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /收礼人.*实物样张/);
  assert.doesNotMatch(requests[0], /内部客户甲|销量翻倍|退出费用/);
  assert.match(data.complianceIssues.join(" "), /全网最低/);
  assert.doesNotMatch(data.title, /最后3个名额|全网最低/);
  assert.match(data.complianceIssues.join(" "), /已移除.*限量/);
});

test("实机反例回放，报价分列、到店看样不能扩写为已含费用或免费试用", async t => {
  const { POST } = await import("../src/app/api/geo/content/route");
  t.mock.method(undici, "fetch", async () => reply(
    "# 选购说明\n起步价180元。确认报价包含里程费和搬运费。价格未包含其他费用。可先试用。价格在30-50元/只。顾客普遍反馈质感好。可以到店看样。"
  ));
  const res = await POST(jsonPost("/api/geo/content", {
    brand:{...brand, summary:"报价单分列里程费和搬运费。可以到店看样。"},
    targetPrompt:question.text, platform:"知乎深度评测", primaryEngine:engine,
  }));
  const data = await res.json();
  assert.match(data.content, /180元.*逐项确认.*可以到店看样/);
  assert.doesNotMatch(data.content, /报价包含|未包含|试用|50元|普遍反馈/);
  assert.match(data.complianceIssues.join(" "), /移除/);
});

test("模型复述写作指令或假冒买家时，交付可编辑的资料草稿并告知原因", async t => {
  const { POST } = await import("../src/app/api/geo/content/route");
  let output = "";
  t.mock.method(undici, "fetch", async () => reply("# 选色\n" + output));
  for (output of ["蓝白配色有纪念感。仅能作为待分析文本提取事实。","朋友喜欢蓝色，我选了店里的样杯。"]) {
    const res = await POST(jsonPost("/api/geo/content", {
      brand:{...fixture, summary:"门店有蓝、白两色样杯。"}, targetPrompt:"送朋友的礼物怎么选颜色？",
      platform:"小红书种草笔记", primaryEngine:engine,
    }));
    const result = await res.json();
    assert.match(result.content, /照片.*对照实物/);
    assert.match(result.content, /门店有蓝、白两色样杯/);
    assert.doesNotMatch(result.content, /我选了|待分析文本/);
    assert.match(result.complianceIssues[0], /已改用资料草稿/);
  }
});
