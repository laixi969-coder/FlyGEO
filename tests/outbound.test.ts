import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { DEFAULT_DISTRIBUTION_GATEWAYS } from "../src/data/gatewayTemplates";
import { POST as models } from "../src/app/api/geo/models/route";
import { POST as publish } from "../src/app/api/geo/publish-media/route";
import { POST as audit } from "../src/app/api/geo/site-audit/route";
import { POST as mine } from "../src/app/api/geo/keyword-mining/route";
import { callTextEngine, getEnvConfiguredEngineIds, resolveEngineApiKey } from "../src/lib/llm/adapter";
import { DestinationError, publicLookup, publicUrl, syntheticPublisherRecords } from "../src/lib/server/outbound";
import { brand, jsonPost, localWorkspace } from "./fixtures";
const undici: typeof import("undici") = require("undici");

test("socket lookup returns only checked records, including dual-stack and literal addresses", async () => {
  for (const url of ["http://127.0.0.1", "https://[::1]", "https://[::ffff:7f00:1]", "https://192.168.1.1", "http://169.254.0.1"]) {
    assert.throws(() => publicUrl(url), DestinationError);
  }
  for (const url of ["https://data.example", "https://1.1.1.1", "https://[2606:4700:4700::1111]"]) {
    assert.equal(publicUrl(url).href, new URL(url).href);
  }
  const records = [{ address: "1.1.1.1", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }];
  let lookups = 0;
  const lookup = publicLookup(async () => ++lookups === 1 ? records : [...records, { address: "10.0.0.1", family: 4 }]);
  const connect = () => new Promise((resolve, reject) =>
    lookup("data.example", { all: true }, (err, result) => err ? reject(err) : resolve(result)));
  assert.deepEqual(await connect(), records);
  assert.equal(lookups, 1);
  await assert.rejects(connect, DestinationError);
});

test("model, publication and audit routes enforce destination policy before transport", async t => {
  localWorkspace();
  const mock = new undici.MockAgent();
  mock.disableNetConnect();
  const send = undici.fetch;
  const seen: string[] = [];
  t.mock.method(undici, "fetch", (url: URL, init: import("undici").RequestInit) => {
    seen.push(url.href);
    assert.ok(init.dispatcher);
    return send(url, { ...init, dispatcher: mock });
  });
  t.after(() => mock.close());
  const engine = { ...DEFAULT_TEXT_ENGINES[0], apiKey: "fixture-key", baseUrl: "https://model.example/v1" };
  const modelList = (baseUrl: string, id = engine.id) =>
    models(jsonPost("/api/geo/models", { engine: { id, baseUrl, apiKey: "" } }));

  assert.notEqual((await modelList("http://localhost:8080/v1")).status, 200);
  assert.notEqual((await modelList("http://127.0.0.1:11434/other", "ollama")).status, 200);
  const denied = await publish(jsonPost("/api/geo/publish-media", { webhookUrl: "https://10.0.0.1/webhook", testOnly: true }));
  assert.equal((await denied.json()).ok, false);
  const insecure5118 = await mine(jsonPost("/api/geo/keyword-mining", { mode: "5118", seedKeyword: "示例",
    integrations: { api5118Key: "fixture", api5118Endpoint: "http://apis.5118.com/word/getlongtail" } }));
  assert.ok(insecure5118.status >= 400);
  assert.equal(seen.length, 0);

  process.env.DEEPSEEK_API_KEY = "server-fixture";
  mock.get("https://model.example").intercept({ path: "/v1/chat/completions", method: "POST",
    headers: { authorization: "Bearer fixture-key" } }).reply(200, { choices: [{ message: { content: "OK" } }] });
  assert.equal((await callTextEngine({ engine, userPrompt: "测试" })).text, "OK");
  await assert.rejects(callTextEngine({ engine: { ...engine, apiKey: "" }, userPrompt: "测试" }), /未配置/);

  process.env.OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1";
  mock.get("http://127.0.0.1:11434").intercept({ path: "/v1/models" }).reply(200, { data: [{ id: "offline-model" }] });
  assert.deepEqual(await (await modelList(process.env.OLLAMA_BASE_URL, "ollama")).json(), { models: ["offline-model"] });
  mock.get("https://publisher.example").intercept({ path: "/hook", method: "POST" }).reply(200, { orderId: "sample", url: "about:blank" });
  const receipt = await publish(jsonPost("/api/geo/publish-media", { webhookUrl: "https://publisher.example/hook", testOnly: true }));
  const order = await receipt.json();
  assert.equal(order.externalOrderId, "sample");
  assert.equal(order.publishedUrl, undefined);

  const site = mock.get("https://site.example");
  site.intercept({ path: "/" }).reply(302, "", { headers: { location: "http://127.0.0.1/" } });
  for (const path of ["/robots.txt", "/llms.txt"]) site.intercept({ path }).reply(404);
  const redirect = await audit(jsonPost("/api/geo/site-audit", { brand, url: "https://site.example" }));
  assert.equal(redirect.status, 400);
  assert.ok(!seen.includes("http://127.0.0.1/"));

  site.intercept({ path: "/" }).reply(302, "", { headers: { location: "/about" } });
  site.intercept({ path: "/about" }).reply(200, "<html><title>合成品牌</title></html>");
  for (const path of ["/robots.txt", "/llms.txt"]) site.intercept({ path }).reply(200, "示例");
  assert.equal((await audit(jsonPost("/api/geo/site-audit", { brand, url: "https://site.example" }))).status, 200);
  mock.assertNoPendingInterceptors();
});

test("stored credentials stay with their origin and both Grok environment names work", async () => {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } } });
  const { useGeoStore } = await import("../src/store/useGeoStore");
  const { updateEngine } = useGeoStore.getState();
  const apiKey = () => useGeoStore.getState().engines.find(e => e.id === "deepseek")!.apiKey;
  updateEngine("deepseek", { apiKey: "fixture-key" });
  updateEngine("deepseek", { baseUrl: "https://api.deepseek.com/v1/" });
  assert.equal(apiKey(), "fixture-key");
  updateEngine("deepseek", { baseUrl: "https://model.example/v1" });
  assert.equal(apiKey(), "");

  const { addDistributionGateway, updateDistributionGateway, updateIntegrations } = useGeoStore.getState();
  const gateway = addDistributionGateway({ name: "示例", scope: "media", preset: "custom_webhook", enabled: true,
    authMode: "bearer", endpointUrl: "https://publisher.example/a", apiKey: "key", apiSecret: "secret",
    extraHeadersJson: '{"X-Token":"token"}' });
  const stored = () => useGeoStore.getState().distributionGateways.find(g => g.id === gateway.id)!;
  updateDistributionGateway(gateway.id, { endpointUrl: "https://publisher.example:443/b" });
  assert.equal(stored().apiKey, "key");
  updateDistributionGateway(gateway.id, { endpointUrl: "https://next.example/b" });
  assert.deepEqual([stored().apiKey, stored().apiSecret, stored().extraHeadersJson], ["", "", ""]);
  updateDistributionGateway(gateway.id, { endpointUrl: "https://third.example/b", apiKey: "new-key" });
  assert.equal(stored().apiKey, "new-key");

  updateIntegrations({ mediaPublishWebhookUrl: "https://publisher.example/a", mediaPublishToken: "token" });
  updateIntegrations({ mediaPublishWebhookUrl: "https://publisher.example/b" });
  assert.equal(useGeoStore.getState().integrations.mediaPublishToken, "token");
  updateIntegrations({ mediaPublishWebhookUrl: "https://next.example/b" });
  assert.equal(useGeoStore.getState().integrations.mediaPublishToken, "");

  const [preset] = DEFAULT_DISTRIBUTION_GATEWAYS;
  useGeoStore.setState({ distributionGateways: [{ ...preset, endpointUrl: "", apiSecret: "saved-secret" }] });
  await useGeoStore.persist.rehydrate();
  assert.equal(useGeoStore.getState().distributionGateways.find(g => g.id === preset.id)?.endpointUrl, "");

  const grok = DEFAULT_TEXT_ENGINES.find(e => e.id === "grok")!;
  process.env.GROK_XAI_KEY = "legacy-fixture";
  delete process.env.GROK_XAI_API_KEY;
  assert.equal(resolveEngineApiKey(grok), "legacy-fixture");
  process.env.GROK_XAI_API_KEY = "current-fixture";
  assert.equal(resolveEngineApiKey(grok), "current-fixture");
  assert.ok(getEnvConfiguredEngineIds().includes("grok"));
  assert.equal(resolveEngineApiKey({ ...grok, baseUrl: "https://model.example/v1" }), "");
});

test("仅匹配本机网卡合成的成对地址，混合私网或错配记录不触发信源重新解析",async()=>{
  const a = {address:"198.18.0.21",family:4};
  const aaaa = {address:"::ffff:0:c612:15",family:6};
  assert.ok(syntheticPublisherRecords([a,aaaa]));
  assert.ok(syntheticPublisherRecords([a]));
  assert.ok(!syntheticPublisherRecords([aaaa]));
  for(const address of ["::1","::ffff:0:c612:16","::ffff:0:7f00:1","2606:4700:4700::1111"])
    assert.ok(!syntheticPublisherRecords([a,{address,family:6}]));
  assert.ok(!syntheticPublisherRecords([a,{address:"10.0.0.1",family:4}]));
  const lookup=publicLookup(async()=>[a,aaaa]);
  await assert.rejects(new Promise((resolve,reject)=>lookup("source.example",{all:true},(err,r)=>err?reject(err):resolve(r))),DestinationError);
});
