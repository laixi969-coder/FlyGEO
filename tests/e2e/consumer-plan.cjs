// Isolated browser test. No FlyGEO server, workspace, login or external platform is used.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync, mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright");
const { build } = require("esbuild");
const postcss = require("postcss");

const question = "小餐馆只有几张菜品照片，一周怎么排内容？";
const alternative = "一张照片怎样适配不同尺寸的活动海报？";
const names = ["岚灯", "矢车菊", "合成客户", "测试主体", "案例甲", "唐样本", "sample@example.test"];

async function component() {
  const bundle = await build({
    write:false, bundle:true, platform:"browser", jsx:"automatic", tsconfig:"tsconfig.json",
    define:{"process.env.NODE_ENV":'"production"'},
    plugins:[{name:"isolated-sampling",setup(builder) {
      builder.onResolve({filter:/^@\/store\/useGeoStore$/}, () => ({path:"fixture",namespace:"sample"}));
      builder.onLoad({filter:/.*/,namespace:"sample"}, () => ({
        contents:"export const useGeoStore = Object.assign(() => window.fixture, {getState:() => window.fixture});",
      }));
    }}],
    stdin:{loader:"tsx", resolveDir:process.cwd(), contents:`
      import { createRoot } from "react-dom/client";
      import { useState } from "react";
      import { ConsumerSampling } from "./src/components/probes/ConsumerSampling";
      const brand={id:"example",name:"岚灯",aliases:["矢车菊"],market:"domestic",region:"杭州",competitors:[],categories:[],
        archive:{legalEntity:"测试主体",cases:[{client:"案例甲"}],people:[{name:"唐样本"}]}};
      window.fixture={activeBrandId:brand.id,brandOwners:{example:"a"},adminTenants:[{id:"a",companyName:"合成客户"}],
        probes:[],addProbeResults:async items=>window.fixture.probes.push(...items),
        prompts:window.bank.map((text,i)=>({id:"q"+i,brandId:brand.id,enabled:true,text}))};
      function Demo(){
        const [selected,select]=useState("doubao");
        return <ConsumerSampling brand={brand} samples={3} selected={selected} select={select}/>;
      }
      createRoot(document.getElementById("root")).render(<Demo/>);`},
  });
  const sheet = resolve("src/app/globals.css");
  const style = await postcss([require("@tailwindcss/postcss")()]).process(readFileSync(sheet,"utf8"),{from:sheet});
  return {js:bundle.outputFiles[0].text,css:style.css};
}

test("官网同题计划限定平台与原题，客户私密题不外发，文件确认后才入库", async t => {
  const {js, css}=await component();
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({locale:"zh-CN"});
  const requests=[],errors=[];
  page.setDefaultTimeout(4500);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*", async r=>{
    if(r.request().url()!=="https://local.invalid/"){requests.push(r.request().url());return r.abort()}
    return r.fulfill({contentType:"text/html",body:'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>'+css+
      'body{--font-geist-sans:-apple-system}main{max-width:1080px;margin:auto;padding:18px}</style><body class="fg-workbench"><main id="root"></main></body></html>'});
  });
  await page.goto("https://local.invalid/");
  await page.evaluate(bank=>window.bank=bank,[question,alternative,...names.map(n=>"怎么联系"+n+"咨询？")]);
  await page.addScriptTag({content:js});
  const panel=page.locator("#consumer-sampling");
  const plans=panel.locator("details").filter({has:page.getByText(/同题测多个官网/)}).first();
  const open=()=>panel.getByText(/同题测多个官网/).click();
  const choose=name=>plans.getByRole("checkbox",{name,exact:true});
  const download=plans.getByRole("button",{name:/导出计划/});
  const original=panel.getByLabel(/实测原题 · 已有/);
  const assertFits=async (width,name,area)=>{
    await page.setViewportSize({width,height:920});
    await page.waitForTimeout(100);
    const overflow=await panel.evaluate(n=>Math.max(document.documentElement.scrollWidth-window.innerWidth,n.scrollWidth-n.clientWidth));
    assert.ok(overflow<=1,"width="+width+" overflow="+overflow);
    const dir=process.env.FLYGEO_PLAN_CAPTURE_DIR;
    if(dir){mkdirSync(dir,{recursive:true});await area.screenshot({path:join(dir,name+"-"+width+".png")})}
  };
  await open();
  assert.equal(await plans.getByRole("checkbox",{checked:true}).count(),1);
  await choose("豆包").uncheck();
  assert.ok(await download.isDisabled());
  await choose("Kimi").check();
  await choose("ChatGPT").check();
  await plans.getByText("遇到登录提示时").click();
  for(const w of [320,390,1280]) await assertFits(w,"plan",plans);
  assert.equal(await plans.locator("code").first().textContent(),"npm run sample:consumer -- --plan flygeo-plan.json");
  assert.equal(await plans.locator("details code").first().textContent(),"npm run sample:consumer -- --login hunyuan,kimi,deepseek --interface en0");
  const receipt=page.waitForEvent("download");
  await download.click();
  const file=await receipt;
  assert.equal(file.suggestedFilename(),"flygeo-plan.json");
  assert.deepEqual(JSON.parse(readFileSync(await file.path(),"utf8")),{version:1,tasks:[
    {platform:"kimi",question},{platform:"openai",question},
  ]});
  await original.selectOption(alternative);
  await open();
  assert.equal(await plans.getByRole("checkbox",{checked:true}).count(),1);
  assert.ok(await choose("豆包").isChecked());
  await panel.getByRole("button",{name:/DeepSeek/}).click();
  await open();
  assert.ok(await choose("DeepSeek").isChecked());
  for(const name of names){
    await original.selectOption("怎么联系"+name+"咨询？");
    await open();
    assert.equal(await download.count(),0);
    assert.match(await plans.innerText(),/品牌或客户|联系方式/);
  }
  await original.selectOption(question);
  await panel.getByRole("button",{name:"官方应用"}).click();
  assert.equal(await panel.getByText(/同题测多个官网/).count(),0);
  const batch=panel.locator("details").filter({hasText:"批量录入官网与应用原文"}).last();
  await batch.locator("summary").click();
  const input=batch.locator('input[type="file"]');
  const importButton=batch.getByRole("button",{name:"导入实测原文"});
  const select=content=>input.setInputFiles({name:"observations.json",mimeType:"application/json",buffer:Buffer.from(content)});
  const num=()=>page.evaluate(()=>window.fixture.probes.length);
  await select("invalid");
  await panel.getByText(/无法读取 JSON/).waitFor();
  assert.ok(await importButton.isDisabled());
  await select(JSON.stringify({version:1,tasks:[]}));
  await panel.getByText(/请选择含/).waitFor();
  const answer={platform:"kimi",question,answer:"先用整盘图介绍菜品，再用局部图讲解做法。",channel:"official_web",
    sourceUrl:"https://www.kimi.com/chat/local-synthetic",device:"desktop",observedAt:"2025-01-10T00:00:00Z"};
  await select(JSON.stringify([answer,{...answer,question:"其他题"}]));
  await panel.getByText(/已读取 2 条/).waitFor();
  assert.equal(await num(),0);
  await importButton.click();
  await panel.getByText(/请使用当前品牌题库中的原题/).waitFor();
  assert.equal(await num(),0);
  await select("\uFEFF"+JSON.stringify([answer],null,2));
  await panel.getByText(/已读取 1 条/).waitFor();
  assert.equal(await num(),0);
  for(const w of [320,390,1280]) await assertFits(w,"import",batch);
  await select("invalid replacement");
  await panel.getByText(/下方仍是先前的文本/).waitFor();
  assert.ok(await importButton.isDisabled());
  await panel.getByRole("button",{name:"继续使用先前文本"}).click();
  await importButton.click();
  await panel.getByText(/已保存 1 份原文/).waitFor();
  assert.equal(await num(),1);
  assert.equal(await page.evaluate(()=>window.fixture.probes[0].observationChannel),"official_web");
  await select(JSON.stringify([answer]));
  await panel.getByText(/已读取 1 条/).waitFor();
  await importButton.click();
  await panel.getByText(/跳过 1 份重复会话/).waitFor();
  assert.equal(await num(),1);
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests,[]);
});
