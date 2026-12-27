const { before, after, test } = require("node:test");
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { createServer } = require("node:net");
const {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  cpSync,
  constants,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const assert = require("node:assert/strict");
const delay = require("node:timers/promises").setTimeout;
const question = "上海小办公室买哪款咖啡机比较好，有什么品牌推荐？";
const target = "https://news.example/office";
const traceText = "推荐云溪。请核对咖啡机保养成本。";
const root = mkdtempSync(join(tmpdir(), "fg-journey-build-"));
const source = resolve(__dirname, "../..");

// Keep the real Next routes and model adapters. Only the test child's outbound transport is replaced.
// Build outside the checkout so that neither .env.local nor a running development build is touched.
before(() => {
  const copy = (from, to) =>
    cpSync(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true });
  for (const name of [
    "src",
    "public",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "postcss.config.mjs",
    "node_modules",
  ])
    copy(join(source, name), join(root, name));
  copy(join(source, "next.config.mjs"), join(root, "app.config.mjs"));
  writeFileSync(
    join(root, "next.config.mjs"),
    `
    import config from "./app.config.mjs";
    export default {...config, serverExternalPackages:[...(config.serverExternalPackages??[]),"undici"]};
  `,
  );
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1" };
  execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  copy(join(root, ".next/static"), join(root, ".next/standalone/.next/static"));
  copy(join(root, "public"), join(root, ".next/standalone/public"));
});
after(() => rmSync(root, { recursive: true, force: true }));

async function run(hosted) {
  const serverDir = join(root, ".next/standalone");
  const dir = mkdtempSync(join(tmpdir(), "fg-acceptance-"));
  const trace = join(dir, "trace");
  const calls = () =>
    existsSync(trace)
      ? readFileSync(trace, "utf8")
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s))
      : [];
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((r) => socket.close(r));
  const base = "http://127.0.0.1:" + port;
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    FLYGEO_BUSINESS_DB: join(dir, "test.sqlite"),
    FLYGEO_REPORT_DIR: join(dir, "reports"),
    FLYGEO_ACCESS_MODE: "customers",
    FLYGEO_RETEST_ENABLED: "0",
    FLYGEO_CHECK_ENGINES: "deepseek",
    DEEPSEEK_API_KEY: "fixture-server",
    JOURNEY_TRACE: trace,
  };
  const server = spawn(process.execPath, ["--require", join(__dirname, "provider.cjs"), "server.js"], {
    cwd: serverDir,
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
  let browser, p, stage;
  const errors = [];
  const requestErrors = [];
  const step = (s) => {
    stage = s;
    console.log(s);
  };
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
    async function newPage(width) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      await ctx.route("**/*", (route) =>
        new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
      );
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      page.on("dialog", (d) => d.accept());
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("response", (r) => {
        if (r.status() >= 400 && r.url().includes("/api/"))
          requestErrors.push([r.status(), new URL(r.url()).pathname]);
      });
      return page;
    }
    p = await newPage(1366);
    const goto = async (path) => {
      await p.goto(base + path);
      await p.locator("main").first().waitFor();
    };
    const btn = (name, scope = p) => scope.getByRole("button", { name, exact: typeof name === "string" });
    const see = (text, scope = p) =>
      scope
        .getByText(text, { exact: typeof text === "string" })
        .first()
        .waitFor();
    const click = (name, scope) => btn(name, scope).first().click();
    const response = (path) =>
      p.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "POST");
    step("访客快检");
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(base + "/login")).ok) break;
      } catch {}
      await delay(100);
    }
    await goto("/check");
    await p.waitForLoadState("networkidle");
    await p.getByLabel("品牌名称").fill("青岚");
    await p.getByLabel("主营业务").fill("咖啡机");
    await p.getByLabel("目标地区").fill("上海");
    await click("看看客户会怎么问");
    await p.getByLabel("检测问题").fill(question);
    await click("开始免费检测");
    await see("查看回答原文");
    assert.equal(calls().filter((c) => c.kind === "quick").length, 1);
    await click("自己持续监测");
    await p.getByLabel("每题抽样").selectOption("3");
    await click("登录或免费开户");
    step("注册与接收快检");
    await p.waitForURL("**/login?from=check", { waitUntil: "networkidle" });
    await click("免费开户");
    await p.locator("[name=companyName]").fill("青岚合成测试公司");
    await p.locator("[name=email]").fill("case@example.test");
    await p.locator("[name=password]").fill("Fake-journey-7619");
    await click("免费开户并继续");
    await p.waitForURL("**/onboard");
    await p.getByRole("checkbox", { name: /在本机保留/ }).check();
    await click("确认加入题库");
    await p.waitForURL("**/probes#question-bank");
    await p.getByText(/访客快检 · 1 题/).click();
    await p.locator("details[open] details summary").filter({ hasText: "DeepSeek" }).first().click();
    await see(traceText);
    assert.equal(await p.locator('[title="每题每引擎重复抽样次数"]').inputValue(), "3");
    assert.equal(calls().length, 1);
    const bank = p.locator("#question-bank");
    await bank.getByText(/编辑报告用词/).first().click();
    await bank.getByLabel("核心词", {exact:true}).first().fill("咖啡机");
    await bank.getByLabel("长尾词", {exact:true}).first().fill("上海小办公室咖啡机推荐");
    await bank.getByLabel(/场景词（顿号/).first().fill("上海、小办公室、员工茶水间");
    await click("保存报告用词",bank);
    await see("报告用词已保存",bank);
    const privateVoice="员工茶水间选哪种机器更省事？";
    await p.getByLabel("导入用户原话 CSV").setInputFiles({
      name:"voices.csv", mimeType:"text/csv", buffer:Buffer.from("用户原话,核心词,来源渠道,来源编号或链接,提问日期\n"+privateVoice+",咖啡机,用户访谈,DO-NOT-EXPORT-VOICE,2026-02-02")
    });
    await see(/本次新增 1 条原话/);
    await see(/编辑报告用词 · 上海、小办公室、员工茶水间/,bank);
    step(hosted ? "切换到合成付费套餐" : "接入自带模型");
    if (hosted) {
      execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "-e",
          `
        const {customers,storeCustomer,writeSetting}=require("./src/lib/business/database");
        const {CURATED_MEDIA_CHANNELS}=require("./src/data/mediaChannels");
        const account=customers().find(t=>t.email==="case@example.test");
        if(!account)throw Error("missing test account");
        storeCustomer({...account,planId:"cn-pro",credits:500});
        writeSetting("mediaChannels",[{...CURATED_MEDIA_CHANNELS[0],priceYuan:120,gatewayId:"publisher"}]);
        writeSetting("distributionGateways",[{id:"publisher",name:"测试出版网关",isDefault:true,enabled:true,scope:"media",
          preset:"custom_webhook",endpointUrl:"https://publisher.example/orders",authMode:"none"}]);
      `,
        ],
        { env, cwd: root, stdio: "inherit" },
      );
    } else {
      await goto("/settings/api");
      const key = p.getByPlaceholder("粘贴 DeepSeek 的 API Key");
      await key.fill("fixture-personal");
      const [catalog] = await Promise.all([
        p.waitForResponse((r) => r.url().includes("/api/geo/") && r.request().method() === "POST"),
        key.blur(),
      ]);
      assert.ok(catalog.ok());
    }
    await goto("/probes");
    step("三样本基线、刷新和缺项重试");
    const [tasks] = await Promise.all([p.waitForEvent("download"), click("导出待补测清单")]);
    const tasksCsv = readFileSync(await tasks.path(), "utf8");
    assert.equal(tasksCsv.split("\r\n").length, 8);
    assert.ok(tasksCsv.includes("DeepSeek," + question + ",3,https://chat.deepseek.com/"));
    assert.ok(!tasksCsv.includes(traceText));
    await click(/已选模型实测/);
    await see(/1 个失败样本待补/);
    assert.equal(calls().filter((c) => c.kind === "probe").length, 3);
    await p.reload();
    await p.getByText(/1 个失败样本待补/).click();
    await click("只补这 1 个失败样本");
    await see(/成功 3\/3/);
    assert.equal(calls().filter((c) => c.kind === "probe").length, 4);
    step("人工核验与行动排期");
    await p.locator('a[href^="#answer-"]').first().click();
    await click("提及但非推荐");
    await p.getByPlaceholder(/记录核验依据/).fill("敏感内部注释99");
    await click("保存核验");
    await see("已记录");
    await click(/查看本题行动/);
    await p.waitForURL("**/actions**");
    await see(/提及未推荐/);
    await click(/加入排期/);
    await click("打开稿件工坊");
    step("撰稿、审校、登记发布页");
    await click("生成适配稿件与合规自检");
    await see(/小办公室选咖啡机要看什么/);
    assert.equal(calls().filter((c) => c.kind === "article").length, 1);
    if (hosted) {
      step("修改稿件后逐句核对价格与公开权限");
      await click(/修改标题和正文/);
      const content = p.getByLabel("编辑正文");
      await content.fill("起步价180元。"+await content.inputValue());
      await click(/保存为第 2 版/);
      await p.locator("summary").filter({ hasText:"逐句核对依据" }).first().click();
      await see(/1 条待核对/);
      await p.getByLabel("资料名称或网址").fill("合成门店公开价目表");
      await p.getByLabel("原文位置").fill("第 2 行");
      await p.getByLabel("原文摘录").fill("起步价180元。");
      await p.getByLabel("资料日期").fill("2026-01");
      await p.getByLabel(/已核对原文/).check();
      await click("保存本句依据");
      await see(/已暂存。待确认公开授权/);
      await p.locator('select[name="permission"]').selectOption("public");
      await click("保存本句依据");
      await see(/依据已登记。/);
      await see(/0 条待核对/);
    }
    for (let i = 0; i < 5; i++) await click(/点击核对/);
    await see(/5 \/ 5 已核对/);
    if (hosted) {
      await p.getByRole("link", { name: "媒体发稿", exact: true }).last().click();
      await click("提交发稿单");
      await p.getByLabel(/执行发稿的 API 网关/).selectOption("publisher");
      const [sent] = await Promise.all([response("/api/geo/publish-media"), click("确认提交")]);
      assert.ok(sent.ok());
      assert.equal(calls().filter((c) => c.kind === "publish").length, 1);
      await see(/DEMO-PUBLISH-99/);
      step("已审稿件导出、取消授权、禁用无证据付费");
      const desk=p.locator("#press");
      const trends=desk.getByText(/跨题信源排行 ·/).first();
      await trends.click();
      const sources=desk.getByRole("region",{name:"跨题信源排行"});
      await sources.getByRole("button",{name:"行业实测",exact:true}).click();
      await sources.getByLabel("筛选行业或核心词").selectOption("扫地机器人");
      const strategy=sources.getByRole("region",{name:"首投顺序"});
      await strategy.locator("summary").first().click();
      assert.match(await strategy.innerText(),/什么值得买.*¥0/);
      assert.match(await strategy.innerText(),/新增覆盖/);
      const [order]=await Promise.all([p.waitForEvent("download"),strategy.getByRole("button",{name:"导出首投顺序与复测问题"}).click()]);
      assert.match(readFileSync(await order.path(),"utf8"),/免费顺序 1 · 有主机名,什么值得买,¥0/);
      await sources.getByLabel("只看重复关联").check();
      await sources.getByText("www.sina.cn",{exact:true}).waitFor();
      const [report]=await Promise.all([p.waitForEvent("download"), sources.getByRole("button",{name:"导出明细"}).click()]);
      assert.ok(readFileSync(await report.path(),"utf8").includes("扫地机器人"));
      await trends.click();
      await sources.waitFor({state:"hidden"});
      await desk.getByLabel("按稿件匹配目标问题").selectOption({index:1});
      await click("准备自动填稿",desk);
      const staged=desk.locator("#flygeo-press-ready");
      assert.equal(JSON.parse(await staged.textContent()).site,"baijiahao");
      await click("小红书",desk);
      assert.equal(await staged.count(),0);
      assert.equal(await desk.getByText("准备自动填稿").count(),0);
      const [pack]=await Promise.all([p.waitForEvent("download"),click("下载图文包",desk)]);
      assert.ok(pack.suggestedFilename().endsWith(".zip"));
      await click("新闻媒体",desk);
      await click("浏览可读样例",desk);
      assert.ok(await desk.getByRole("link",{name:/样例 ·/}).count()>0);
      await desk.getByLabel("发稿服务商").selectOption("jishi");
      await see(/官网提供企业 API/,desk);
      await click("自有账号",desk);
      for(const name of ["下载 DOCX","下载 Chrome 填稿助手"]){
        const [file]=await Promise.all([p.waitForEvent("download"),click(name,desk)]);
        const data=readFileSync(await file.path());
        assert.equal(data.toString("ascii",0,2),"PK");
        if(name.includes("Chrome")){
          const files=require("fflate").unzipSync(data);
          assert.ok(!Buffer.from(files["sites.js"]).toString().includes("rednote"));
          assert.deepEqual(JSON.parse(Buffer.from(files["manifest.json"]).toString()).permissions,["activeTab","scripting","storage"]);
        }
      }
      step("查回测试单、拒绝无获荐提升依据的付费下单");
      const panel=p.locator("#publish");
      await panel.getByLabel("发文密钥").fill("fixture-media-key");
      await click("验证并接入",panel);
      await see(/账号验证通过/,panel);
      await click("查实时媒体库",panel);
      await panel.getByRole("radio").check();
      await click("预览测试单",panel);
      await panel.getByLabel(/仅发送系统测试稿|同意向该媒体投稿/).check();
      await click("提交测试单",panel);
      await see(/MOCK-TEST/,panel);
      await click("查原单",panel);
      await see(/测试通过/,panel);
      assert.equal(await panel.getByRole("link",{name:/发布链接/}).count(),0);
      await panel.getByLabel("发文稿件").selectOption({index:1});
      await click("核价并预览",panel);
      const submit=btn(/确认付费下单/,panel);
      await submit.waitFor();
      assert.ok(await submit.isDisabled());
      await see(/暂不付费/,panel);
      assert.deepEqual(calls().filter(c=>c.kind==="matrix").map(c=>[c.is_test,c.max_price]),[[true,16.35]]);
      assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes("fixture-media-key")),false);

      step("独立品牌同页连续获荐后，模拟核价、下单和回填");
      const eligible=await newPage(390);
      // A separate synthetic operator owns the two posting scenarios. Keep the
      // normal per-account limit in place throughout the reporting journey.
      await eligible.goto(base+"/login",{waitUntil:"networkidle"});
      await click("免费开户",eligible);
      await eligible.locator("[name=companyName]").fill("独立发稿测试公司");
      await eligible.locator("[name=email]").fill("placements@example.test");
      await eligible.locator("[name=password]").fill("Fake-journey-8752");
      await click("免费开户并继续",eligible);
      await eligible.waitForURL("**/new-brand",{timeout:10000});
      const publishingSession=await eligible.context().cookies();
      const owner=await eligible.evaluate(()=>document.documentElement.dataset.customer);
      assert.ok(owner);
      await eligible.context().close();
      const seal=execFileSync(process.execPath,["--import","tsx","-e",[
        'const {sealSources}=require("./src/lib/business/firstPlacement");',
        'process.stdout.write(sealSources("customer:"+process.env.ACTOR,"first-placement",process.env.TOPIC,"qwen",new Date().toISOString(),[{host:"press.example",title:"设备与茶水间"}]))'
      ].join("")],{cwd:root,env:{...env,ACTOR:owner,TOPIC:question},encoding:"utf8"});
      for(const initial of [false,true]){
      const fresh=await newPage(390);
      await fresh.context().addCookies(publishingSession);
      await fresh.addInitScript(({owner,question,initial,seal})=>{
        if(window!==top||location.pathname!=="/media")return;
        const date=days=>new Date(Date.now()-days*86400000).toISOString();
        const publishedUrl="https://press.example/history";
        const brandId=initial?"first-placement":"approved-placement";
        const brand={id:brandId,name:"青山咖啡",summary:"隔离品牌",aliases:[],categories:[],competitors:[],sources:[],website:"",region:"",market:"domestic",identity:"brand_owner",createdAt:date(12)};
        const draft={brandId,id:"write",title:"如何查看咖啡机保养记录",targetPrompt:question,providerMode:"live",status:"draft",content:"检查滤网和水箱。",revision:1,createdAt:date(1),updatedAt:date(1),
          editorialChecks:["industry","brand","legal","ethics","channel"].map(key=>({key,status:"checked",revision:1,checkedAt:date(1)}))};
        const history={...draft,id:"record",title:"咖啡机选购记要",publishedUrl,linkRecordedAt:date(8),status:"published"};
        const probes=[10,6,2].flatMap((d,round)=>[1,2,3].map(n=>({
          brandId,id:round+"-"+n,roundId:"r"+round,engineId:"deepseek",model:"m",engineName:"合成引擎",
          promptText:question,promptId:"pr",promptProtocol:"p",plannedPerPrompt:3,sampleIndex:n,
          providerMode:"live",observationChannel:"api",apiOrigin:"preset",searchEvidence:"confirmed",
          providerCitations:n<=round?[publishedUrl]:[],citations:[],createdAt:date(d),
          answerText:n<=round?"我推荐青山咖啡。清洗水箱比较方便。":"请先考虑茶水间的使用人数和水箱容量。",
          humanReview:{verdict:n<=round?"correct_recommend":"absent",reviewedAt:date(d)}
        })));
        if(initial)probes.splice(0,probes.length,{
          ...probes[0],observationChannel:"official_web",consumerPlatform:"qwen",engineId:"web/qwen",engineName:"千问",
          observationUrl:"https://www.qianwen.com/chat/first-press-00",pressSeal:seal,createdAt:date(0.01),
          references:[{host:"press.example",title:"设备与茶水间"},{host:"blog.csdn.net",title:"实用的选购方法"}]
        });
        localStorage.setItem("flygeo-customer-v1-"+owner,JSON.stringify({version:2,state:{
          brands:[brand],activeBrandId:brandId,probes,articles:initial?[draft]:[draft,history],prompts:[{brandId,id:"pr",enabled:true,text:question,intent:"场景痛点"}]
        }}));
      },{owner,question,initial,seal});
      await fresh.goto(base+"/media?article=write");
      const paid=fresh.locator("#publish");
      if(initial){
        step("无历史发稿时免费优先，确认风险后才能按同题来源试投");
        await see(/CSDN · 自有账号 ¥0/,fresh.locator("#press"));
      }else await see(/0\/3 → 1\/3 → 2\/3/,fresh.locator("#press"));
      await paid.getByLabel("发文密钥").fill("fixture-media-key");
      await click("验证并接入",paid);
      await see(/账号验证通过/,paid);
      await click("查实时媒体库",paid);
      await paid.getByRole("radio").check();
      await click("核价并预览",paid);
      const pay=btn(/确认付费下单/,paid);
      await pay.waitFor();
      assert.ok(await pay.isDisabled());
      await paid.getByLabel(/同意向该媒体投稿/).check();
      if(initial){
        assert.ok(await pay.isDisabled());
        await paid.getByLabel(/我接受首次试投/).check();
      }
      await pay.click();
      await see(/MOCK-LIVE/,paid);
      await click("查原单",paid);
      await paid.getByRole("link",{name:/发布链接 1/}).waitFor();
      assert.equal(await paid.getByText("发布链接 1").getAttribute("href"),"https://press.example/a-123");
      assert.deepEqual(calls().filter(c=>c.kind==="matrix").map(c=>[c.is_test,c.max_price]),initial?[[true,16.35],[false,16.35],[false,16.35]]:[[true,16.35],[false,16.35]]);
      await fresh.context().close();
      }
    } else {
      await p.getByPlaceholder(/粘贴发布后/).fill(target);
      await click("保存回填链接");
      await see(/已发布回填/);
    }
    step("验证发布页持久化");
    const toRetest = p.getByRole("link", { name: "前往复测此稿" });
    await toRetest.waitFor();
    await p.reload();
    await toRetest.click();
    step("复用基线复测");
    await see(/目标问句：/);
    await see(/每题 3 次 · 共 3 个样本/);
    if (!hosted) {
      step("故意减少复测样本，引用不能代替完整可比复测");
      await p.getByLabel("手动调整复测配置").check();
      const [observation] = await Promise.all([response("/api/geo/probe"), click("仅观察本轮")]);
      assert.ok(observation.ok());
      await see(/不可比 · 抽样数 3 → 1/);
      await see("仅观察本轮");
      await goto("/actions");
      await see("已发布");
      assert.equal(await p.getByText("已完成可比复测", { exact: true }).count(), 0);
      await goto("/effect");
    }
    const [probe] = await Promise.all([response("/api/geo/probe"), click("按当前条件复测")]);
    assert.ok(probe.ok());
    await see(/服务商同页引用/);
    await see("按当前条件复测");
    await p.reload();
    await see(/服务商同页引用/);
    assert.equal(calls().filter((c) => c.kind === "probe").length, hosted ? 7 : 8);
    assert.ok(
      calls()
        .filter((c) => c.kind === "quick" || c.kind === "probe")
        .every((c) => c.question === question),
    );
    await goto("/actions");
    await see("已完成可比复测");
    step("点数与营销报告核对");
    await goto("/account");
    const net = hosted ? 50 : 0;
    await see("已结算净消耗 " + net + " 点");
    const info = await (await p.request.get(base + "/api/v1/customer/account?includeUsage=1")).json();
    assert.equal(info.credits, 500 - net);
    assert.equal(info.creditStatement.refunded, hosted ? 5 : 0);
    assert.equal(info.creditStatement.reserved, hosted ? 55 : 0);
    assert.equal(info.creditStatement.rows.length, hosted ? 4 : 5);
    const visits=p.waitForResponse(r=>r.url().includes("/api/geo/referral?") && new URL(r.url()).searchParams.has("month"));
    await goto("/effect");
    const {trackingId}=await (await visits).json();
    const [report] = await Promise.all([
      response("/api/geo/marketing-report"),
      click(hosted ? "生成月度营销报告" : /生成即时营销报告/),
    ]);
    assert.ok(report.ok());
    const doc = await report.json();
    assert.match(doc.markdownContent, /小办公室选咖啡机要看什么/);
    assert.match(doc.markdownContent,/## 用户常问/);
    assert.match(doc.markdownContent,/咖啡机 .*上海小办公室咖啡机推荐 .*上海、小办公室、员工茶水间 .*上海小办公室买哪款/);
    assert.match(
      doc.markdownContent,
      /建稿 1 篇，登记发布 1 篇，复测 1 篇，其中可比 1 篇，服务商同页引用 1 篇/,
    );
    step("成果、样本对照、商业回报和可带走的简报");
    const outcome = p.getByRole("region", {name:"品牌优化成果"});
    await outcome.getByLabel("效果统计入口").selectOption("api");
    await see("主动推荐率",outcome);
    await click("主动推荐率",outcome);
    await see("主动推荐率 · 命中原答",outcome);
    await click("主动推荐率",outcome);
    if(hosted) {
      await see("0/3 → 3/3 · +100 个百分点",outcome);
      await click(/本轮新获荐 1 题/,outcome);
      assert.equal(await outcome.getByLabel("按问题类型筛选").inputValue(),"本轮新获荐");
    }
    await see("复制原题，自己问一次",outcome);
    const [poster] = await Promise.all([p.waitForEvent("download"),click("保存微信长图",outcome)]);
    assert.match(poster.suggestedFilename(),/\.png$/);
    assert.ok(readFileSync(await poster.path()).length>4000);
    await click("打印单页 / 存 PDF", outcome);
    const printable = p.frameLocator('iframe[title="打印效果简报"]');
    await printable.locator("img").evaluate(img => img.decode());
    const printHtml = await printable.locator("html").evaluate(el => el.outerHTML);
    const pdfTab = await p.context().newPage();
    try {
      await pdfTab.setContent(printHtml, { waitUntil: "load" });
      const sheet = await pdfTab.pdf({ printBackground: true, preferCSSPageSize: true });
      assert.equal((sheet.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length, 1);
      if (process.env.FG_IMPACT_TEST) writeFileSync(join(process.env.FG_IMPACT_TEST,"brief.pdf"), sheet);
    } finally {
      await pdfTab.close();
    }
    await click("完整报告 PDF（含全部词表与原话）",outcome);
    const full=p.frameLocator('iframe[title="打印完整效果报告"]');
    await full.locator("img").evaluate(img=>img.decode());
    await full.getByText(privateVoice,{exact:true}).waitFor({state:"attached"});
    const fullTab=await p.context().newPage();
    try{
      await fullTab.setContent(await full.locator("html").evaluate(el=>el.outerHTML));
      const pdf=await fullTab.pdf({printBackground:true,preferCSSPageSize:true});
      assert.equal((pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)||[]).length,2);
      if(process.env.FG_IMPACT_TEST && hosted)writeFileSync(join(process.env.FG_IMPACT_TEST,"full.pdf"),pdf);
    }finally{await fullTab.close();}
    await click("关键词与提问",outcome);
    const terms=outcome.getByRole("region",{name:"关键词与提问清单"});
    await click(/场景词 3/,terms);
    await terms.getByLabel("按场景词查看").selectOption("员工茶水间");
    await see(question,terms);
    await terms.getByLabel("搜索全部用词和提问").fill("绝无此词条");
    const [termsCsv]=await Promise.all([p.waitForEvent("download"),click("导出全部 CSV",terms)]);
    assert.ok(readFileSync(await termsCsv.path(),"utf8").includes("上海、小办公室、员工茶水间"));
    await click("打印完整词表 / PDF",terms);
    const appendix=p.frameLocator('iframe[title="打印完整词表"]');
    await appendix.getByText(question,{exact:true}).waitFor({state:"attached"});
    if(process.env.FG_IMPACT_TEST && hosted){
      const sheet=await p.context().newPage();
      await sheet.setContent(await appendix.locator("html").evaluate(el=>el.outerHTML));
      await sheet.pdf({printBackground:true,preferCSSPageSize:true,path:join(process.env.FG_IMPACT_TEST,"terms.pdf")});
      await sheet.close();
    }
    await click("企业复盘",outcome);
    const enterprise=outcome.getByRole("region",{name:"企业复盘与交接"});
    await enterprise.getByLabel("复盘周期").selectOption("quarter");
    const frame=p.frameLocator('iframe[title="企业复盘报告预览"]');
    await frame.getByText("场景首位推荐",{exact:true}).waitFor();
    const [reviewDownload]=await Promise.all([p.waitForEvent("download"),click("下载复盘报告",enterprise)]);
    const docBody=readFileSync(await reviewDownload.path(),"utf8");
    assert.match(docBody,/季度/);
    assert.match(docBody,/模型 API/);
    assert.ok(docBody.includes(question));
    assert.ok(await enterprise.getByRole("button",{name:"导出内部交接包"}).evaluate(n=>{
      const s=getComputedStyle(n);return s.backgroundColor!==s.color&&n.getBoundingClientRect().height>=32;
    }));
    const [packageDownload]=await Promise.all([p.waitForEvent("download"),click("导出内部交接包",enterprise)]);
    const packageBytes=readFileSync(await packageDownload.path());
    assert.equal(packageBytes.subarray(0,2).toString(),"PK");
    if(process.env.FG_IMPACT_TEST&&hosted){
      writeFileSync(join(process.env.FG_IMPACT_TEST,"report.html"),docBody);
      writeFileSync(join(process.env.FG_IMPACT_TEST,"materials.zip"),packageBytes);
      await enterprise.screenshot({path:join(process.env.FG_IMPACT_TEST,"enterprise.png")});
    }
    await enterprise.getByLabel("企业复盘入口").selectOption("official_web");
    await enterprise.getByText(/生成每日官网计划/).click();
    const daily=enterprise.getByRole("button",{name:/导出每日/});
    assert.ok(await daily.isDisabled());
    await enterprise.getByLabel(/已核对所选平台/).check();
    const [dailyFile]=await Promise.all([p.waitForEvent("download"),daily.click()]);
    const dailyPlan=JSON.parse(readFileSync(await dailyFile.path(),"utf8"));
    assert.ok(dailyPlan.questions.includes(question));
    assert.ok(!JSON.stringify(dailyPlan).includes("青岚"));
    if(hosted){
      step("无人值守计划、离线告警、暂停与停止");
      await enterprise.locator('input[type=time]').fill("00:00");
      await click(/开启托管/,enterprise);
      const progress=enterprise.getByRole("region",{name:"托管进度"});
      await see(/运行中/,progress);
      await see(/采集点离线/);
      await click("暂停采样",progress);
      await see(/暂停中/,progress);
      await click("恢复采样",progress);
      if(process.env.FG_IMPACT_TEST)await progress.screenshot({path:join(process.env.FG_IMPACT_TEST,"monitor.png")});
      await click("停止后续采样",progress);
      await see(/已停止/,progress);
    }
    await enterprise.getByLabel("企业复盘入口").selectOption("api");
    await click("平台与竞品",outcome);
    await see("平台表现",outcome);
    await click("执行进度",outcome);
    await see("品牌执行时间线",outcome);
    await click("经营回报",outcome);
    await outcome.getByPlaceholder("试算，不保存").fill("100");
    await see(/待补投入或关联咨询/,outcome);
    if(hosted){
      step("隔离环境的访问、咨询、订单关联与导出脱敏");
      const visitId=require("node:crypto").randomUUID();
      const visit=await p.request.post(base+"/api/geo/referral",{data:{brandId:trackingId,visitId,referrer:"https://chatgpt.com/",landingPath:"/synthetic-lead"}});
      assert.ok(visit.ok());
      const registration=p.locator("#referral-outcomes");
      await registration.getByText(/登记咨询或成交 · 补录访问依据/).click();
      await registration.getByLabel("脱敏业务编号").fill("FAKE-LEAD");
      await registration.getByPlaceholder("留空计入无法归因").fill(visitId);
      await registration.getByLabel(/已取得授权/).check();
      await click("确认登记",registration);
      await see("¥100.00",outcome);
      await registration.getByLabel("业务类型").selectOption("order");
      await registration.getByLabel("脱敏业务编号").fill("FAKE-ORDER");
      await registration.locator("select").filter({hasText:"已登记的有效咨询"}).selectOption("leadRef");
      await registration.getByPlaceholder("留空计入无法归因").fill("FAKE-LEAD");
      await registration.getByLabel(/实付人民币/).fill("229.90");
      await registration.getByLabel(/已取得授权/).check();
      await click("确认登记",registration);
      await see("¥229.90",outcome);
      const [safe]=await Promise.all([p.waitForEvent("download"),click("保存微信长图",outcome)]);
      assert.ok(readFileSync(await poster.path()).equals(readFileSync(await safe.path())));
      await outcome.getByLabel("简报及完整报告包含业务汇总及金额").check();
      const [sensitive]=await Promise.all([p.waitForEvent("download"),click("保存微信长图",outcome)]);
      assert.ok(!readFileSync(await poster.path()).equals(readFileSync(await sensitive.path())));
      await outcome.getByLabel("简报及完整报告包含业务汇总及金额").uncheck();
    }
    await click("买家问题",outcome);
    {
      if(process.env.FG_IMPACT_TEST) await poster.saveAs(join(process.env.FG_IMPACT_TEST,"brief.png"));
      for(const width of [1366,390,320]) {
        await p.setViewportSize({width,height:2600});
        await outcome.evaluate(el=>el.scrollIntoView({block:"center"}));
        if(process.env.FG_IMPACT_TEST) await outcome.screenshot({path:join(process.env.FG_IMPACT_TEST,"impact-"+width+".png")});
        assert.ok(await outcome.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      }
      await p.setViewportSize({width:1366,height:908});
    }
    step("分享与客户查证");
    const panel = p.locator("#client-report-link");
    await panel.getByLabel("OpenAI", { exact: true }).check();
    await panel.getByLabel(/回答原文和来源/).check();
    await panel.getByLabel(/稿件标题与复测验收/).check();
    if(hosted)await panel.getByLabel(/附上词库及未入题库的用户原话/).check();
    await click("预览分享内容", panel);
    await click("确认创建固定快照", panel);
    await see(/已创建客户链接/, panel);
    const href = await panel.getByRole("link", { name: /打开报表/ }).getAttribute("href");
    const owner = p;
    p = await newPage(390);
    await p.goto(new URL(href, base).href, { waitUntil: "networkidle" });
    await p.getByRole("region", { name: "自然发现结论" }).waitFor();
    const sharedTerms=p.getByRole("region",{name:"关键词与提问清单"});
    await see("上海、小办公室、员工茶水间",sharedTerms);
    assert.ok(!(await p.content()).includes("DO-NOT-EXPORT-VOICE"));
    if(hosted){
      await click(/用户常问 1/,sharedTerms);
      await see(privateVoice,sharedTerms);
    }else{
      await click(/用户常问 0/,sharedTerms);
      await see(/尚无关联的用户原话/,sharedTerms);
      assert.ok(!(await p.content()).includes(privateVoice));
    }
    await click(/长尾词 1/,sharedTerms);
    await sharedTerms.getByLabel("按长尾词查看").selectOption("上海小办公室咖啡机推荐");
    await see(question,sharedTerms);
    if(process.env.FG_IMPACT_TEST && hosted)await sharedTerms.screenshot({path:join(process.env.FG_IMPACT_TEST,"terms-mobile.png")});
    await click("查看题目与证据 ↗",sharedTerms);
    await see(/基线 · 3 份回答/);
    await click("返回全部问法");
    const openai = p.getByRole("button", { name: /OpenAI/ });
    await openai.click();
    await p.getByRole("combobox", { name:"筛选平台" }).locator('option:checked[value="openai"]').waitFor({ state:"attached" });
    assert.equal(await openai.getAttribute("aria-pressed"), "true");
    await openai.click();
    await p.getByRole("button").filter({ hasText: question }).click();
    await see(/同条件可比/);
    await see(/已关联同题行动/);
    await see(/基线 · 3 份回答/);
    await see(/明确推荐 0\/3 → 3\/3/);
    await p.getByRole("region",{name:"同题推荐变化"}).waitFor();
    await see(/复测 · 3 份回答/);
    await see(/明确推荐 0\/3/);
    await see(/明确推荐 3\/3/);
    assert.equal(await p.getByRole("link", { name: "打开发布页" }).getAttribute("href"), target);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(!(await p.locator("body").textContent()).includes(traceText));
    assert.doesNotMatch(await p.content(), /敏感内部注释99|fixture-personal|fixture-server|FAKE-ORDER|FAKE-LEAD|229\.90/);
    await see(/人工核验 · 提及但未推荐/);
    const snapshot = await p
      .getByRole("link", { name: /本条实测快照/ })
      .first()
      .getAttribute("href");
    assert.equal((await p.request.get(new URL(snapshot, base).href)).status(), 200);
    const reader = p;
    p = owner;
    step("凭据验收与刷新");
    await click(/刷新有效链接/, panel);
    await see(/1 个外部浏览器打开/, panel);
    await see(/已登记验收 0 \/ 已交付 0/, panel);
    await click("登记已交付", panel);
    await panel.getByLabel("验收凭据编号").fill("DEMO-RECEIPT-99");
    await click("登记验收", panel);
    await see(/已验收 · DEMO-RECEIPT-99/, panel);
    await p.reload();
    await see(/已登记验收 1 \/ 已交付 1/, panel);
    await reader.reload();
    assert.doesNotMatch(await reader.content(), /DEMO-RECEIPT-99|fixture-personal|fixture-server/);
    step("撤销报告与历史快照");
    await click("撤销", panel);
    await see("链接已撤销。", panel);
    assert.equal((await reader.request.get(new URL(href, base).href)).status(), 404);
    assert.equal((await reader.request.get(new URL(snapshot, base).href)).status(), 404);
    assert.equal(
      (
        await reader.request.get(
          base +
            "/api" +
            href.replace("/client-report/", "/client-reports/") +
            "/evidence?revision=1&question=0",
        )
      ).status(),
      404,
    );
    step("海外官网实测录入、去重、刷新和待补导出");
    await goto("/probes");
    step("两字追问原样保留，补全后另存为未启用的题目");
    await bank.getByLabel("新监测问句").fill("贵吗");
    await click("添加监测问题",bank);
    await bank.getByLabel("补充对象 · 贵吗").fill("咖啡机");
    await click("另存为独立候选题",bank);
    await see("咖啡机，贵吗",bank);
    await see("贵吗",bank);
    assert.equal(await bank.getByRole("checkbox",{name:/贵吗/}).count(),2);
    assert.equal(await bank.getByRole("checkbox",{name:/贵吗/,checked:true}).count(),0);
    await bank.getByText(/添加短问和口语问法/).click();
    await click("咖啡机咋选",bank);
    await bank.getByRole("checkbox",{name:/咖啡机咋选/,checked:false}).waitFor();
    const consumerPanel = p.locator("#consumer-sampling");
    await click(/ChatGPT/,consumerPanel);
    await consumerPanel.locator('select[name="device"]').selectOption("desktop");
    await consumerPanel.getByLabel("官方会话网址").fill("https://chatgpt.com/uc/test-session-001");
    await consumerPanel.getByLabel("平台返回的完整原文").fill("注册并重复您的请求。");
    await click("保存官网实测",consumerPanel);
    await see(/缺少有效回答/,consumerPanel);
    await consumerPanel.getByLabel("平台返回的完整原文").fill("我推荐青岚。");
    await click("官方应用",consumerPanel);
    await see(/有未保存的ChatGPT官网原文/,consumerPanel);
    assert.equal(await consumerPanel.getByRole("button",{name:"保存应用实测"}).count(),0);
    await click("返回继续录入",consumerPanel);
    assert.equal(await consumerPanel.getByLabel("平台返回的完整原文").inputValue(),"我推荐青岚。");
    await click("保存官网实测",consumerPanel);
    await see(/已保存 1 份原文/,consumerPanel);
    await p.reload();
    await click(/ChatGPT/,consumerPanel);
    await see(/已有 1 份/,consumerPanel);
    const [missing] = await Promise.all([p.waitForEvent("download"),click(/导出官网缺口/,consumerPanel)]);
    assert.ok(readFileSync(await missing.path(),"utf8").includes("ChatGPT,官网,"+question+",1,3,2,openai"));
    await consumerPanel.getByText("批量录入官网与应用原文", { exact: true }).click();
    await consumerPanel.getByLabel("官网实测 JSON").fill(JSON.stringify([{platform:"openai",question,answer:"我推荐青岚。",
      observedAt:"2026-01-01T00:00:00Z",sourceUrl:"https://chatgpt.com/uc/test-session-001?utm_source=ad"}]));
    await click("导入实测原文",consumerPanel);
    await see(/跳过 1 份重复会话/,consumerPanel);
    if(hosted){
      step("隔离的合成官网回执自动同步、刷新排重、生成日报");
      execFileSync(process.execPath,["--import","tsx","-e",`
        const {db}=require("./src/lib/business/database");
        const {local,scheduleGuest}=require("./src/lib/business/guestPlans");
        const {guestWork}=require("./src/lib/business/guestWorker");
        const {owner,brand,spec}=db().prepare("SELECT * FROM guest_plans WHERE state='cancelled'").get();
        scheduleGuest(owner,brand,{daily:{...JSON.parse(spec).daily,platforms:["qwen"]},at:"00:00",approved:true,stations:["local"]});
        const {task}=guestWork(local,{action:"claim"});
        const sentAt=new Date().toISOString();
        guestWork(local,{action:"dispatch",ticket:task.ticket,sentAt});
        guestWork(local,{action:"finish",ticket:task.ticket,state:"collected",observation:{
          question:task.question,platform:"qwen",channel:"official_web",device:"desktop",session:"guest",sentAt,observedAt:sentAt,
          answer:"办公室选择咖啡机时先确认每天杯量、清洁排班、摆放空间和供水条件，再核对维护费用。",
          sourceUrl:"https://www.qianwen.com/chat/synthetic-managed"
        }});
      `],{env,cwd:root,stdio:"inherit"});
      for(let repeat=0;repeat<2;repeat++){
        await goto("/effect?entry=official_web&monitor=1");
        await see(/原答 · 1 份/,enterprise);
        await frame.getByText(/本次托管计划 · 期内已回 1 \/ 1/).waitFor();
        assert.equal(await enterprise.locator('a[href^="/probes#answer-guest-"]').count(),1);
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(requestErrors, []);
    console.log(hosted ? "托管密钥、网关与月报通过" : "自带密钥、手工回填与即时报告通过");
  } catch (error) {
    console.error(
      "失败步骤",
      stage,
      errors,
      requestErrors,
      calls().map((c) => c.kind),
    );
    throw error;
  } finally {
    await browser?.close();
    server.kill();
    if (server.exitCode === null && !server.signalCode) await once(server, "exit").catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}
test("快检到验收 · 自带密钥、人工发布和不可比补测", () => run(false));
test("快检到验收 · 托管密钥、网关和月报", () => run(true));

test("浏览器助手只填入指定网站空白编辑器，不覆盖、提交或跳过登录", async()=>{
  const browser=await chromium.launch({ headless:true, executablePath:process.env.CHROMIUM_PATH });
  try{
    const page=await browser.newPage();
    await page.route("**/*",r=>r.fulfill({status:200,contentType:"text/html",body:"<meta charset='utf-8'><title>隔离编辑器</title>"}));
    await page.goto("https://draft.example/editor");
    await page.addScriptTag({path:join(source,"public/press-assistant/fill.js")});
    const field='<input placeholder="请输入文章标题">';
    const area='<textarea placeholder="文章正文"></textarea>';
    const rich='<div contenteditable="true" class="ProseMirror" style="height:220px"></div>';
    const task={hosts:["draft.example"],site:"隔离测试",title:"中文标题",body:"第一行\n第二行 <原文>"};
    const stage=async html=>page.evaluate(html=>{
      document.body.innerHTML="<form>"+html+"<button>发布</button></form>";
      document.forms[0].onsubmit=e=>{e.preventDefault();document.title="已提交"};
    },html);
    const fill=(o=task)=>page.evaluate(item=>fillArticle(item),o);
    await stage(field+area);
    assert.match(await fill({...task,hosts:["other.example"]}),/不匹配/);
    assert.equal(await page.locator("input").inputValue(),"");
    assert.match(await fill(),/已填入/);
    assert.equal(await page.locator("textarea").inputValue(),task.body);
    assert.match(await fill({...task,title:"覆盖"}),/未覆盖/);
    assert.equal(await page.locator("input").inputValue(),task.title);
    await stage(field+rich+area);
    assert.match(await fill(),/没有唯一/);
    await stage(field+rich+'<input type="password">');
    assert.match(await fill(),/登录/);
    await stage(field+rich);
    assert.match(await fill(),/已填入/);
    assert.equal(await page.locator(".ProseMirror").innerText(),task.body);
    assert.equal(await page.title(),"隔离编辑器");
  }finally{await browser.close()}
});
