import assert from "node:assert/strict";
import { test } from "node:test";
import { POST as probe } from "../src/app/api/geo/probe/route";
import { DEFAULT_TEXT_ENGINES } from "../src/data/engines";
import { BodyTooLarge, readBodyBytes } from "../src/lib/server/boundedBody";
import { workspaceAccess } from "../src/lib/server/workspaceAccess";
import { brand, host, jsonPost, localWorkspace } from "./fixtures";

test("the local launcher, host and origin must agree for passwordless operations", () => {
  localWorkspace();
  const request = (headers = {}) => jsonPost("/api/geo/probe", {}, headers);
  assert.equal(workspaceAccess(request()), null);
  assert.equal(workspaceAccess(request({ host: "public.example" }))?.status, 403);
  assert.equal(workspaceAccess(request({ origin: "https://other.example" }))?.status, 403);
  assert.equal(workspaceAccess(request({ "x-forwarded-host": "public.example" }))?.status, 403);
  assert.equal(workspaceAccess(request({ "x-forwarded-for": "192.0.2.1" }))?.status, 403);
  delete process.env.FLYGEO_LOOPBACK_ONLY;
  assert.equal(workspaceAccess(request())?.status, 403);
  process.env.FLYGEO_WORKSPACE_PASSWORD = "test-password";
  assert.equal(workspaceAccess(request({ host }))?.status, 401);
  const authorization = "Basic " + Buffer.from("flygeo:test-password").toString("base64");
  assert.equal(workspaceAccess(request({ authorization })), null);
  assert.equal(workspaceAccess(request({ authorization, origin: "null" }))?.status, 403);
});

test("body bounds apply to actual streamed bytes with no declared length", async () => {
  let cancelled = false;
  const body = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(4)); },
    cancel() { cancelled = true; } });
  await assert.rejects(readBodyBytes(new Response(body), 5), BodyTooLarge);
  assert.ok(cancelled);
  assert.equal((await readBodyBytes(new Response("品牌测试"), 6, true)).toString(), "品牌");
});

test("probe checks the total before scheduling and keeps ordinary sample order", async () => {
  localWorkspace();
  const prompts = [{ id: "p1", text: "合成品牌如何使用？" }, { id: "p2", text: "产品适合哪些场景？" }];
  const run = (rows: typeof prompts) => probe(jsonPost("/api/geo/probe",
    { brand, prompts: rows, engines: [DEFAULT_TEXT_ENGINES[0]], samplesPerPrompt: 3, mode: "demo" }));
  assert.equal((await run(Array(668).fill(prompts[0]))).status, 413);
  const response = await run(prompts);
  assert.equal(response.status, 200);
  const { results } = await response.json();
  assert.deepEqual(results.map((r: { promptId: string; sampleIndex: number }) => [r.promptId, r.sampleIndex]),
    [["p1", 1], ["p1", 2], ["p1", 3], ["p2", 1], ["p2", 2], ["p2", 3]]);
});

test("browser requests preserve brand headers and reload a stale customer tab without consuming its response", async t => {
  const { fetchBrandUsage } = await import("../src/lib/geo/usageLedger");
  let reloads = 0;
  const globals = globalThis as Record<string, unknown>;
  for (const [name, value] of Object.entries({
    document: { documentElement: { dataset: { customer: "tab-a" } } },
    location: { reload: () => { reloads++; } },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globals, name);
    Object.defineProperty(globals, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globals, name, previous);
      else delete globals[name];
    });
  }
  let changed = false;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(headers.get("x-flygeo-expected-customer"), "tab-a");
    assert.equal(headers.get("x-flygeo-brand"), "shared-brand");
    assert.equal(headers.get("content-type"), "application/json");
    return changed ? new Response(null, { status: 409, headers: { "x-flygeo-account-changed": "1" } })
      : Response.json({ ok: true });
  });
  const call = () => fetchBrandUsage("shared-brand", "/api/geo/probe", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  });
  assert.deepEqual((await call()).data, { ok: true });
  changed = true;
  await assert.rejects(call(), /账户已切换/);
  assert.equal(reloads, 1);
});
