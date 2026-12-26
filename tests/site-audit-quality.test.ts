import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../src/app/api/geo/site-audit/route";
import type { SiteAuditReport } from "../src/types/geo";
import { brand, jsonPost, localWorkspace } from "./fixtures";

const profile = { ...brand, website: "https://official.example/", factCard: { definition: "合成品牌的示例产品。" } };
const testUrl = "https://audit.example/item";
const page = '<html><head><title>示例</title><script type="application/ld+json">{"@type":"Organization"}</script></head>' +
  "<body><h1>合成品牌示例</h1><p>" + "公开介绍".repeat(70) + "</p></body></html>";
const robots = "User-agent: *\nAllow: /";
const html = (body: string) => new Response(body, { headers: { "Content-Type": "text/html" } });
const missing = () => new Response("not found", { status: 404 });

async function audit(url = testUrl, previousReport?: SiteAuditReport) {
  localWorkspace();
  const res = await POST(jsonPost("/api/geo/site-audit", { brand: profile, url, previousReport }));
  assert.equal(res.status, 200);
  return (await res.json()).report as SiteAuditReport;
}

test("目标页报错、空白或非 HTML 时，不虚报可索引、结构化数据或事实一致性", async t => {
  let response: Response;
  t.mock.method(require("undici"), "fetch", async (url: URL) =>
    url.pathname === "/item" ? response : url.pathname === "/robots.txt" ? new Response(robots) : missing());
  for (response of [new Response("unavailable", { status: 503 }), html("  "), Response.json({ message: "error" })]) {
    const report = await audit();
    assert.equal(report.score, null);
    assert.equal(report.directives, undefined);
    for (const id of ["schema", "directives", "ssr", "fact-alignment"]) {
      const check = report.checks.find(c => c.id === id)!;
      assert.equal(check.status, "unknown");
      assert.match(check.detail, /503|空|HTML/);
    }
  }
});

test("robots.txt 请求错误和 HTML 兜底页不能算放行，404 与真正的抓取失败分开", async t => {
  let response: Response;
  t.mock.method(require("undici"), "fetch", async (url: URL) =>
    url.pathname === "/item" ? html(page) : url.pathname === "/robots.txt" ? response : missing());
  for (response of [new Response("timeout", { status: 502 }), html(page), new Response("<!DOCTYPE HTML><H1>登录</H1>")]) {
    const report = await audit();
    assert.equal(report.score, null);
    const check = report.checks.find(c => c.id === "robots")!;
    assert.equal(check.status, "unknown");
    assert.match(check.detail, /502|HTML/);
    assert.ok(report.crawlerPolicies?.every(c => c.status === "unknown"));
  }
  response = missing();
  const absent = await audit();
  assert.ok(absent.crawlerPolicies?.every(c => c.status === "allowed"));
  assert.notEqual(absent.score, null);
});

test("跨域跳转按最终主机与完整路径核 robots，部署素材保留档案官网", async t => {
  const destination = "https://destination.example/new/private?lang=zh";
  t.mock.method(require("undici"), "fetch", async (url: URL) => {
    if (url.href === testUrl) return Response.redirect(destination);
    if (url.href === destination) return html(page);
    if (url.pathname === "/robots.txt") return new Response(url.hostname === "destination.example"
      ? "User-agent: *\nDisallow: /new/private?lang=zh$" : robots);
    return missing();
  });
  const report = await audit();
  assert.equal(report.url, destination);
  assert.ok(report.crawlerPolicies?.every(c => c.status === "blocked"));
  assert.equal(report.checks.find(c => c.id === "robots")?.status, "fail");
  assert.equal(JSON.parse(report.generatedJsonLd)["@graph"][0].url, profile.website);
  assert.ok(report.generatedLlmsTxt.includes(profile.website));
  assert.ok(!report.generatedLlmsTxt.includes(testUrl));
});

test("llms.txt 有无不改变评分，跨旧版不报告分数提升，显式留空仅看演示", async t => {
  let deployed = false;
  const transport = t.mock.method(require("undici"), "fetch", async (url: URL) => {
    if (url.pathname === "/robots.txt") return new Response(robots);
    if (url.pathname === "/llms.txt") return deployed ? new Response("# 合成品牌\n" + "资料".repeat(30)) : missing();
    return html(page);
  });
  const absent = await audit();
  assert.equal(absent.checks.find(c => c.id === "llms")?.status, "optional");
  deployed = true;
  const present = await audit(testUrl, { ...absent, score: 23, scoreVersion: undefined });
  assert.equal(present.score, 100);
  assert.equal(present.score, absent.score);
  assert.deepEqual(present.previousDiff, []);
  const count = transport.mock.callCount();
  assert.equal((await audit("")).mode, "demo");
  assert.equal(transport.mock.callCount(), count);
});

test("识别无引号和乱序的 noindex，注释与脚本中的示例标签不作为真实声明", async t => {
  let tags = '<meta content=noindex name = robots><link HREF = /target REL=canonical>';
  t.mock.method(require("undici"), "fetch", async (url: URL) =>
    url.pathname === "/item" ? html(page.replace("</head>", tags + "</head>")) : missing());
  const restricted = await audit();
  assert.equal(restricted.directives?.noindex, true);
  assert.equal(restricted.directives?.canonical, "/target");
  tags = `<!-- <meta name="robots" content="noindex"> --><script>const tag = '<meta name="robots" content="nosnippet">'</script>`;
  const open = await audit(testUrl, restricted);
  assert.deepEqual(open.directives, { noindex: false, nosnippet: false, canonical: "" });
  assert.ok(open.previousDiff?.some(d => d.label.includes("索引与摘要")));
});

test("空的 JSON 对象和只出现在脚本中的品牌词不构成通过证据", async t => {
  const body = '<html><head><script type = application/ld+json>{}</script>' +
    '<script>const brand = "合成品牌示例"</script></head><body>其他内容</body></html>';
  t.mock.method(require("undici"), "fetch", async (url: URL) => url.pathname === "/item" ? html(body) : missing());
  const report = await audit();
  assert.equal(report.jsonLdSummary?.validBlocks, 1);
  assert.equal(report.checks.find(c => c.id === "schema")?.status, "warn");
  assert.equal(report.checks.find(c => c.id === "fact-alignment")?.status, "warn");
});
