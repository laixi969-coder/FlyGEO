const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, rm, symlink } = require("node:fs/promises");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { spreadsheet, wordDocument } = require("./office-fixtures.cjs");

async function start(t, password = "") {
  const root = path.join(__dirname, "..");
  const cwd = await mkdtemp(path.join(tmpdir(), "flygeo-http-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const file of ["node_modules", ".next", "package.json", "next.config.mjs"]) {
    await symlink(path.join(root, file), path.join(cwd, file));
  }
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, [path.join(root, "scripts/workspace.cjs"), "start", "--port", String(port)], {
    cwd, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", FLYGEO_BIND_HOST: "127.0.0.1",
      FLYGEO_ACCESS_MODE: "workspace", FLYGEO_WORKSPACE_PASSWORD: password, FLYGEO_REPORT_DIR: path.join(cwd, "reports"), FLYGEO_REPORT_PUBLIC_ORIGIN: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", data => { log = (log + data).slice(-4000); });
  child.stderr.on("data", data => { log = (log + data).slice(-4000); });
  const exited = once(child, "exit");
  t.after(async () => { if (child.exitCode === null) child.kill(); await exited; });
  const request = (route, init) => fetch(origin + route, init);
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(log);
    try { const res = await request("/icon.svg"); await res.body?.cancel(); return { request, origin }; }
    catch { await delay(100); }
  }
  throw new Error("FlyGEO startup timed out: " + log);
}

test("production local launcher opens the demo and rejects foreign writes", async t => {
  const { request } = await start(t);
  assert.equal((await request("/")).status, 200);
  assert.equal((await request("/api/geo/env-status")).status, 200);
  assert.equal((await request("/api/geo/models", { method: "POST",
    headers: { origin: "https://other.example", "content-type": "application/json" }, body: "{}" })).status, 403);
  const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>品牌名称</t></is></c><c r="B1" t="inlineStr"><is><t>合成品牌</t></is></c></row>';
  for (const [ext, content] of [["xlsx", spreadsheet(rows)], ["docx", wordDocument()]]) {
    const form = new FormData();
    form.set("file", new Blob([content]), "资料." + ext);
    form.set("useAi", "false");
    const response = await request("/api/geo/brand-intake", { method: "POST", body: form });
    const imported = await response.json();
    assert.equal(response.status, 200, imported.error);
    assert.equal(imported.intake.profile.name, "合成品牌");
  }
});

test("workspace authentication, report ownership and public tracking survive production routing", async t => {
  const { request, origin } = await start(t, "synthetic-password");
  const auth = { authorization: "Basic " + Buffer.from("flygeo:synthetic-password").toString("base64") };
  function post(route, body, headers = {}) {
    return request(route, { method: "POST", headers: { "content-type": "application/json", origin, ...headers }, body: JSON.stringify(body) });
  }
  const manage = "/api/client-reports/manage";
  assert.equal((await request("/")).status, 401);
  assert.equal((await request("/", { headers: auth })).status, 200);
  for (const url of ["/api/geo/env-status", "/api/geo/referral?brandId=acme", manage + "?brand=acme"]) {
    assert.equal((await request(url)).status, 401);
  }
  assert.equal((await post(manage, {})).status, 401);
  assert.equal((await post(manage, {}, { ...auth, origin: "https://other.example" })).status, 403);

  const question = { text: "合成问法", core: "合成词", longTail: "", intent: "", enabled: true, samples: [{
    platform: "deepseek", model: "fixture", channel: "api", date: "2026-10-01T00:00:00Z",
    mentioned: false, rank: null, answer: "合成回答", conversation: "", links: [], providerLinks: [],
  }] };
  const payload = { brand: "acme", revision: 0, data: { brand: "合成品牌", questions: [question] } };
  const saved = await post(manage, payload, auth);
  assert.equal(saved.status, 200);
  const cookie = saved.headers.get("set-cookie").split(";")[0];
  const { report } = await saved.json();
  assert.equal((await (await request(manage + "?brand=acme", { headers: auth })).json()).report, null);
  const other = await post(manage, payload, auth);
  const secondCookie = other.headers.get("set-cookie").split(";")[0];
  const second = (await other.json()).report;
  assert.notEqual(report.id, second.id);
  for (const [owner, id] of [[cookie, report.id], [secondCookie, second.id]]) {
    const lookup = await request(manage + "?brand=acme", { headers: { ...auth, cookie: owner } });
    assert.equal((await lookup.json()).report.id, id);
  }
  const revisions = await Promise.all(["甲", "乙"].map(brand => post(manage,
    { ...payload, revision: 1, data: { ...payload.data, brand } }, { ...auth, cookie })));
  assert.deepEqual(revisions.map(r => r.status).sort(), [200, 409]);
  const dashboard = await request("/client-report/" + report.id);
  assert.equal(dashboard.status, 200);
  assert.doesNotMatch(dashboard.headers.get("content-security-policy"), /unsafe-eval/);
  assert.equal((await request("/client-report/" + report.id + "/snapshot/1/0/0")).status, 200);
  const evidence = await request("/api/client-reports/" + report.id + "/evidence?revision=1&question=0");
  assert.equal((await evidence.json()).samples[0].answer, "合成回答");

  const fixedBody={...payload,action:"create",mode:"fixed",days:7,issuer:"验收团队"};
  const create=async body=>(await (await post(manage,body,{...auth,cookie})).json()).report;
  for (const invalid of [
    { recommendation:"明确推荐", mentioned:false },
    { recommendation:"明确推荐", mentioned:true, review:{ verdict:"not_recommended", note:"已核实" } },
    { date:"2025-02-31" },
  ]) {
    const data = { ...payload.data, questions:[{ ...question, samples:[{ ...question.samples[0], ...invalid }] }] };
    assert.equal((await post(manage,{ ...fixedBody, data },{ ...auth,cookie })).status,400);
  }
  const fixed=await create(fixedBody);
  assert.notEqual(fixed.id,report.id);
  const raw=id=>request("/api/client-reports/"+id+"/evidence?revision=1&question=0");
  assert.equal((await (await raw(fixed.id)).json()).samples[0].answer,"");
  const international = { ...question.samples[0], platform:"openai", model:"gpt-fixture", answer:"海外样本" };
  const selected = { ...fixedBody, data: { ...payload.data,
    questions: [{ ...question, samples:[...question.samples, international] }] }, originals:true };
  for (const platformIds of [[], ["bad-id"], ["openai","openai"], "openai"]) {
    assert.equal((await post(manage,{...selected, platformIds},{...auth,cookie})).status,400);
  }
  const apiOnly = await create({ ...selected, platformIds:["openai"] });
  assert.deepEqual(apiOnly.options.platformIds, ["openai"]);
  assert.deepEqual((await (await raw(apiOnly.id)).json()).samples.map(s => s.answer), ["海外样本"]);
  const consumerBody = { ...selected, platformIds:["openai"], consumer:true, data:{ ...selected.data, questions:[
    { ...question, samples:[{...international,channel:"official_web",conversation:"https://chatgpt.com/uc/abc123",providerLinks:["https://example.com/"]},
      {...international,channel:"official_app",device:"mobile"}] }] } };
  const withConsumer = await create(consumerBody);
  const observed = (await (await raw(withConsumer.id)).json()).samples;
  assert.deepEqual(observed.map(s=>s.channel),["official_web","official_app"]);
  assert.equal(observed[0].conversation,"");
  assert.deepEqual(observed[0].providerLinks,[]);
  const noConsumer = await create({...consumerBody, consumer:false});
  assert.equal((await (await raw(noConsumer.id)).json()).samples.length,0);
  const oldScope = await create(selected);
  assert.deepEqual((await (await raw(oldScope.id)).json()).samples.map(s => s.answer), ["合成回答"]);
  const scopedLive = await create({ ...selected, brand:"scoped-live", mode:"live", platformIds:["openai"] });
  const sync = await post(manage, { ...selected, action:"sync", brand:"scoped-live", revision:1,
    id:scopedLive.id, platformIds:["openai","deepseek"], data:{ ...selected.data, brand:"合成品牌第二版" } }, {...auth,cookie});
  assert.equal(sync.status, 200);
  const currentEvidence = await request("/api/client-reports/"+scopedLive.id+"/evidence?revision=2&question=0");
  assert.deepEqual((await currentEvidence.json()).samples.map(s => s.platform), ["openai"]);
  const checked = { ...question.samples[0], answer:"验收原文", recommendation:"信息有误", mentioned:true,
    providerLinks:["https://news.example/edition"], review:{verdict:"incorrect_info", note:"内部备注"} };
  const pair = { title:"验收稿标题", page:"https://news.example/edition", date:"2026-10-03T00:00:00Z",
    linked:true, reason:"", citation:"同页引用", before:question.samples, after:[{...checked,date:"2026-10-02T00:00:00Z"}] };
  const withEvidence = { ...fixedBody, data:{...payload.data, questions:[{
    ...question, samples:[{...checked,channel:"unknown",providerLinks:[]}], retests:[pair],
  }]} };
  const restricted = await create(withEvidence);
  const safe = await (await raw(restricted.id)).json();
  assert.equal(safe.samples[0].channel, "unknown");
  assert.equal(safe.samples[0].review.verdict, "incorrect_info");
  assert.deepEqual(safe.retests, []);
  assert.doesNotMatch(JSON.stringify(safe), /验收原文|验收稿标题|内部备注|news.example/);
  const summary = await create({...withEvidence, retests:true});
  const masked = await (await raw(summary.id)).json();
  assert.equal(masked.retests[0].after[0].recommendation, "信息有误");
  assert.doesNotMatch(JSON.stringify(masked), /验收原文|内部备注|news.example/);
  const detailed = await create({...withEvidence, retests:true, originals:true});
  const detail = await (await raw(detailed.id)).json();
  assert.equal(detail.retests[0].after[0].answer, "验收原文");
  assert.equal(detail.retests[0].page, pair.page);
  assert.doesNotMatch(JSON.stringify(detail), /内部备注/);
  const mismatched = {...pair,after:[{...checked,model:"different"}]};
  const invalidPair = await post(manage, {...fixedBody, retests:true,
    data:{...payload.data, questions:[{...question,retests:[mismatched]}]}}, {...auth,cookie});
  assert.equal(invalidPair.status, 400);
  const open=await post(manage+"/activity",{id:fixed.id,event:"open"},{cookie});
  assert.equal(open.status,204);
  const outsider=await post(manage+"/activity",{id:fixed.id,event:"open"});
  const viewer=outsider.headers.get("set-cookie").split(";")[0];
  await post(manage+"/activity",{id:fixed.id,event:"open"},{cookie:viewer});
  const malformed=await post(manage+"/activity",{id:fixed.id,event:"open"},{cookie:"flygeo-report-reader=invalid"});
  const repaired=malformed.headers.get("set-cookie")?.split(";")[0];
  assert.match(repaired || "",/^flygeo-report-reader=[0-9a-f]{48}$/);
  await post(manage+"/activity",{id:fixed.id,event:"open"},{cookie:repaired});
  const lookup=async()=> (await (await request(manage+"?brand=acme",{headers:{...auth,cookie}})).json());
  assert.equal((await lookup()).links.find(l=>l.id===fixed.id).opens,2);
  assert.equal((await lookup()).report.revision,2);
  const issue = {action:"deliver", brand:"acme", id:fixed.id, revision:fixed.revision};
  const sign = {...issue, action:"accept", reference:"REF-private-123"};
  const register = (body, owner=cookie) => post(manage,body,{...auth,cookie:owner});
  const receipt = async () => (await lookup()).links.find(l=>l.id===fixed.id).receipt;
  assert.equal(await receipt(),undefined); // Opening a report is not acceptance.
  assert.equal((await register(issue,secondCookie)).status,403);
  assert.equal((await register({...issue,id:report.id,revision:2})).status,409);
  assert.equal((await register({...issue,revision:2})).status,409);
  assert.equal((await register(sign)).status,409);
  assert.equal((await register(issue)).status,200);
  const delivered = await receipt();
  assert.ok(delivered.delivered && !delivered.accepted);
  assert.equal((await register({...sign,reference:""})).status,400);
  assert.equal((await register(sign)).status,200);
  const accepted = await receipt();
  assert.equal(accepted.reference,sign.reference);
  assert.ok(accepted.accepted >= delivered.delivered);
  assert.equal((await register(issue)).status,200);
  assert.equal((await register(sign)).status,200);
  assert.equal((await register({...sign,reference:"another"})).status,409);
  assert.deepEqual(await receipt(),accepted);
  assert.doesNotMatch(await (await raw(fixed.id)).text(),/REF-private-123/);
  assert.doesNotMatch(await (await request("/client-report/"+fixed.id)).text(),/REF-private-123/);
  const shared=await create({...fixedBody,originals:true});
  assert.equal((await (await raw(shared.id)).json()).samples[0].answer,"合成回答");
  const revoke=id=>post(manage,{action:"revoke",brand:"acme",id},{...auth,cookie});
  assert.equal((await revoke(shared.id)).status,200);
  assert.equal((await register({...issue,id:shared.id})).status,409);
  assert.equal((await raw(shared.id)).status,404);
  assert.equal((await request("/client-report/"+shared.id+"/snapshot/1/0/0")).status,404);
  assert.equal((await request("/client-report/"+shared.id)).status,404);
  assert.equal((await revoke(report.id)).status,200);
  assert.equal((await post(manage,{...payload,id:report.id,revision:2},{...auth,cookie})).status,409);
  assert.equal((await post(manage,{...payload,revision:0},{...auth,cookie})).status,409);
  const next=await create({...fixedBody,mode:"live"});
  assert.notEqual(next.id,report.id);
  assert.equal((await raw(report.id)).status,404);
  assert.equal((await (await raw(fixed.id)).json()).samples[0].answer,"");
  const beacon = "/api/geo/referral";
  const collected = await Promise.all(["acme", "sample-b", "acme"].map(brandId =>
    post(beacon, { brandId, referrer: "https://chat.deepseek.com/", landingPath: "/products" },
      { origin: "https://brand.example", "content-type": "text/plain" })));
  assert.ok(collected.every(response => response.status === 200));
  assert.equal((await request(beacon, { headers: auth })).status, 400);
  const stats = await request(beacon + "?brandId=acme", { headers: auth });
  assert.equal(stats.headers.get("access-control-allow-origin"), null);
  const data = await stats.json();
  assert.equal(data.total, 2);
  assert.ok(data.events.every(event => event.brandId === "acme"));
  assert.match(stats.headers.get("cache-control"), /no-store/);
});
