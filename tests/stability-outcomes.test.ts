import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { brand, host, jsonPost, local, localWorkspace } from "./fixtures";
import { GET as read, POST as visit } from "../src/app/api/geo/referral/route";
import { POST as report } from "../src/app/api/geo/marketing-report/route";
import { POST as save } from "../src/app/api/geo/referral/outcomes/route";
import { db } from "../src/lib/business/database";
import { outcomeStats, registerOutcome } from "../src/lib/business/referrals";
import { referralSnippet } from "../src/lib/geo/referrals";
import { questionStability, controlCandidates } from "../src/lib/geo/questionStability";
import type { ProbeRun } from "../src/lib/geo/probeRuns";
import type { GeoArticle, ProbeResult } from "../src/types/geo";

const q = "如何选办公咖啡机？";
const ref = "小办公室租哪种咖啡机？";
const url = "/api/geo/referral";
const brandId = brand.id;
function sample(question: string, round: number, recommended: boolean, patch: Partial<ProbeResult> = {}): ProbeResult {
  return {
    id: question + round, brandId, promptId: question, promptText: question, engineId: "qwen", engineName: "千问",
    model: "qwen-synthetic", providerMode: "live", observationChannel: "api", retrievalMode: "web", searchEvidence: "confirmed",
    roundId: "r" + round, createdAt: new Date(1790000000000 + round * 60000).toISOString(),
    sampleIndex: 1, plannedPerPrompt: 1, promptProtocol: question, protocolHash: "configured",
    recommendation: recommended ? "明确推荐" : "提及", mentioned: true, rank: null, sentiment: "neutral",
    competitorsMentioned: [], citations: [], answerText: "合成品牌", latencyMs: 1, ...patch,
  };
}
test("同题三轮下降与波动可见，未改动同轮对照与干预题分开，重放和官网不重复入分母", () => {
  const rows = [1,2,3].flatMap(n => [sample(q, n, n === 1), sample(ref, n, true), sample("异题型", n, true, { brandedPrompt: true }),
    sample("已发布", n, true),sample("官网", n, true, { observationChannel: "official_web" }),
    sample("异引擎", n, true, { model: "another" }), sample("异品牌", n, true, { brandId: "foreign" })]);
  const groups = questionStability(brandId, [...rows, rows[0]], [], [{ brandId, targetPrompt: "已发布", publishedUrl: "https://news.example/" } as GeoArticle]);
  const target = groups[0];
  assert.equal(groups.length, 5);
  assert.equal(target.question, q);
  assert.deepEqual(target.range, [0,100]);
  assert.equal(target.samples, 3);
  assert.equal(target.trend, -100);
  assert.deepEqual(controlCandidates(target, groups), [{question: ref, trend: 0, relative: -100}]);
});
test("缺失、模型和检索状态变化、全失败均中断连续配对，不跨过失败挑选提升", () => {
  const run: ProbeRun = { id:"r3", brandId, protocol:"configured", at:sample(q,3,false).createdAt,
    prompts:[{id:q,text:q}], targets:[{id:"qwen",model:"qwen-synthetic"}], repeats:1,
    failed:[{slot:0,reason:"超时"}], attempts:[] };
  const rows = [sample(q,1,false),sample(q,2,false,{plannedPerPrompt:2}),sample(q,4,true),
    sample(q,5,true,{model:"new"}),sample(q,6,true,{model:"new",searchEvidence:"not_observed"})];
  const [target] = questionStability(brandId,rows,[run],[]);
  assert.equal(target.failures,1);
  assert.equal(target.missing,1);
  assert.equal(target.drifts,2);
  assert.equal(target.trend,null);
  assert.equal(target.range,null);
  assert.equal(target.rounds[2].rate,null);
  assert.match(target.rounds[4].reason,/模型版本/);
  assert.match(target.rounds[5].reason,/检索状态/);
  assert.ok(target.rounds.every(r=>r.delta===null));
});

test("定向复测仅部分成功时，回执中的失败数与缺失数分开，同一回执重放不重复计入", () => {
  const receipt = { evidence: { afterRound: "r2", failed: 1 } };
  const draft = { brandId, targetPrompt: q, verification: receipt, verificationHistory: [receipt] } as GeoArticle;
  const rows = [sample(q,1,false), sample(q,2,true,{ plannedPerPrompt: 3 })];
  const [target] = questionStability(brandId, rows, [], [draft]);
  assert.equal(target.failures, 1);
  assert.equal(target.missing, 1);
  assert.equal(target.trend, null);
});

test("落地页代码为同次访问复用随机凭据，不采集查询字符串或写入跨页身份", async () => {
  const beacon: string[] = [];
  const script = referralSnippet(brandId,local).replace(/^<script>|<\/script>$/g,"");
  const window = { crypto: {randomUUID} };
  const context = { URL, window, document:{referrer:"https://chatgpt.com/foo?secret=test"}, navigator:{},
    location:{pathname:"/pricing",search:"?secret=test"}, fetch:async (_: string, init: {body:string})=>beacon.push(init.body) };
  runInNewContext(script,context);
  runInNewContext(script,context);
  assert.equal(beacon.length,2);
  assert.equal(beacon[0],beacon[1]);
  assert.ok(JSON.parse(beacon[0]).visitId);
  assert.doesNotMatch(beacon[0],/secret/);
});

test("授权、在先访问、去重、补配、订单沿咨询归因与跨品牌隔离", async () => {
  localWorkspace();
  const visitId = randomUUID();
  const event = { brandId, referrer:"https://chatgpt.com/", landingPath:"/product?token=private", visitId };
  const lead = { brandId, authorized:true, kind:"lead", reference:"L-001", visitId };
  const submit = (row: object) => save(jsonPost(url+"/outcomes",row));
  const stats = async () => (await read(new Request(local+url+"?brandId="+brandId,{headers:{host}}))).json();
  assert.equal((await submit({...lead,authorized:false})).status,403);
  assert.equal((await submit({...lead,reference:"L-18900001234"})).status,400);
  assert.equal((await submit({...lead,occurredAt:Date.now()+1000000})).status,400);
  assert.equal((await (await submit({...lead,test:true})).json()).result,"test");
  await visit(jsonPost(url,{...event,test:true}));
  assert.equal((await stats()).total,0);
  const first = await (await visit(jsonPost(url,event))).json();
  const again = await (await visit(jsonPost(url,event))).json();
  assert.equal(again.duplicate,true);
  assert.equal((await stats()).total,1);
  assert.equal((await (await submit(lead)).json()).linked,true);
  assert.equal((await (await submit({...lead,reference:"l-001"})).json()).result,"duplicate");
  assert.equal((await submit({...lead,visitId:randomUUID()})).status,409);
  const order = { brandId, authorized:true, kind:"order", reference:"O-001", leadRef:"L-001" };
  assert.equal((await (await submit(order)).json()).linked,true);
  assert.equal((await (await submit(order)).json()).result,"duplicate");
  assert.equal((await (await submit({...lead,reference:"L-002",visitId:""})).json()).linked,false);
  assert.equal((await stats()).outcomes.unmatched,1);
  assert.equal((await (await submit({...lead,reference:"L-002",visitId:first.event.id})).json()).result,"linked");
  assert.equal((await (await submit({...lead,reference:"L-003",occurredAt:1})).json()).linked,false);
  const {outcomes} = await stats();
  assert.deepEqual([outcomes.leads,outcomes.orders,outcomes.linkedLeads,outcomes.linkedOrders,outcomes.unmatched],[3,1,2,1,1]);
  assert.ok(outcomes.recent.some((row:{lead:string;path:string})=>row.lead==="L-001"&&row.path==="/product"));
  assert.doesNotMatch(JSON.stringify(outcomes),/private/);
  assert.equal(registerOutcome({...lead,brandId:"other-brand"}).linked,false);
  assert.equal(registerOutcome(lead,"other-customer").linked,false);
  assert.equal((await stats()).outcomes.leads,3);
  db().prepare("DELETE FROM referral_events WHERE id=?").run(first.event.id);
  assert.equal((await (await visit(jsonPost(url,event))).json()).duplicate,true);
  assert.equal((await stats()).total,1);
  assert.equal((await stats()).outcomes.linkedOrders,1);
});

test("来源标签与实际域名冲突时不归因，不占用访问编号，兼容仅传标签的旧接入", async () => {
  localWorkspace();
  const id = "source-conflict";
  const visitId = randomUUID();
  const payload = { brandId: id, visitId, source: "Kimi" };
  for (const referrer of ["https://chatgpt.com/", "https://store.example.test/"]) {
    assert.equal((await visit(jsonPost(url, { ...payload, referrer }))).status, 400);
  }
  const lead = { brandId: id, kind: "lead", authorized: true, reference: "L-001", visitId };
  assert.equal(registerOutcome(lead).linked, false);
  assert.equal((await visit(jsonPost(url, { ...payload, referrer: "https://www.kimi.com/" }))).status, 200);
  assert.equal((await visit(jsonPost(url, { brandId: id, source: "DeepSeek" }))).status, 200);
  const stats = await (await read(new Request(local + url + "?brandId=" + id, { headers: { host } }))).json();
  assert.equal(stats.total, 2);
  assert.deepEqual(stats.byEngine, [{ engine: "DeepSeek", count: 1 }, { engine: "Kimi", count: 1 }]);
});
test("跨月按北京时间分开，明细上限不改变汇总，表内不记录原始联系方式", () => {
  const brandId = "b-month";
  const row = {brandId,kind:"order",authorized:true,reference:"order-01"};
  const feb = Date.parse("2024-01-31T16:00:00Z");
  registerOutcome(row,undefined,feb-1);
  for (let i=0;i<55;i++) registerOutcome({...row,reference:"O-"+i},undefined,feb);
  assert.equal(outcomeStats(brandId,"2024-01-01","2024-01-31").orders,1);
  const stats = outcomeStats(brandId,"2024-02-01","2024-02-29");
  assert.equal(stats.unmatched,55);
  assert.equal(stats.recent.length,50);
});

test("即时与月报仅服务端汇总授权数量，客户端伪造数字无效且不披露业务编号或访问凭据", async () => {
  localWorkspace();
  const id = "report-brand";
  const secret = "S-NOT-PUBLIC";
  const visitId = randomUUID();
  await visit(jsonPost(url,{brandId:id,visitId,referrer:"https://chatgpt.com/",landingPath:"/pricing"}));
  registerOutcome({brandId:id,kind:"lead",authorized:true,reference:secret,visitId});
  registerOutcome({brandId:id,kind:"order",authorized:true,reference:"O-PRIVATE"},undefined,Date.parse("2024-04-01T15:59:00Z"));
  for (const monthly of [true,false]) {
    const res = await report(jsonPost("/api/geo/marketing-report",{
      brand:{...brand,id},reportType:monthly ? "monthly" : "instant",periodLabel:monthly ? "2024-04 月报" : "即时",
      totalProbes:1,mentionRate:0,engineRankings:[],competitorLeaderboard:[],topSourceDomains:[],
      articleSummary:{total:0,published:0,indexed:0,items:[]},negativeReputationCount:0,
      referralSummary:{outcomes:{leads:999,orders:888},totalVisits:777}
    }));
    const data=await res.json();
    assert.equal(res.status,200,data.error);
    assert.ok(data.markdownContent.includes("有效咨询 "+(monthly?0:1)+" 条"));
    assert.match(data.markdownContent,/成交订单 1 笔.*无法归因 1 条/);
    assert.doesNotMatch(JSON.stringify(data),/S-NOT-PUBLIC|O-PRIVATE|999|888|777/);
    assert.ok(!JSON.stringify(data).includes(visitId));
  }
});
