import assert from "node:assert/strict";
import { test } from "node:test";
import { brand, jsonPost, localWorkspace, reviewedArticle } from "./fixtures";
import type { ArticleClaimEvidence, GeoArticle } from "../src/types/geo";
import { publicationEvidenceIssue } from "../src/lib/geo/articleEvidence";
import { publishIssue } from "../src/lib/geo/publication";
import { previewIssue, readingCopy } from "../src/components/content/ArticleReader";
import { POST as write } from "../src/app/api/geo/content/route";
import { POST as publish } from "../src/app/api/geo/publish-media/route";

localWorkspace();
function article(content:string, quote?:string, patches:Partial<ArticleClaimEvidence>={}) {
  return {
    title:"说明",content,revision:1,targetPrompt:"购买前查什么？",editorialChecks:reviewedArticle.editorialChecks,
    claimEvidence:quote ? [{position:2,revision:1,sentence:content,quote,source:"产品说明",location:"第1页",
      sourceDate:"2020-01",permission:"public",scopeChecked:true,...patches}] : [],
  } as GeoArticle;
}
const invalid = [
  article("支持免费试用。","产品具备内置提环。"),
  article("支持免费试用。","可以试用，另收体验费。"),
  article("可免费配送。","白色款可免费试用。"),
  article("支持中文配音，不支持批量导出。","不支持中文配音，支持批量导出。"),
  article("专业版支持批量导出。","基础版支持批量导出。"),
  article("支持一键生成商品短视频。"),
  article("支持自动配音和批量发布。"),
  article("本产品支持免**费试用**。"),
  article("押金￥180/人。","押金￥180/组。"),
  article("顾客一致好评。","本品为白色。"),
  article("支持中文配音。","支持中文配音。",{validUntil:"2021-01-01"}),
  article("支持中文配音。","支持中文配音。",{revision:2}),
  article("支持中文配音。","支持中文配音。",{permission:"internal"}),
  article("支持中文配音。","支持中文配音。",{sentence:"支持批量制作。"}),
];
test("稿件三道检查共同拒绝错版、错项、正反互换、漏计价单位和无关凭据", () => {
  for (const a of invalid) {
    assert.ok(publicationEvidenceIssue(a),a.content);
    assert.ok(publishIssue(a),a.content);
    assert.ok(previewIssue(a,readingCopy(a).body),a.content);
  }
  for (const a of [
    article("可以免费试用。","支持免费试用。"),
    article("可以免费试用。","支持免费试用，不支持刻字。"),
    article("支持中文配音。","支持中文配音，不支持批量导出。"),
    article("专业版支持批量导出。","专业版可批量导出。"),
    article("专业版支持中文配音，不支持批量导出。","专业版支持中文配音，不支持批量导出。"),
    article("请先确认是否支持自动配音。"),
    article("先拍一张整盘图，再请店员检查细节。"),
    article("押金￥180/组。","押金￥180/组。"),
  ]) {
    assert.equal(publicationEvidenceIssue(a),"",a.content);
    assert.equal(publishIssue(a),"",a.content);
    assert.equal(previewIssue(a,readingCopy(a).body),"",a.content);
  }
});

test("旧版不完整材料不会授权新主张，也不阻塞无主张新稿，未来签核无效",()=>{
  const legacy = { revision:1, permission:"internal" } as ArticleClaimEvidence;
  const safe = { ...article("先用原图核查尺寸。"), revision:2, claimEvidence:[legacy] };
  assert.equal(previewIssue(safe,safe.content),"");
  assert.match(publicationEvidenceIssue({...safe,content:"支持免费试用。"}),/待补/);
  const future = article("先用原图核查尺寸。");
  future.editorialChecks = future.editorialChecks?.map(check=>({...check,checkedAt:"2999-01-01T00:00:00Z"}));
  assert.match(publishIssue(future),/审校/);
});

test("原稿中仍有编辑提示、链接凭据、内部材料时不发稿，核实过的公开稿不发送内部原题",async t=>{
  const transport:typeof import("undici")=require("undici");
  const sent:string[]=[];
  t.mock.method(transport,"fetch",async (_url: unknown,options:{body:string})=>{
    sent.push(options.body);
    return new transport.Response(JSON.stringify({orderId:"synthetic"}));
  });
  const send=(a:GeoArticle)=>publish(jsonPost("/api/geo/publish-media",{
    ...reviewedArticle,title:a.title,content:a.content,claimEvidence:a.claimEvidence,
    targetPrompt:"内部原题-不对外",webhookUrl:"https://media.example/submit",
  }));
  for(const a of [article("编辑核对 · 保密草稿\n先读说明。"),article("来源：https://docs.example/q?token=private"),
    article("内部资料：保密备忘。"),...invalid]){
    assert.ok(publishIssue(a),a.content);
    assert.equal((await send(a)).status,422,a.content);
  }
  assert.equal(sent.length,0);
  const approved=article("专业版支持批量导出。","专业版支持批量导出。");
  assert.equal((await send(approved)).status,200);
  assert.equal(sent.length,1);
  assert.match(sent[0],/支持批量导出/);
  assert.doesNotMatch(sent[0],/内部原题|产品说明|claimEvidence/);
});

test("内部素材不进模型、演示稿、FAQ 和结构化数据；模型虚构能力不进入成稿",async t=>{
  const transport:typeof import("undici")=require("undici");
  let sent="";
  t.mock.method(transport,"fetch",async (_url:unknown,options:{body:string})=>{
    sent=options.body;
    return new transport.Response(JSON.stringify({choices:[{message:{content:
      "# 工具说明\n支持一键生成商品短视频。可以自动配音和批量发布。先用原图核查尺寸。"}}]}));
  });
  const targetPrompt="能做商品短视频吗？";
  const data={
    brand:{...brand,summary:"内部资料：不公开的代号。",archive:{faqs:[{question:targetPrompt,answer:"内部备注：私有口径。"}]}},
    targetPrompt,platform:"官网 FAQ + JSON-LD Schema",extraNotes:"编辑核对 · 不得外发的任务",
  };
  const draft=async (live:boolean)=>{
    const res=await write(jsonPost("/api/geo/content",{...data,primaryEngine:live?{id:"fixture",model:"sample",apiKey:"fixture",
      protocol:"openai-compat",baseUrl:"https://model.example/v1"}:undefined}));
    assert.equal(res.status,200);
    return res.json();
  };
  const generated=await draft(true);
  assert.match(generated.content,/先用原图核查尺寸/);
  assert.doesNotMatch(generated.content,/一键生成|自动配音|批量发布/);
  const demo=await draft(false);
  assert.doesNotMatch(JSON.stringify({sent,generated,demo}),/不公开的代号|私有口径|不得外发的任务/);
});

test("模型复述旧简介里的同项报价不能覆盖事实卡，补充资料中不同收费项仍保留",async t=>{
  const transport:typeof import("undici")=require("undici");
  t.mock.method(transport,"fetch",async()=>new transport.Response(JSON.stringify({
    choices:[{message:{content:"# 门店报价\n起步价260元。配送费20元。请到店复核。"}}],
  })));
  const res=await write(jsonPost("/api/geo/content",{
    brand:{...brand,summary:"起步价260元。",factCard:{keyNumbers:[{label:"起步价",value:"180元",source:"门店公示",asOf:"2020-01"}]}},
    targetPrompt:"起步价多少钱？",platform:"知乎深度评测",extraNotes:"配送费20元。",
    primaryEngine:{id:"fixture",model:"sample",apiKey:"fixture",protocol:"openai-compat",baseUrl:"https://model.example/v1"},
  }));
  assert.equal(res.status,200);
  const draft=await res.json();
  assert.equal(draft.content,"配送费20元。请到店复核。");
  assert.match(draft.complianceIssues.join(" "),/价格/);
});
