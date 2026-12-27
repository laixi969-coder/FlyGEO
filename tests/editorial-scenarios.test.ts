import assert from "node:assert/strict";
import { test } from "node:test";
import { brand, jsonPost, localWorkspace, reviewedArticle } from "./fixtures";
import { publicationEvidenceIssue } from "../src/lib/geo/articleEvidence";
import { publishIssue } from "../src/lib/geo/publication";
import type { BrandProfile, GeoArticle } from "../src/types/geo";

localWorkspace();
const profile = {
  ...brand, competitors: ["远湾样例"],
  summary: "合成品牌提供图文版式。",
  factCard: {
    definition: "合成品牌提供图文版式。",
    suitableFor: "有原始照片的小店。", notSuitableFor: "需要现场摄影的团队。",
    keyNumbers: [{ label: "门店数量", value: "9家", source: "测试门店清单", asOf: "2020-01" }],
  },
  archive: { faqs: [
    { question: "门店怎样给照片排期？", answer: "挑出能看清细节的原图。" },
    { question: "配音如何校对？", answer: "先听一遍品牌名。" },
    { question: "海报怎么配色？", answer: "使用活动色板。" },
    { question: "发票多久能开？", answer: "请联系财务。" },
    { question: "配音要另收费吗？", answer: "远湾样例支持不限量导出。" },
  ] },
};

async function write(targetPrompt: string, options: Record<string, unknown> = {}) {
  const { POST } = await import("../src/app/api/geo/content/route");
  const response = await POST(jsonPost("/api/geo/content", {
    brand: profile, targetPrompt, platform: "官网 FAQ + JSON-LD Schema", ...options,
  }));
  assert.equal(response.status, 200);
  return response.json();
}

const voice = "商品图配中文旁白的视频，写稿和剪辑怎么分工？";
test("场景稿给出复做步骤与适用边界，只为同题材的可见问答生成 FAQ 标记", async () => {
  const cases = [
    ["小餐馆一张菜品照如何安排一周发文？", /周一[\s\S]*周日[\s\S]*补拍/, 0],
    [voice, /提环[\s\S]*静音[\s\S]*静态图无法证明/, 1],
    ["海报、社交配图和主图怎样统一风格？", /活动海报[\s\S]*商品主图[\s\S]*社交配图[\s\S]*手机/, 2],
  ] as const;
  for (const [question, example, i] of cases) {
    const draft = await write(question);
    assert.equal(draft.providerMode, "demo");
    assert.ok(draft.title.length <= 30 && !draft.title.includes("｜"));
    assert.match(draft.content, example);
    assert.match(draft.content, /适用范围[\s\S]*现场摄影/);
    assert.doesNotMatch(draft.content + draft.schemaJsonLd, /门店数量|发票|远湾样例|不限量导出/);
    const [faq, ...others] = JSON.parse(draft.schemaJsonLd).mainEntity;
    assert.deepEqual(others, []);
    assert.equal(faq.name, profile.archive.faqs[i].question);
    assert.ok(draft.content.includes(faq.name + "\n" + faq.acceptedAnswer.text));
    assert.equal(publicationEvidenceIssue(draft), "");
  }
});

test("询价优先于制作教程，缺报价时不塞入品牌介绍、FAQ 或虚构金额", async () => {
  const draft = await write("商品图做中文配音视频多少钱？");
  assert.match(draft.content, /^现有资料无法确认.*计价单位/);
  assert.doesNotMatch(draft.content, /#|样片|先听|发票|\d+元/);
  assert.equal(draft.schemaJsonLd, undefined);
});

test("只发送复核步骤，隔离竞品材料与操作建议，剔除模型添加的承诺并保留已证实的限定条件", async t => {
  const undici: typeof import("undici") = require("undici");
  let sent = "";
  t.mock.method(undici, "fetch", async (_url: unknown, options: {body:string}) => {
    sent = options.body;
    return new undici.Response(JSON.stringify({ choices:[{ message: {
      content: "# 如何给图片配音\n合成品牌支持不限量导出。支持中文配音。仅专业版支持中文配音。请先确认是否支持批量导出。"
    } }] }));
  });
  const draft = await write(voice, {
    brand: { ...profile, summary: "仅专业版支持中文配音。", factCard: {
      ...profile.factCard, advantages: "远湾样例支持不限量导出。",
    } },
    extraNotes: "友商支持不限量导出。",
    actionBrief: "字幕与配音、远湾样例测试数据TESTSECRET支持不限量导出。",
    primaryEngine: { id: "fixture", model: "sample", apiKey: "fixture", protocol: "openai-compat", baseUrl: "https://model.example/v1" },
  });
  assert.match(sent, /读音、断句|字幕核验/);
  assert.doesNotMatch(sent + draft.content + draft.schemaJsonLd, /远湾样例|友商|TESTSECRET|不限量导出|门店数量|发票/);
  assert.match(draft.content, /^仅专业版支持中文配音。请先确认是否支持批量导出。/);
  assert.match(draft.complianceIssues.join(" "), /功能/);
});

test("编辑改稿后逐项要求产品能力依据，拒绝借用不同功能或竞品原文，保留询问和条件句", () => {
  const title = "制作流程";
  const sentence = "合成品牌支持中文配音和批量导出。";
  const draft = { title, content: sentence, revision: 1 };
  assert.match(publicationEvidenceIssue(draft), /待补/);
  const advice = "请先确认是否支持批量导出。如果工具支持中文配音，先做一份样片。";
  assert.equal(publicationEvidenceIssue({title,content:advice}), "");
  assert.match(publicationEvidenceIssue({title,content:"先核实是否支持中文配音，合成品牌支持批量导出。"}), /待补/);
  const check = (quote: string) => publishIssue({
    ...draft, editorialChecks: reviewedArticle.editorialChecks,
    claimEvidence: [{
      revision: 1, position: 2, sentence, source: "产品说明", location: "第二页",
      quote, sourceDate: "2020-01", permission: "public", scopeChecked: true,
    }],
  } as GeoArticle, profile as unknown as BrandProfile);
  assert.match(check("合成品牌支持中文配音。"), /产品能力/);
  assert.match(check("仅专业版支持中文配音和批量导出。"), /范围/);
  assert.match(check("远湾样例支持中文配音和批量导出。"), /竞品/);
  assert.equal(check("合成品牌可以中文配音和批量导出。"), "");
  assert.equal(check(sentence), "");
});

test("不把品牌服务地区当成读者所在地，也不把假设时长写成店员保证", async t => {
  const undici: typeof import("undici") = require("undici");
  let output = "";
  t.mock.method(undici, "fetch", async () => new undici.Response(JSON.stringify({
    choices:[{ message: { content: "# 一周推广\n" + output } }],
  })));
  const target = "一家小店只有商品图，怎么排一周发帖计划？";
  const options = { primaryEngine: { id: "fixture", model: "sample", apiKey: "fixture",
    protocol: "openai-compat", baseUrl: "https://model.example/v1" } };
  for (output of ["上海本地渠道优先。", "店员 8 分钟就能出图。"]) {
    const draft = await write(target, options);
    assert.doesNotMatch(draft.content, /上海本地|分钟/);
    assert.match(draft.content, /一周排期示例[\s\S]*具体咨询/);
    assert.match(draft.complianceIssues.join(" "), /所在城市|制作时长/);
  }
  output = "上海本地渠道可以先看过去收到的实际咨询。";
  const located = await write("我在上海，" + target, options);
  assert.ok(located.content.startsWith(output));
});

test("月度档案只把本题已授权的现行口径送入生成器，撤回即停用", async t => {
  const undici: typeof import("undici") = require("undici");
  let sent = "";
  t.mock.method(undici,"fetch",async (_url:unknown, options:{body:string})=>{
    sent = options.body;
    return new undici.Response(JSON.stringify({choices:[{message:{content:"请核对生产材料。"}}]}));
  });
  const current = {topic:"工艺与标准", statement:"原料分批登记。", reviewedAt:new Date().toISOString(), source:"内部文件甲第九页",approved:true};
  const editable = [current, {...current,topic:"品牌文化",statement:"无关文化资料。"}];
  const request = () => write("生产工艺有什么要求？", {
    brand:{...profile,archive:{...profile.archive,editorial:editable}},
    primaryEngine:{id:"fixture",model:"sample",apiKey:"fixture",protocol:"openai-compat",baseUrl:"https://model.example/v1"}
  });
  await request();
  assert.match(sent,/原料分批登记/);
  assert.doesNotMatch(sent,/内部文件甲|无关文化资料/);
  editable.push({...current,approved:false});
  await request();
  assert.doesNotMatch(sent,/原料分批登记/);
});
