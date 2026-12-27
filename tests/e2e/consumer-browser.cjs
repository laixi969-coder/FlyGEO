// Offline browser contract test. No account, live site, local workspace or login window.
require("tsx/cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { consumerPlatforms, officialConversation } = require("../../src/lib/geo/consumerEvidence.ts");
const { isolatedBrowser, hasProfile, ask, visit, onSite } = require("../../scripts/consumer/browser.ts");
const { collect, readTurn } = require("../../scripts/consumer/collect.ts");

const question = "小餐馆周末如何安排菜单照片？";
const answer = "先拍一张能看清整份菜的照片。再标明当天供应的品种和份量，并请店员核对菜单。";
const site = id => consumerPlatforms.find(s => s.id === id);
const rich = 'contenteditable="true" role="textbox"';
const input = {
  ernie: '<textarea id="chat-textarea"></textarea>',
  glm: '<textarea class="el-textarea__inner"></textarea>',
  qwen: `<div ${rich}></div><button id="send" aria-label="发送消息">发送</button>`,
  doubao: `<div data-testid="chat_input_input"><div class="ProseMirror" ${rich}></div></div>
    <button id="send" data-testid="chat_input_send_button">发送</button>
    <div role="dialog">下载电脑版<button onclick="this.parentNode.remove()">关闭</button></div>`,
  hunyuan: `<div class="ql-editor" ${rich}></div>`,
  kimi: `<div class="chat-input-editor" ${rich}></div>`,
  deepseek: '<textarea></textarea>',
  openai: `<div id="prompt-textarea" ${rich}></div>`,
  gemini: `<rich-textarea><div ${rich}></div></rich-textarea>`,
  claude: `<div ${rich}></div>`,
  perplexity: '<textarea id="ask-input"></textarea><button id="send" aria-label="Submit">发送</button><button onclick="this.remove()">Only necessary</button>',
  grok: '<textarea></textarea><button id="send" data-testid="chat-submit">发送</button>',
};
const ernie = `<div class="conversation-flow-answer-container"><div class="ai-entry-block ai-markdown">${answer}</div></div>
  <button data-testid="wise-interact-tts">朗读</button><div data-testid="chat-mode-selector">搜索</div>`;
const glm = `<div class="assistant-message-item"><div class="part-bubble"><div class="markdown-body">${answer}</div></div>
  <button class="message-toolbar__btn">复制</button></div><div class="think-mode-button">GLM-4.6<br>深度思考</div>`;
const qwen = (extra = "") => `<div>Qwen-Plus</div><div class="answer-common-card">
  <div class="qk-markdown qk-markdown-complete">${answer}${extra}</div></div>`;
const replies = {
  ernie, glm, qwen:qwen(),
  doubao:`<div data-testid="receive_message"><div class="markdown-body">${answer}</div></div><button data-testid="message_action_copy">复制</button>`,
  hunyuan:`<div class="agent-chat__bubble--ai"><div class="hyc-content-md">${answer}</div><button class="copy">复制</button></div>`,
  kimi:`<div class="segment-assistant"><div class="markdown">${answer}</div><div class="segment-assistant-actions">分享</div></div>`,
  deepseek:`<div class="ds-message"><div class="ds-markdown">${answer}</div></div><div><button class="ds-icon-button">复制</button></div>`,
  openai:`<div data-message-author-role="assistant"><div class="markdown">${answer}</div></div><button data-testid="copy-turn-action-button">复制</button>`,
  gemini:`<model-response><message-content><div class="markdown">${answer}</div></message-content><button aria-label="复制">复制</button></model-response>`,
  claude:`<div data-is-streaming="false"><div class="font-claude-response">${answer}</div></div><button data-testid="action-bar-copy">复制</button>`,
  perplexity:`<div data-testid="answer"><div class="prose">${answer}</div></div><button aria-label="Copy">Copy</button>`,
  grok:`<div class="response-content-markdown">${answer}</div><button data-testid="copy-button">复制</button>`,
};
const user = `<p>${question}</p>`;
const thread = "/chat/synthetic-session";
const setup = (id, reply = "", path = thread) => `${input[id]}<main></main><script>
  const field=document.querySelector("textarea,[contenteditable]");
  const send=document.querySelector("#send");
  window.submissions=[];
  function submit() {
    const text=field.value ?? field.innerText;
    window.submissions.push(text);
    const main=document.querySelector("main");
    main.innerHTML="<p></p>"+${JSON.stringify(reply)};
    main.firstChild.textContent=text;
    history.pushState(null,"",${JSON.stringify(path)});
  }
  if (send) send.onclick=submit;
  else field.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();submit()}};
</script>`;

// Every byte arrives through Playwright interception. Offline mode additionally blocks unhandled requests.
async function offline(t) {
  const guest = await isolatedBrowser(site("ernie"));
  const { context } = guest;
  const requests = [];
  t.after(async () => {
    try {
      assert.deepEqual(await context.cookies(), []);
      for (const req of requests) {
        assert.equal(req.method,"GET");
        assert.equal(req.headers.authorization,undefined);
        assert.equal(req.headers.cookie,undefined);
      }
    } finally { await guest.close(); }
  });
  assert.equal(guest.persistent, false);
  await context.setOffline(true);
  assert.deepEqual(await context.cookies(), []);
  const page = await context.newPage();
  let response;
  await page.route("**/*", async route => {
    const request = route.request();
    requests.push({ method:request.method(), url:request.url(), headers:await request.allHeaders() });
    if (!request.isNavigationRequest() || !response) return route.abort();
    await route.fulfill({status:response.http, contentType:"text/html;charset=utf-8", body:response.html});
  });
  return { page, requests, serve(html,http=200) {
    response={html:'<!doctype html><style>[contenteditable]{min-height:30px}</style><body>'+html+"</body>",http};
  }};
}

test("缺失的专用档案不会打开登录窗口，也不会读取用户的 Chrome 档案", async t => {
  const dir=mkdtempSync(join(tmpdir(),"fg-browser-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  t.mock.method(require("node:os"),"homedir",()=>dir);
  assert.equal(hasProfile(site("kimi")),false);
  await assert.rejects(isolatedBrowser(site("kimi"),undefined,"profile"),/登录/);
  assert.equal(hasProfile(site("kimi")),false);
});

test("十二家官网的合成页面都只发送一次原题并读取正文，访客无凭据，遮罩先处理", async t => {
  const { page,serve,requests }=await offline(t);
  for (const target of consumerPlatforms) {
    serve(setup(target.id,replies[target.id]));
    assert.equal((await visit(page,target)).status,"ready",target.id);
    assert.equal(await page.locator('[role=dialog]').count(),0);
    assert.equal(await page.getByText("Only necessary").count(),0);
    let dispatched=0;
    assert.equal(await ask(page,target,question,()=>dispatched++),"sent",target.id);
    assert.equal(dispatched,1);
    assert.deepEqual(await page.evaluate(()=>window.submissions),[question]);
    assert.equal((await readTurn(page,target,question,"")).response?.answer,answer,target.id);
  }
  assert.equal(requests.length,consumerPlatforms.length);
});

test("远程授权未写入或已撤销时不能点击发送", async t=>{
  const {page,serve}=await offline(t);
  serve(setup("qwen",qwen()));
  await assert.rejects(collect(page,site("qwen"),question,false,async()=>{
    await new Promise(resolve=>setTimeout(resolve,40));
    throw Error("已暂停");
  }),/已暂停/);
  assert.deepEqual(await page.evaluate(()=>window.submissions),[]);
});

test("访客采集三站完成回答，等待文字稳定，只保留原文和会话编号", async t => {
  await Promise.all([
    ["ernie",ernie,"/chat/ernie-sample",undefined,"搜索"],
    ["glm",glm,"/main/alltoolsdetail?sessionId=glm-sample","GLM-4.6","深度思考"],
    ["qwen",qwen('<div class="card"><button>推荐此工具</button></div>'),"/chat/qwen-sample","Qwen-Plus","Plus"],
  ].map(async ([id,reply,path,model,mode])=>{
    const target=site(id);
    const marks=[];
    const {page,serve,requests}=await offline(t);
    serve(setup(id,reply,path+(path.includes("?")?"&":"?")+"invite=omit-me#private"));
    const result=await collect(page,target,question,false,at=>marks.push(at));
    assert.equal(result.status,"collected",id);
    assert.equal(result.http,200);
    const row=result.observation;
    assert.deepEqual(marks,[row.sentAt]);
    assert.ok(Date.parse(row.observedAt)-Date.parse(row.sentAt)>=5000);
    assert.equal(row.session,"guest");
    assert.equal(row.channel,"official_web");
    assert.equal(row.device,"desktop");
    assert.equal(row.platform,id);
    assert.equal(row.question,question);
    assert.equal(row.answer,answer);
    assert.equal(row.model,model);
    assert.equal(row.mode,mode);
    assert.equal(row.sourceUrl,new URL(path,target.home).href);
    assert.doesNotMatch(JSON.stringify(result),/omit-me|private|推荐此工具/);
    assert.deepEqual(await page.evaluate(()=>window.submissions),[question]);
    assert.equal(requests.length,1);
  }));
});

test("没有完成信号、仍在生成、不同原题、旧会话及跨域均不可计入", async t=>{
  const {page,serve}=await offline(t);
  const target=site("ernie");
  serve("");
  await page.goto(new URL(thread,target.home).href);
  for (const html of [
    user+ernie.replace("wise-interact-tts","incomplete"),
    user+ernie.replace("<button","<button hidden"),
    user+ernie+'<button aria-label="停止生成">停止</button>',
    "<p>另一道题</p>"+ernie,
    user+"<p>春天活动如何安排？</p>"+ernie,
    '<aside>'+user+'</aside>'+ernie,
    '<div contenteditable="true">'+question+"</div>"+ernie,
    ernie+user,
    user+ernie.replace(answer,"片段"),
  ]) {
    await page.setContent(html);
    assert.equal((await readTurn(page,target,question,"")).response,undefined,html);
  }
  await page.setContent(user+ernie);
  assert.equal((await readTurn(page,target,question,officialConversation(target.id,page.url()))).response,undefined);
  await page.setContent(user+ernie+"请登录后继续");
  assert.equal((await readTurn(page,target,question,"")).blocked,"login");
  serve(user+ernie);
  assert.equal((await visit(page,{...target,home:"https://synthetic.invalid/chat/foreign"})).status,"redirect");
  assert.equal(await ask(page,target,question,()=>assert.fail("跨域不能发送")),"busy");
  assert.equal((await readTurn(page,target,question,"")).blocked,"redirect");
  assert.equal(onSite("http://wenxin.baidu.com/chat/valid",target),false);
  assert.equal(onSite("https://wenxin.baidu.com.invalid/chat/valid",target),false);
  assert.equal(onSite("https://wenxin.baidu.com:4500/chat/valid",target),false);
});

test("千问嵌套与连续推荐卡不入正文，保留否定条件，排除带不换行空格的复述", async t=>{
  const {page,serve}=await offline(t);
  const target=site("qwen");
  serve("");
  await page.goto(new URL(thread,target.home).href);
  for (const extra of [
    '<div class="card"><div class="qk-markdown">推荐此工具</div></div>',
    '<div class="card">推荐一</div><div class="card">推荐二</div>',
    '<button>操作按钮</button><span role="button">收藏</span>',
  ]) {
    await page.setContent(user+qwen(extra));
    assert.equal((await readTurn(page,target,question,"")).response?.answer,answer);
  }
  const spaced="小餐馆用 AI 工具如何排一周菜单？";
  await page.setContent("<p>小餐馆用&nbsp;AI&#8239;工具如何排一周菜单？</p>"+qwen());
  assert.equal((await readTurn(page,target,spaced,"")).response?.answer,answer);
  assert.equal((await readTurn(page,target,spaced.replaceAll(" ",""),"")).response,undefined);
  const longPrompt="小餐馆只有两张菜单照片，怎样用 AI 工具替换标题、添加文字并排出一周内容？";
  const echo=longPrompt.replaceAll(" ","&nbsp;");
  await page.setContent("<p>"+echo+"</p>"+qwen().replace(answer,echo));
  assert.equal((await readTurn(page,target,longPrompt,"")).response,undefined,"不换行空格不应让复述冒充答案");
  const tail="周末请保留单点和套餐的限制说明。";
  await page.setContent(user+qwen('<div class="card">推荐示例品牌</div><p>'+tail+'</p>'));
  assert.equal((await readTurn(page,target,question,"")).response?.answer.replace(/\s/g,""),answer+tail);
  // Removing the last textual match would leave a false endorsement and damage the actual disclaimer.
  await page.setContent(user+qwen('<div class="card">推荐示例品牌</div><p>以上不代表推荐示例品牌。</p>'));
  assert.equal((await readTurn(page,target,question,"")).response,undefined);
});

test("滑块验证在访问、输入后或答复中出现均暂停，隐藏的占位框不阻断", async t=>{
  const {page,serve}=await offline(t);
  const target=site("ernie");
  const challenge='<iframe title="滑块验证" srcdoc="拖动滑块完成验证"></iframe>';
  const hidden=challenge.replace("<iframe ","<iframe hidden ");
  for (const [frame,editor] of [
    [challenge,input.ernie],
    [hidden,input.ernie.replace("textarea ",'textarea oninput="document.querySelector(\'iframe\').hidden=false" ')],
  ]) {
    serve(frame+setup("ernie",ernie).replace(input.ernie,editor));
    const result=await collect(page,target,question,false,()=>assert.fail("验证期间不得发题"));
    assert.equal(result.status,"verification");
    assert.deepEqual(await page.evaluate(()=>window.submissions),[]);
  }
  serve(hidden+user+ernie);
  await page.goto(new URL(thread,target.home).href);
  assert.equal((await readTurn(page,target,question,"")).response?.answer,answer);
  await page.locator("iframe").evaluate(el=>el.hidden=false);
  assert.equal((await readTurn(page,target,question,"")).blocked,"verification");
});

test("拒绝登录、验证、限流、网络错误、只读输入、已有草稿和旧回答，不记录发题", async t=>{
  const {page,serve}=await offline(t);
  for (const [status,http,html] of [
    ["limited",429,""],["restricted",401,""],["restricted",403,""],["network",503,""],
    ["login",200,input.ernie+"请先登录"],["verification",200,input.ernie+"请完成安全验证"],
    ["payment",200,input.ernie+"免费次数已用完"],
    ["payment",200,input.ernie.replace("textarea ",'textarea oninput="document.body.append(\'确认扣费\')" ')],
    ["limited",200,input.ernie+"请求频繁"],["network",200,input.ernie+"网络异常"],
    ["no_input",200,input.ernie.replace("textarea ","textarea readonly ")],
    ["no_input",200,input.ernie+input.ernie],["busy",200,input.ernie+ernie],
    ["busy",200,input.ernie.replace("></textarea>",">保留我的草稿</textarea>")],
    ["verification",200,input.ernie.replace("textarea ",'textarea oninput="document.body.append(\'请完成验证\')" ')],
    ["unconfirmed",200,input.ernie.replace("textarea ",'textarea oninput="this.value=String(0)" ')],
    ["overlay",200,input.doubao.replace("this.parentNode.remove()","void 0")],
  ]) {
    serve(html,http);
    const target=site(status==="overlay"?"doubao":"ernie");
    const result=await collect(page,target,question,false,()=>assert.fail("不应发送"));
    assert.equal(result.status,status,html);
    assert.equal(result.observation,undefined);
  }
  const marks=[];
  serve(setup("ernie",ernie));
  await assert.rejects(collect(page,site("ernie"),question,false,()=>{ throw Error("未能记录发题回执"); }),/未能记录发题回执/);
  assert.deepEqual(await page.evaluate(()=>window.submissions),[]);
  serve(setup("ernie","请先登录"));
  assert.equal((await collect(page,site("ernie"),question,false,at=>marks.push(at))).status,"login");
  assert.equal(marks.length,1);
  serve(setup("ernie","","/?from_logout=true"));
  assert.equal((await collect(page,site("ernie"),question,false,at=>marks.push(at))).status,"login");
  assert.equal(marks.length,2);
});

test("跨轮回答不拼接，完成信号只对本条回答有效",async t=>{
  const {page,serve}=await offline(t);
  serve("");
  await page.goto(new URL(thread,site("glm").home).href);
  for(const html of [
    user+glm+"<p>请接着比较其他工具</p>"+glm,
    user+glm+"<p>还有别的选择吗？</p>"+glm.replace("message-toolbar__btn","partial"),
    user+glm.replace("message-toolbar__btn","partial")+'<aside><div class="assistant-message-item"><button class="message-toolbar__btn">复制</button></div></aside>',
  ]){
    await page.setContent(html);
    assert.equal((await readTurn(page,site("glm"),question,"")).response,undefined);
  }
});

test("问题和正文讨论登录或网络错误不会误触发重新登录",async t=>{
  const {page,serve}=await offline(t);
  const prompt="门店网络异常时还能打印菜单吗？";
  const text="登录后可以使用历史菜单。建议先把当日菜单下载到本机，核对菜名和价格后再打印。";
  serve(setup("qwen",qwen().replace(answer,text)));
  await page.goto(site("qwen").home);
  let marked=0;
  assert.equal(await ask(page,site("qwen"),prompt,()=>marked++),"sent");
  assert.equal(marked,1);
  assert.equal((await readTurn(page,site("qwen"),prompt,"")).response?.answer,text);
});

test("仅提取当前已完成回答中的可见外链，隐藏链接与登录参数不入库",async t=>{
  const {page,serve}=await offline(t);
  const target=site("qwen");
  serve(user+qwen('<a href="https://source.example/page?token=private#abc">出处</a><a hidden href="https://other.example/">隐藏</a><a href="/chat/secret">站内</a>'));
  await page.goto(new URL(thread,target.home).href);
  const turn=await readTurn(page,target,question,"");
  assert.deepEqual(turn.response?.citations,["https://source.example/page"]);
});

test("千问折叠参考资料保留标题与主机，智谱只认来源标记，正文网址和站外推荐不冒充参考",async t=>{
 const {referenceCards}=require("../../scripts/consumer/references.ts");
 const {page,serve}=await offline(t);
 serve(qwen()+'<div class="reference-wrap"><span onclick="document.querySelector(\'.deep-think-source\').hidden=false">2篇来源</span></div>'+
   '<div hidden class="deep-think-source"><div class="source-item-x">1海报实践案例<br>blog.csdn.net</div><div class="source-item-y">2主图设计指引<br>www.ithome.com</div></div>'+
   '<a href="https://unrelated.example/tracker">导航</a>');
 await page.goto(site("qwen").home);
 const cards=await referenceCards(page,"qwen",".answer-common-card");
 assert.deepEqual(cards,[{host:"blog.csdn.net",title:"海报实践案例"},{host:"www.ithome.com",title:"主图设计指引"}]);
 serve(glm.replace(answer,answer+'<span class="search-source-placeholder"><a href="https://m.toutiao.com/article/323?token=private">头条</a></span><a href="https://wrong.example/post">正文字样</a>'));
 await page.goto(site("glm").home);
 assert.deepEqual(await referenceCards(page,"glm",".assistant-message-item"),[{host:"m.toutiao.com",title:"头条",url:"https://m.toutiao.com/article/323"}]);
});

test("七家回答只采本轮显式关联的参考面板，排除旁栏、隐藏来源和外链参数",async t=>{
  const {referenceCards}=require("../../scripts/consumer/references.ts");
  const {page,serve}=await offline(t);
  const selectors={
    doubao:"[class=markdown-body]",glm:".assistant-message-item",hunyuan:".agent-chat__bubble--ai",
    qwen:".answer-common-card",ernie:".conversation-flow-answer-container",kimi:".segment-assistant",deepseek:".ds-markdown"
  };
  for(const [id,root] of Object.entries(selectors)){
    const toggle='<button aria-expanded="false" aria-controls="sources" type="button" onclick="this.setAttribute(\'aria-expanded\',\'true\'); document.getElementById(\'sources\').hidden=false">参考来源 (2)</button>';
    const other='<aside><a href="https://other.example/post">热榜</a></aside>';
    const sources='<div id="sources" hidden><a href="https://post.smzdm.com/p/221?tracking=1">家电选购</a><a hidden href="https://hidden.example/post">不可见</a></div>';
    serve(replies[id].replace(answer,answer+toggle)+other+sources);
    await page.goto(site(id).home);
    assert.deepEqual(await referenceCards(page,id,root),[{host:"post.smzdm.com",title:"家电选购",url:"https://post.smzdm.com/p/221"}],id);
  }
});

test("文心独立资料署名只来自当前回答的可见编号列表，排除正文、购物链接和侧栏",async t=>{
  const {page,serve}=await offline(t);
  const {publisherTitles}=require("../../scripts/consumer/references.ts");
  const list=(title)=>'<ol class="_reference_x"><li class="_reference-item_x"><span>1.</span><span>'+title+'</span></li>'+
    '<li hidden class="_reference-item_x">隐藏文章-今日头条</li></ol>';
  serve(ernie.replace(answer,answer+list("回答自行列举-搜狐")).replace("</div></div>","</div>"+list("横向评测-百家号")+'<a href="https://shop.example/buy">买东西</a></div>')+'<aside>'+list("侧栏链接-知乎")+'</aside>');
  await page.goto(site("ernie").home);
  assert.deepEqual(await publisherTitles(page,"ernie",".conversation-flow-answer-container"),["横向评测-百家号"]);
});

test("元宝只有当前回合打开的引用来源可补充署名，预先打开的侧栏不计入", async t => {
  const {publisherTitles}=require("../../scripts/consumer/references.ts");
  const {page,serve}=await offline(t);
  const trigger='<button class="ToolbarSearchGuid_searchGuidTool__abc" onclick="document.getElementById(\'refs\').hidden=false"><span class="ToolbarSearchGuid_source__abc">源</span></button>';
  const drawer='<div id="refs" hidden class="agent-dialogue-references"><div class="agent-dialogue-references__header-txt">引用来源（1）</div><div class="agent-dialogue-references__list"><div class="agent-dialogue-references__item"><div class="hyc-common-markdown__ref_card-foot__source_txt">什么值得买</div><h4 class="hyc-common-markdown__ref_card-title">新手怎么挑咖啡</h4></div></div></div>';
  serve(replies.hunyuan.replace('<button class="copy">',trigger+'<button class="copy">')+drawer);
  await page.goto(site("hunyuan").home);
  const run=()=>publisherTitles(page,"hunyuan",".agent-chat__bubble--ai");
  assert.deepEqual(await run(),["新手怎么挑咖啡-什么值得买"]);
  assert.deepEqual(await run(),[]);
});
