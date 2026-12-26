import assert from "node:assert/strict";
import { test } from "node:test";
import { brand, jsonPost, localWorkspace, reviewedArticle } from "./fixtures";
import { articleSentences, publicationEvidenceIssue } from "../src/lib/geo/articleEvidence";
import type { ArticleClaimEvidence } from "../src/types/geo";

localWorkspace();
const date = "2026-12-09";
const proof: ArticleClaimEvidence = {
  revision: 1, position: 2, sentence: "起步价为180元。",
  source: "门店收费说明", location: "收费附页第4行", quote: "起步价：180元",
  sourceDate: "2026-11", validUntil: date, permission: "public", scopeChecked: true,
};
const draft = { title: "如何收费", content: proof.sentence, revision: 1, claimEvidence: [proof] };

test("逐句核对不受摘要行数限制，正文位置和版号须一致，普通选购建议不拦截", () => {
  const list = articleSentences({ title: "查看说明", content: "核对资料。".repeat(125) +
    "用户评价很好。可改善睡眠。比上代更省。起步价180元。Costs $40. Better than older models." }, date);
  assert.deepEqual(list.filter(r => r.issue).map(r => r.kind), ["用户评价","效果主张","比较结论","数据或价格","数据或价格","比较结论"]);
  assert.equal(publicationEvidenceIssue({ title: "怎么买", content: "请先询问试用条件。请先向门店确认是否支持刻字。" }, date), "");
  assert.equal(publicationEvidenceIssue(draft, date), "");
  assert.match(publicationEvidenceIssue({ ...draft, revision: 2 }, date), /待补/);
  assert.match(publicationEvidenceIssue({ ...draft, content: "起步价180元。" }, date), /不匹配/);
  assert.match(publicationEvidenceIssue({ ...draft, content: "请注意。" + draft.content }, date), /不匹配/);
  assert.match(publicationEvidenceIssue({ ...draft, content: draft.content.repeat(2) }, date), /第 3 句/);
});

test("授权、截止日及原文位置缺一不可，金额不能在同一段中调换项目", () => {
  const check = (patch: Partial<ArticleClaimEvidence>) =>
    publicationEvidenceIssue({ ...draft, claimEvidence: [{ ...proof, ...patch }] }, date);
  assert.match(check({ location: "" }), /位置/);
  assert.match(check({ permission: "pending" }), /授权/);
  assert.match(check({ permission: "internal" }), /内部/);
  assert.match(check({ sourceDate: "2026-02-29" }), /日期/);
  assert.match(check({ sourceDate: "2026-12-10" }), /日期/);
  assert.match(check({ validUntil: "2026-12-08" }), /过期/);
  assert.match(check({ validUntil: "2026-12-32" }), /截止日期/);
  assert.match(check({ scopeChecked: false }), /适用范围/);
  assert.match(check({ quote: "起步价180元/人" }), /单位/);
  assert.match(check({ quote: "起步价280元，押金180元" }), /项目/);
  assert.equal(check({ sourceDate: "2026-12-09", validUntil: undefined }), "");
});

test("编辑可保留原限定条件做同义改写，不能漏掉限定范围或反转承诺", () => {
  const check = (sentence: string, quote: string) => publicationEvidenceIssue({
    ...draft, content: sentence, claimEvidence: [{ ...proof, sentence, quote }],
  }, date);
  assert.equal(check("白色款可以免费试用。", "白色款支持免费试用。"), "");
  assert.match(check("可以免费试用。", "仅限白色款支持免费试用。"), /范围/);
  assert.match(check("可以免费试用。", "不支持免费试用。"), /否定/);
  assert.match(check("起步价180元（来源：其他渠道）。", "起步价180元"), /出处/);
});

test("已做五项审校也不能外发缺证或过期稿，网关只收到公开正文", async t => {
  const { POST } = await import("../src/app/api/geo/publish-media/route");
  const undici: typeof import("undici") = require("undici");
  const sent: string[] = [];
  t.mock.method(undici, "fetch", async (_url: unknown, options: {body:string}) => {
    sent.push(options.body);
    return new undici.Response(JSON.stringify({ orderId: "FICTIONAL" }));
  });
  const publish = (claimEvidence?: unknown) => POST(jsonPost("/api/geo/publish-media", {
    ...reviewedArticle, title: draft.title, content: draft.content, claimEvidence, webhookUrl: "https://media.example/submit",
  }));
  const valid = { ...proof, sourceDate: "2020-01", validUntil: "" };
  for (const bad of [undefined, "wrong shape", [null], [{ ...valid, permission: "internal" }], [{ ...valid, validUntil: "2020-06-01" }]]) {
    assert.equal((await publish(bad)).status, 422);
  }
  assert.deepEqual(sent, []);
  const response = await publish([valid]);
  assert.equal(response.status, 200);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /起步价为180元/);
  assert.doesNotMatch(sent[0], /收费附页|门店收费说明|scopeChecked|claimEvidence/);
});

test("本地草稿首段直接给出有出处的答案，缺证时不填数字，也不把编辑指令写进正文", async () => {
  const { POST } = await import("../src/app/api/geo/content/route");
  const write = async (source: string) => (await POST(jsonPost("/api/geo/content", {
    brand: { ...brand, factCard: { keyNumbers: [{ label: "起步价", value: "180元", source, asOf: "2020-02" }] } },
    targetPrompt: "起步价多少钱？", platform: "知乎深度评测",
  }))).json();
  const backed = await write("报价单第2页");
  assert.match(backed.content, /^起步价为180元（来源：报价单第2页，2020-02）。/);
  assert.doesNotMatch(backed.content, /编辑参考|编辑说明|目标问题/);
  const missing = await write("");
  assert.match(missing.content, /^现有资料无法确认/);
  assert.doesNotMatch(missing.content, /180元/);
});

test("撰稿时不发送过期或未知时效的资质，保留有条件的合理改写", async t => {
  const { POST } = await import("../src/app/api/geo/content/route");
  const undici: typeof import("undici") = require("undici");
  let request = "";
  t.mock.method(undici, "fetch", async (_url: unknown, options: {body:string}) => {
    request = options.body;
    return new undici.Response(JSON.stringify({ choices: [{ message: { content: "# 试用说明\n白色款可以免费试用。可以免费试用。" } }] }));
  });
  const draft = await (await POST(jsonPost("/api/geo/content", {
    brand: { ...brand, summary: "白色款支持免费试用。", archive: { credentials: [
      {title:"过期证书",validUntil:"2018-01-01"}, {title:"未知证书",validUntil:"待核"}, {title:"长期证书",validUntil:"长期"},
    ] } },
    targetPrompt: "哪些产品可以试用？", platform: "知乎深度评测",
    primaryEngine: { id: "fixture", model: "sample", apiKey: "fixture", protocol: "openai-compat", baseUrl: "https://model.example/v1" },
  }))).json();
  assert.doesNotMatch(request, /过期证书|未知证书/);
  assert.match(request, /长期证书/);
  assert.equal(draft.content, "白色款可以免费试用。");
});

test("官网 FAQ 对同一问答只写一遍，冲突答案不能靠排列次序自动选用", async () => {
  const { POST } = await import("../src/app/api/geo/content/route");
  const question = "是否提供现场安装？", answer = "本店只提供线上安装指导。";
  const build = (second:string, targetPrompt=question) => POST(jsonPost("/api/geo/content", {
    brand:{...brand,archive:{faqs:[{question,answer},{question:"是否提供现场安装?",answer:second},
      {question:"如何核对型号？",answer:"请看机身背面的铭牌。"}]}}, targetPrompt,platform:"官网 FAQ + JSON-LD Schema",
  }));
  const doc = await (await build(answer)).json();
  assert.ok(doc.content.startsWith(answer));
  assert.equal(doc.content.split(answer).length,2);
  assert.equal(JSON.parse(doc.schemaJsonLd).mainEntity.length,2);
  assert.equal((await build("提供现场安装。")).status,409);
  const other = await (await build("提供现场安装。","如何核对型号？")).json();
  assert.doesNotMatch(other.content + other.schemaJsonLd,/安装/);
  assert.equal(JSON.parse(other.schemaJsonLd).mainEntity.length,1);
});

test("提醒不要编造评价不需要评价凭据，其他分句中的真实主张仍需凭据", () => {
  const check = (content: string) => publicationEvidenceIssue({ title:"店员发帖前要检查什么", content }, date);
  assert.equal(check("不要编造用户反馈。没有套餐就别在拼图上写套餐价，也别把店员文案写成顾客评价。"),"");
  assert.match(check("别把文案写成顾客评价，用户评价非常好。"),/待补依据/);
  assert.match(check("顾客评价很好，不要编造顾客评价。"),/待补依据/);
  assert.match(check("不要编造用户反馈，支持免费试用。"),/待补依据/);
});
