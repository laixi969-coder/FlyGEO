import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import type { ProbeResult } from "../src/types/geo";
import { mergeSamples, workspaceStorage } from "../src/store/workspaceStorage";
import { useGeoStore } from "../src/store/useGeoStore";

function sample(brandId: string, n: number) {
  return {
    ...useGeoStore.getState().probes[0],
    brandId,
    roundId: "r",
    id: "p" + n,
    answerText: "原文".repeat(1100),
  } satisfies ProbeResult;
}
test("大批次保存、重载、重放和跨账户隔离，保留旧版迁移副本", async () => {
  const a = Array.from({ length: 50 }, (_, i) => sample("A", i));
  const b = Array.from({ length: 2000 }, (_, i) => sample("B", i));
  const old = JSON.stringify({ version: 2, state: { probes: a } });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => (k === "first" ? old : null) },
  });
  const store = workspaceStorage();
  const saved = await store.getItem("first");
  assert.equal(saved?.state.probes.length, 50);
  const next = mergeSamples(saved!.state.probes, b);
  await store.setItem("first", { version: 2, state: { probes: mergeSamples(next, b) } });
  const reload = workspaceStorage();
  const all = (await reload.getItem("first"))!.state.probes;
  assert.equal(all.filter((p) => p.brandId === "A").length, 50);
  assert.equal(all.filter((p) => p.brandId === "B").length, 2000);
  assert.equal(all.find((p) => p.brandId === "B" && p.id === "p1999")?.answerText, b[1999].answerText);
  assert.equal(await workspaceStorage().getItem("other"), null);
  assert.equal(localStorage.getItem("first"), old);
});
test("备份排除通知配置，旧包导入不能覆盖本机连接", async () => {
  await useGeoStore.persist.rehydrate();
  const s = useGeoStore.getState();
  const brand = s.brands[0];
  s.updateBrand(brand.id, {
    alertWebhook: { url: "https://example.invalid/local", enabled: false } as NonNullable<
      typeof brand.alertWebhook
    >,
  });
  const json = s.exportWorkspaceBackup();
  assert.doesNotMatch(json, /example.invalid\/local|alertWebhook/);
  const copy = JSON.parse(json);
  copy.brands[0].alertWebhook = { url: "https://example.invalid/other" };
  const broken = { ...copy, probes: [null] };
  const before = useGeoStore.getState().brands;
  assert.equal(s.importWorkspaceBackup(JSON.stringify(broken)).ok, false);
  assert.equal(useGeoStore.getState().brands, before);
  assert.ok(s.importWorkspaceBackup(JSON.stringify(copy)).ok);
  assert.equal(useGeoStore.getState().brands[0].alertWebhook?.url, "https://example.invalid/local");
});
test("一次无法写入的数据不会破坏已提交的历史，重新提交可恢复", async () => {
  const { savedLocally, storageStatus } = await import("../src/store/workspaceStorage");
  const storage = workspaceStorage();
  const a = sample("A", 1);
  await storage.setItem("isolated", { version: 2, state: { probes: [a] } });
  const bad = { ...sample("A", 2), extra: () => null };
  await storage.setItem("isolated", { version: 2, state: { probes: [bad] } });
  assert.equal(storageStatus(), "error");
  await assert.rejects(savedLocally, /未保存/);
  assert.deepEqual(
    (await workspaceStorage().getItem("isolated"))?.state.probes.map((p) => p.id),
    ["p1"],
  );
  await storage.setItem("isolated", { version: 2, state: { probes: [a, sample("A", 2)] } });
  await savedLocally();
  assert.equal(storageStatus(), "ready");
  assert.equal((await workspaceStorage().getItem("isolated"))?.state.probes.length, 2);
});
