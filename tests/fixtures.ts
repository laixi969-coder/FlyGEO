import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

// Each test file runs in a worker. Never inherit a live workspace for rate limits or mock usage.
const workspaceDir = mkdtempSync(join(tmpdir(), "fg-test-workspace-"));
process.env.FLYGEO_BUSINESS_DB = join(workspaceDir, "test.sqlite");
after(() => rmSync(workspaceDir, { recursive: true, force: true }));

export const host = "127.0.0.1:3000";
export const local = "http://" + host;
export const brand = {
  id: "sample-brand", name: "合成品牌", market: "domestic", region: "上海", summary: "测试资料",
  aliases: [], competitors: [], categories: ["示例"], sources: [], website: "",
};

export function localWorkspace() {
  process.env.FLYGEO_ACCESS_MODE = "workspace";
  process.env.FLYGEO_LOOPBACK_ONLY = "1";
  delete process.env.FLYGEO_WORKSPACE_PASSWORD;
}

export function jsonPost(path: string, data: unknown, headers?: Record<string, string>) {
  return new Request(local + path, { method: "POST", headers: {
    host, origin: local, "content-type": "application/json", ...headers,
  }, body: JSON.stringify(data) });
}

export const reviewedArticle = {
  articleId: "draft-test",
  articleRevision: 1,
  editorialChecks: ["industry", "brand", "legal", "ethics", "channel"].map(key => ({
    key, status: "checked", revision: 1, checkedAt: "2026-01-01T00:00:00Z",
  })),
};
