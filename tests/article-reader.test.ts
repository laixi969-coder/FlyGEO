import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ArticleReader, readingCopy, writingHints } from "../src/components/content/ArticleReader";

const title = "办公室咖啡机怎么选";
const targetPrompt = "起步价多少钱？";
const render = (content:string) => renderToStaticMarkup(createElement(ArticleReader, {article:{title, targetPrompt, content}}));

test("成稿保留标题、顺序、对照、例外和外链，预览不改变原稿也不露出旧版内部提示", () => {
  const content = [
    "目标问题：" + targetPrompt, "编辑核对 · 请补齐来源", "卖点复核 · 选一个卖点", "编辑参考 · 渠道格式",
    "起步价为180元（来源：价目表，2026-10）。", "## 比较两种方案", "- **按杯**", "- 买断",
    "| 方案 | 服务 |", "| :--- | ---: |", "| 按杯 | 基础保养 |", "| 买断 | 单独购买 |",
    "3. 核对清洁成本", "> 仅限上海地区，不适用于非标设备。",
    "来源：[价目表](https://reference.example/a)", "编辑说明：适用门店以清单为准。",
  ].join("\n");
  const original = Object.freeze({ title, targetPrompt, content });
  assert.equal(readingCopy(original).hidden, 4);
  const html = render(content);
  assert.equal(original.content, content);
  assert.match(html, /<h2[^>]*>办公室咖啡机怎么选<\/h2>/);
  assert.match(html, /<h3[^>]*>比较两种方案/);
  assert.match(html, /<ul[^>]*>.*<strong>按杯<\/strong>/);
  assert.match(html, /<table[^>]*>.*<th scope="col".*>服务<\/th>.*单独购买.*<\/table>/);
  assert.match(html, /<li value="3">核对清洁成本/);
  assert.match(html, /仅限上海地区，不适用于非标设备/);
  assert.match(html, /href="https:\/\/reference.example\/a"/);
  assert.match(html, /编辑说明：适用门店以清单为准/);
  assert.doesNotMatch(html, /请补齐来源|选一个卖点|渠道格式|目标问题：/);
  assert.match(html, /预览已隐藏 4 行/);
});

test("模型 HTML 和危险地址只显示文字，表格列数不齐仍保留原内容", () => {
  const html = render('<script>alert(1)</script>\n[链接](javascript:alert(1))\n|名称|内容|\n|---|---|\n|限定|日期|额外说明|');
  assert.doesNotMatch(html, /<script|href="javascript:/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /限定\|日期\|额外说明/);
});

test("编辑提示定位询价首段、空话、重复和无出处主张，直答且标明出处时不提示", () => {
  const notes = (content:string) => writingHints({title, targetPrompt, content}).join("\n");
  const advice = notes("随着技术发展，本产品值得信赖。我们始终坚持为顾客提供更好的体验。我们始终坚持为顾客提供更好的体验。起步价180元。");
  assert.match(advice, /首段.*计价单位/);
  assert.match(advice, /值得信赖.*规格/);
  assert.match(advice, /重复出现/);
  assert.match(advice, /起步价180元.*出处/);
  assert.equal(notes("起步价180元（来源：上海门店价目表，2026-12）。仅限上海门店。"), "");
  assert.equal(notes("现有资料无法确认这笔费用，请向门店索取现行价目表。"), "");
});

test("只折叠首行与标题完全相同的一级标题，保留不同标题、三级标题和每个表头", () => {
  const content = [
    "## **编辑核对 ·** 保密备注", "**目标问题：** " + targetPrompt,
    "# " + title, "先比较用量。", "## 先算预算", "### 有哪些例外？",
    "| 计价 | 限制 |", "| --- | --- |", "| 按杯 | 节假日除外 |",
  ].join("\r\n");
  const { body, hidden } = readingCopy({title, content, targetPrompt});
  assert.equal(hidden, 2);
  assert.ok(body.startsWith("先比较用量。"));
  const html = render(content);
  assert.equal(html.split(title).length, 2);
  assert.match(html, /<h4[^>]*>有哪些例外？/);
  assert.match(html, /data-label="限制"[^>]*><span>节假日除外<\/span>/);
  assert.doesNotMatch(html, /保密备注|目标问题：/);
  assert.match(render("# 另一份报价\n报价详情"), /<h3[^>]*>另一份报价<\/h3>/);
});

test("当前版本的内部凭据和含授权信息的链接不允许导出，历史凭据与历史正文不进入预览", () => {
  const evidence = {revision:1,position:2,sentence:"当月报价",source:"内部登记表",location:"本机文件",quote:"内部原文",
    sourceDate:"2025-01",permission:"internal" as const,scopeChecked:true};
  const draft = {title, targetPrompt, content:"当月报价", claimEvidence:[evidence],
    revisions:[{revision:1,title:"保密旧标题",content:"保密旧正文"}]};
  const preview = (revision:number) => renderToStaticMarkup(createElement(ArticleReader, { article:{...draft,revision} }));
  assert.match(preview(1), /本版有未获公开授权的依据/);
  assert.doesNotMatch(preview(2), /本版有未获公开授权的依据|内部登记表|本机文件|内部原文|保密旧/);
  for(const row of ["https://x.example/?token=secret", "https://user:pwd@x.example/", "https://x.example/?foo=1&access_token=secret"]) {
    const markup = render(row);
    assert.match(markup, /请先改用公开链接/);
    assert.equal((markup.match(/ disabled=""/g) || []).length, 2);
  }
  assert.match(render("# " + title), /请先补充正文/);
});
