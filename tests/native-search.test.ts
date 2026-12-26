import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { DEFAULT_TEXT_ENGINES, requestsProbeSearch } from "../src/data/engines";
import { callTextEngine } from "../src/lib/llm/adapter";
import { handleProbe } from "../src/lib/server/probe";
import { computeProtocolHash } from "../src/lib/geo/diagnostics";
import { retestSetup } from "../src/lib/geo/retests";
import type { BrandProfile, GeoArticle, ProbeResult, TextEngineConfig } from "../src/types/geo";
import { brand, jsonPost, localWorkspace } from "./fixtures";

localWorkspace();
const cited = "https://source.example/coffee";
const seen = "https://unused.example/";
const printed = "https://text.example/";
const answer = "内容举例 [1] " + printed;
const engine = (id: string): TextEngineConfig => ({
  ...DEFAULT_TEXT_ENGINES.find(e => e.id === id)!, apiKey: "my-test-key", retrievalMode:"web", probeWebSearch: true,
});
function transport(t: TestContext) {
  let next: unknown;
  const calls: {url: URL; headers: Headers; data: Record<string, unknown>}[] = [];
  t.mock.method(require("undici"), "fetch", async (url: URL, init: {headers:HeadersInit; body:string}) => {
    calls.push({url, headers:new Headers(init.headers), data:JSON.parse(init.body)});
    return Response.json(next);
  });
  return { calls, reply(value:unknown){next=value;} };
}
const send = (e:TextEngineConfig, probeSearch = true) =>
  callTextEngine({engine:e,userPrompt:"How to choose?",systemPrompt:"Answer",probeSearch});

const message = { type:"message", role:"assistant", status:"completed", content:[{
  type:"output_text", text:answer, annotations:[
    {type:"url_citation",url:cited,start_index:5,end_index:8},
    {type:"url_citation",url:"javascript:invalid",start_index:5,end_index:8},
    {type:"url_citation",url:seen},
  ],
}] };
test("OpenAI 与 Grok 原生搜索仅认完成的调用和正文标注，两者独立，未完成及拒答不计", async t => {
  const mock = transport(t);
  for (const id of ["openai","grok"]) {
    const search = {type:"web_search_call", status:"completed"};
    mock.reply({status:"completed",model:"actual-model",output:[search,message],citations:[seen]});
    const result = await send(engine(id));
    const request = mock.calls.at(-1)!;
    assert.equal(request.url.pathname,"/v1/responses");
    assert.equal(request.headers.get("authorization"),"Bearer my-test-key");
    assert.deepEqual(request.data.tools,[{type:"web_search"}]);
    assert.equal(request.data.store,false);
    assert.equal(result.model,"actual-model");
    assert.equal(result.searchEvidence,"confirmed");
    assert.deepEqual(result.providerCitations,[cited]);
    assert.deepEqual(result.citations,[cited,printed]);
    mock.reply({status:"completed", output:[message]});
    assert.equal((await send(engine(id))).searchEvidence,"not_observed");
    for (const reply of [
      {status:"incomplete",output:[message]},
      {status:"completed",output:[{...search,status:"failed"},message]},
      {status:"completed",output:[{...message,content:[{type:"refusal"}]}]},
    ]) {
      mock.reply(reply);
      await assert.rejects(send(engine(id)), /完整回答/);
    }
  }
});

test("Gemini 只接受可见响应片段引用的网页，过滤未引用候选、隐藏思考与越界索引", async t => {
  const mock = transport(t);
  const candidate = {finishReason:"STOP",content:{parts:[{thought:true,text:"私有思考"},{text:answer}]},
    groundingMetadata:{webSearchQueries:["coffee"],groundingChunks:[{web:{uri:seen}},{web:{uri:cited}}],
      groundingSupports:[
        {segment:{partIndex:0,text:"私有思考"},groundingChunkIndices:[0]},
        {segment:{partIndex:1,text:"与回答不符"},groundingChunkIndices:[0]},
        {segment:{partIndex:1,text:"内容举例"},groundingChunkIndices:[1,1,-1,20]},
      ]}};
  mock.reply({modelVersion:"gemini-served",candidates:[candidate]});
  const e = engine("gemini");
  const result = await send(e);
  assert.equal(mock.calls[0].url.pathname,"/v1beta/models/" + e.model + ":generateContent");
  assert.equal(mock.calls[0].headers.get("x-goog-api-key"),"my-test-key");
  assert.deepEqual(mock.calls[0].data.tools,[{google_search:{}}]);
  assert.equal(result.model,"gemini-served");
  assert.equal(result.text,answer);
  assert.equal(result.searchEvidence,"confirmed");
  assert.deepEqual(result.providerCitations,[cited]);
  mock.reply({candidates:[{...candidate,groundingMetadata:{webSearchQueries:[""],groundingChunks:[{web:{uri:seen}}]}}]});
  const empty = await send(e);
  assert.equal(empty.searchEvidence,"not_observed");
  assert.deepEqual(empty.providerCitations,[]);
  mock.reply({candidates:[{...candidate,finishReason:"MAX_TOKENS"}]});
  await assert.rejects(send(e), /完整回答/);
});

test("Claude 搜索工具错误与暂停不能混入样本，候选页不算回答引用", async t => {
  const mock = transport(t);
  const e = engine("claude");
  const text = {type:"text",text:answer,citations:[{type:"web_search_result_location",url:cited}]};
  const tool = {type:"web_search_tool_result",content:[{type:"web_search_result",url:seen}]};
  mock.reply({stop_reason:"end_turn",content:[tool,text]});
  const result = await send(e);
  assert.equal(mock.calls[0].url.pathname,"/v1/messages");
  assert.deepEqual(mock.calls[0].data.tools,[{type:"web_search_20250305",name:"web_search",max_uses:1}]);
  assert.equal(result.searchEvidence,"confirmed");
  assert.deepEqual(result.providerCitations,[cited]);
  mock.reply({stop_reason:"end_turn",content:[{...tool, content:{type:"web_search_tool_result_error"}},text]});
  await assert.rejects(send(e), /搜索工具/);
  mock.reply({stop_reason:"pause_turn",content:[text]});
  await assert.rejects(send(e), /完整回答/);
});

test("旧版 web 标记、关闭开关、非探测请求均不调用工具；托管密钥和自定义地址拒用新工具", async t => {
  const mock = transport(t);
  const grok = engine("grok");
  mock.reply({choices:[{message:{content:answer}}]});
  for (const e of [{...grok,probeWebSearch:undefined},{...grok,probeWebSearch:false},{...grok,retrievalMode:"none" as const}]) {
    assert.equal(requestsProbeSearch(e), false);
    await send(e);
  }
  await send(grok,false);
  assert.equal(mock.calls.length,4);
  assert.ok(mock.calls.every(call=>call.url.pathname === "/v1/chat/completions" && !call.data.tools));
  const prior = process.env.GROK_XAI_API_KEY;
  process.env.GROK_XAI_API_KEY = "mock-server";
  t.after(() => {if (prior === undefined) delete process.env.GROK_XAI_API_KEY; else process.env.GROK_XAI_API_KEY=prior;});
  await assert.rejects(send({...grok,apiKey:""}), /自有密钥/);
  await assert.rejects(send({...grok,baseUrl:"https://api.x.ai/v1/proxy"}), /预设直连/);
  assert.equal(mock.calls.length,4);
});

test("检索条件进入指纹，旧版基线不会随当前开关自动启用收费工具", async t => {
  const mock = transport(t);
  const e = engine("grok");
  const prompts = [{id:"q",text:"How to choose?"}];
  const b: BrandProfile = {...brand,market:"global",identity:"brand_owner",createdAt:"",updatedAt:""};
  const base = {brand:b,prompts,samplesPerPrompt:1};
  const old = {...e,probeWebSearch:undefined};
  assert.notEqual(computeProtocolHash({...base,engines:[old]}),computeProtocolHash({...base,engines:[e]}));
  const article = {brandId:b.id,targetPrompt:prompts[0].text,linkRecordedAt:"2100-01-01T00:00:00Z"} as GeoArticle;
  const sample = async (target:TextEngineConfig):Promise<ProbeResult[]> => {
    const r = await handleProbe(jsonPost("/api/geo/probe",{...base,mode:"live",engines:[target]}));
    const {results}=await r.json();
    assert.equal(results.length,1);
    return results;
  };
  mock.reply({choices:[{message:{content:answer}}]});
  const prior = await sample(old);
  assert.equal(retestSetup(b,article,prior,[e]).targets[0].probeWebSearch,undefined);
  mock.reply({status:"completed",output:[message]});
  const current = await sample(e);
  assert.equal(current[0].probeConfig?.probeWebSearch,true);
  assert.equal(retestSetup(b,article,current,[e]).targets[0].probeWebSearch,true);
  assert.equal(retestSetup(b,article,current,[old]).targets.length,0);
});

test("Gemini 仅关联有明确可见文本或合法字节范围的片段，拒绝无效字段和矛盾位置",async t=>{
  const mock=transport(t);
  for(const segment of [{startIndex:-1,endIndex:2},{startIndex:0,endIndex:1},{startIndex:0,endIndex:3,text:"举例"},{partIndex:false,text:"内容举例"},{text:"   "},{text:"内容举例",endIndex:8000}]) {
    mock.reply({candidates:[{finishReason:"STOP",content:{parts:[{text:answer}]},groundingMetadata:{
      groundingChunks:[{web:{uri:seen}},{web:{uri:cited}}],
      groundingSupports:[{segment,groundingChunkIndices:[0]},{segment:{endIndex:6,text:"内容"},groundingChunkIndices:[1]}]
    }}]});
    const result=await send(engine("gemini"));
    assert.deepEqual(result.providerCitations,[cited],JSON.stringify(segment));
    assert.equal(result.text,answer);
  }
});
