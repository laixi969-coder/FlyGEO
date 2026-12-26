import assert from "node:assert/strict";
import { test } from "node:test";
import example from "../docs/flygeo/acceptance.json";
import type { BrandProfile, MonitorPrompt } from "../src/types/geo";
import { consumerCoverage, consumerTasks, importWebObservations } from "../src/lib/geo/webObservations";
import { officialConversation } from "../src/lib/geo/consumerEvidence";
import { forDelivery, makeClientReport, reportIndex } from "../src/lib/geo/clientReport";
import { latestModelBatches, liveAnswers } from "../src/lib/geo/measurements";
import { consumerPlatforms, domesticCoverage } from "../src/lib/geo/domesticCoverage";

const brand = example.brand as BrandProfile;
const bank = example.prompts.slice(0,1) as MonitorPrompt[];
const q = bank[0].text;
const sample = {platform:"openai",question:q,answer:"推荐青岚。",device:"desktop",observedAt:"2026-05-11T08:30:00Z",session:"guest",sourceUrl:"https://chatgpt.com/uc/12345?utm_medium=ad"};
const proof = "sha256:" + "f".repeat(64);
const app = { ...sample, channel:"official_app", sourceUrl:"", proof, region:"工作室内部", mode:"自动",model:"测试模型" };
const read = (rows:unknown[]) => importWebObservations(rows,brand,bank,[]);
const settings = { issuer:"",originals:true,notes:false,conversations:false,platformIds:["openai" as const] };

test("十二家官方入口按站点校验，拒绝聚合、主页、登录及平台不符的链接",()=>{
  assert.equal(consumerPlatforms.length,12);
  const paths = ["https://www.doubao.com/chat/id001","https://chatglm.cn/main/alltoolsdetail/client001","https://yuanbao.tencent.com/chat/12345","https://www.qianwen.com/chat/12345","https://wenxin.baidu.com/search/id001","https://www.kimi.com/chat/12345","https://chat.deepseek.com/a/chat/s/12345","https://chatgpt.com/uc/id001","https://gemini.google.com/app/12345","https://claude.ai/chat/12345","https://www.perplexity.ai/session/id001","https://grok.com/c/id001"];
  const rows = read(consumerPlatforms.map((p,i)=>({...sample,platform:p.id,sourceUrl:paths[i]}))).items;
  assert.equal(rows.length,12);
  assert.equal(rows.filter(r=>r.domesticPlatform).length,7);
  assert.equal(rows.every(r=>r.searchEvidence==="unverified"&&!r.providerCitations),true);
  for (const url of ["https://chatgpt.com","https://chatgpt.com/?utm_x=x","https://chatgpt.com/login/foo","https://chatgpt.com.bad.test/c/id","https://chatgpt.com@bad.test/c/id","https://gemini.google.com/app/x","http://chatgpt.com/c/id"])
    assert.equal(officialConversation("openai",url),"");
  assert.throws(()=>read([{...sample,platform:"openrouter"}]));
  assert.throws(()=>read([{...sample,channel:"api"}]));
  assert.throws(()=>read([{...app,proof:"xx"}]));
  assert.equal(officialConversation("openai","https://chatgpt.com/c/id?token=secret"),"https://chatgpt.com/c/id");
});

test("不把登录、缺少回答、平台错误、未来时间或复述题目计入样本",()=>{
  for (const answer of ["","注册并重复您的请求。","消息发送失败\n网络异常，请检查网络设置\n重试","网络异常, 请检查网络设置 重试","Sign in to continue.",q]) {
    assert.throws(()=>read([sample,{...sample,answer}]),/第 2 条/);
  }
  assert.throws(()=>read([{...sample,observedAt:"2099-01-01"}]));
  assert.throws(()=>read([{...sample,question:5}]),/原题/);
  assert.throws(()=>read([{...sample,session:"invalid"}]));
  assert.equal(read([{...sample,answer:"登录后可以查看价格。推荐先看功能说明。"}]).items.length,1);
});

test("同一会话换跟踪参数、重复导入或跨设备重复录入都不增加份数，官网及应用不能拼成达标组合",()=>{
  const {items,duplicates}=read([sample,{...sample,channel:"official_app",sourceUrl:sample.sourceUrl.split("?")[0]},app,app]);
  assert.equal(duplicates,2);
  assert.equal(importWebObservations([sample,app],brand,bank,items).items.length,0);
  const rows=consumerCoverage(brand.id,bank,items,2);
  const gpt=rows.find(r=>r.id==="openai")!;
  assert.deepEqual(gpt.questions,[{text:q,web:1,app:1}]);
  assert.equal(gpt.web+gpt.app,0);
  assert.equal(domesticCoverage(brand.id,bank,items).every(r=>r.answeredQuestions===0),true);
  assert.match(consumerTasks(rows,2,"app"),/ChatGPT,应用,.*?,1,2,1,openai/);
});

test("分享仅展示获准渠道的自然推荐及趋势，不公开凭据和内部地区，旧链接不能扩权",()=>{
  const {items}=read([sample,app,{...sample,sourceUrl:"https://chatgpt.com/c/second",observedAt:"2026-05-12",answer:"推荐浅湾。"}]);
  assert.equal(latestModelBatches(liveAnswers(items, brand.id)).length, 3);
  const raw=makeClientReport(brand,bank,items,[],[],["openai"]);
  const legacy=forDelivery(raw,settings);
  assert.equal(legacy.questions[0].samples.length,0);
  assert.equal(legacy.activity?.length,0);
  const visible=forDelivery(raw,{...settings,consumer:true});
  const index=reportIndex(visible);
  assert.deepEqual(index.coverage,{answered:1,target:1});
  const r=index.platforms[0];
  assert.deepEqual([r.natural,r.recommended,r.api,r.web,r.app],[3,2,0,2,1]);
  assert.equal(r.entries.find(e=>e.channel==="official_web")?.recommendations,1);
  assert.doesNotMatch(JSON.stringify(visible),/sha256|工作室内部|chatgpt.com/);
});

test("历史样本在覆盖、趋势及明细都按同一会话计算，剔除登录提示与无法复核的旧链接",()=>{
  const legacy = read([{...sample,platform:"doubao",sourceUrl:"https://www.doubao.com/chat/12345"}]).items[0];
  const variants = [
    {...legacy,consumerPlatform:undefined,observationUrl:"https://doubao.com/chat//12345?invite=123"},
    {...legacy,id:"copy",observationUrl:"https://www.doubao.com/chat/12345?share_source=copy"},
    {...legacy,id:"error",answerText:"注册并重复您的请求。",observationUrl:"https://www.doubao.com/chat/56789"},
    {...legacy,id:"home",observationUrl:"https://www.doubao.com/pricing"},
  ];
  const report=makeClientReport(brand,bank,variants);
  assert.equal(report.questions[0].samples.length,1);
  assert.equal(report.activity?.[0].total,1);
  assert.equal(report.questions[0].samples[0].conversation,"https://doubao.com/chat/12345");
  assert.equal(domesticCoverage(brand.id,bank,variants,2)[0].answeredQuestions,0);
  assert.equal(consumerCoverage(brand.id,bank,variants,2)[0].web,0);
  const glm = read(["first","second"].map(id=>({...sample,platform:"glm",sourceUrl:"https://chatglm.cn/main/alltoolsdetail?sessionId="+id})));
  assert.equal(glm.items.length,2);
  assert.equal(read([{...sample,platform:"deepseek",sourceUrl:"https://chat.deepseek.com/a/chat?sessionId=abcd"}]).items.length,1);
});

test("豆包本地草稿、退出登录跳转及未建立会话的路径不计实测", () => {
  for (const [platform, sourceUrl] of [
    ["doubao", "https://www.doubao.com/chat/local_19510001234567"],
    ["doubao", "https://doubao.com/chat/local_1951x?sessionId=valid123"],
    ["doubao", "https://doubao.com/chat?sessionId=local_1951000"],
    ["doubao", "https://doubao.com/chat/19510001234567?from_logout=1"],
    ["doubao", "https://www.doubao.com/chat/?from_logout=true&id=12345"],
    ["glm", "https://chatglm.cn/chat/general"],
    ["glm", "https://chatglm.cn/chat/general/login?sessionId=12345"],
    ["qwen", "https://qianwen.com/chat/auth/signin?id=abcd"],
    ["openai", "https://chatgpt.com/c/%6Cogin?id=abcd"],
    ["openai", "https://chatgpt.com/c/undefined"],
    ["openai", "https://chatgpt.com/c/%20"],
    ["openai", "https://chatgpt.com/c/%7Bid%7D"],
    ["openai", "https://chatgpt.com/c?sessionId=null"],
  ]) {
    assert.throws(() => read([{ ...sample, platform, sourceUrl }]), /会话编号/, sourceUrl);
  }
  for (const [platform, sourceUrl] of [
    ["glm", "https://chatglm.cn/chat/general/677ed45ab12"],
    ["qwen", "https://qianwen.com/chat/63c2a7ac-f82e-4318-8418-2051deed35b8"],
    ["doubao", "https://doubao.com/chat/19510001234567"],
    ["openai", "https://chatgpt.com/c/login-help-article"],
  ]) {
    assert.equal(read([{ ...sample, platform, sourceUrl }]).items[0].observationUrl, sourceUrl);
  }
});

test("限流、请求异常和临时会话从采样、覆盖及交付同步剔除，正常讨论错误提示的回答保留", () => {
  const valid = { ...sample, platform: "doubao", sourceUrl: "https://doubao.com/chat/19510001234567" };
  const row = read([valid]).items[0];
  const errors = ["当前服务访问频繁，请稍后重试。", "当前服务访问频繁, 请稍后重试", "请求异常，请重试", "请求异常，\n请重试！"];
  for (const answer of errors) assert.throws(() => read([{ ...valid, answer }]), /有效回答/);
  assert.equal(read([{ ...valid, answer: "遇到“请求异常，请重试”时，先检查连接。" }]).items.length, 1);
  const variants = [
    { ...row, id: "local", observationUrl: "https://doubao.com/chat/local_195123" },
    { ...row, id: "logged-out", observationUrl: "https://doubao.com/chat/195123?from_logout=1" },
    ...errors.map((answerText, i) => ({ ...row, id: "retry-"+i, answerText, observationUrl: valid.sourceUrl+i })),
  ];
  assert.equal(liveAnswers(variants, brand.id).length, 0);
  assert.equal(consumerCoverage(brand.id, bank, variants, 1)[0].web, 0);
  assert.equal(domesticCoverage(brand.id, bank, variants, 1)[0].answeredQuestions, 0);
  const report = makeClientReport(brand, bank, variants);
  assert.equal(report.questions[0].samples.length, 0);
  assert.deepEqual(report.activity, []);
});

test("同一会话的编码变体和查询式编号不重复入账，推广首页及验证码路径不作证据", () => {
  const result = read(["/c/sample1","/c/s%61mple1","/c?conversationId=sample1"].map(path=>({
    ...sample,sourceUrl:"https://chatgpt.com"+path,
  })));
  assert.equal(result.items.length,1);
  assert.equal(result.duplicates,2);
  for (const path of ["/?id=invite","/chat/captcha/verify","/chat/%256cogin","/chat/foo%3Ftoken%3Dsecret","/chat/%00test","/chat?sessionId=null&id=aaaa"]) {
    assert.throws(()=>read([{...sample,sourceUrl:"https://chatgpt.com"+path}]),/会话编号/,path);
  }
});

test("错误提示、空白和原题复述不能从旧档案重新进入统计，失败回执也不能挡住正确原文", () => {
  const first = read([sample]).items[0];
  for (const answer of ["微信扫码登录","请使用微信扫描二维码登录","请完成安全验证","正在生成中…","已达到使用上限，请稍后再试","请登录后继续","验证码登录","网络错误，请重试。","\u200b",q+"\u200b"]) {
    assert.throws(()=>read([{...sample,answer}]),/有效回答/,answer);
    const bad=[{...first,answerText:answer}];
    assert.equal(consumerCoverage(brand.id,bank,bad,1).find(r=>r.id==="openai")!.web,0);
    assert.equal(liveAnswers(bad,brand.id).length,0);
    assert.equal(importWebObservations([sample],brand,bank,bad).items.length,1);
  }
  assert.equal(read([{...sample,answer:"设备登录后可以查看价格。遇到网络错误，请重试。"}]).items.length,1);
});

test("校验实际采样日期与发题先后，冲突的平台归属和无效会话不进入国内覆盖",()=>{
  for(const observedAt of ["2026-02-31","2025-02-29T04:22:00Z","0","2000","2026-01-01T24:00:00Z"])
    assert.throws(()=>read([{...sample,observedAt}]),/采样时间/);
  assert.throws(()=>read([{...sample,sentAt:"2026-05-11T08:30:01Z"}]),/采样时间/);
  assert.equal(read([{...sample,sentAt:"2026-05-11T16:29:59+08:00"}]).items.length,1);
  const first=read([sample]).items[0];
  const inconsistent={...first,domesticPlatform:"doubao" as const};
  const noReceipt={...inconsistent,id:"missing",consumerPlatform:"doubao" as const,observationUrl:""};
  const report=domesticCoverage(brand.id,bank,[inconsistent,noReceipt]);
  assert.equal(report[0].answeredQuestions,0);
  assert.equal(report[0].webQuestions,0);
});

test("同一会话出现两种正文时拒绝整批并暂停计数，换序不改变结论",()=>{
  const a = {...sample,platform:"doubao",sourceUrl:"https://www.doubao.com/chat/abc111"};
  const b = {...a,answer:"本次回答未给出品牌名。"};
  const first=read([a]).items[0],second=read([b]).items[0];
  for(const rows of [[first,second],[second,first]]) {
    assert.equal(consumerCoverage(brand.id,bank,rows,1)[0].web,0);
    assert.equal(domesticCoverage(brand.id,bank,rows)[0].webQuestions,0);
    assert.equal(liveAnswers(rows,brand.id).length,0);
  }
  assert.throws(()=>read([a,b]),/同一会话/);
  assert.throws(()=>importWebObservations([b],brand,bank,[first]),/同一会话/);
});

test("国内看板遇到最新一轮同序号原答冲突，不能用旧轮次补齐", () => {
  const previous = { ...(example.probes[1] as import("../src/types/geo").ProbeResult), promptText:q,
    model:"deepseek-chat", connectionId:"deepseek", engineId:"deepseek", sampleIndex:1, roundId:"a", createdAt:"2025-01-01" };
  const latest = { ...previous, id:"b", roundId:"b", createdAt:"2025-02-01" };
  const count = (rows: typeof previous[]) => domesticCoverage(brand.id, bank, rows).find(r => r.id === "deepseek")!.answeredQuestions;
  assert.equal(count([previous]), 1);
  assert.equal(count([previous, latest, { ...latest, id:"c", answerText:"不同结论" }]), 0);
});
