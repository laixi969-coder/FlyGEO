import { AsyncLocalStorage } from "node:async_hooks";
import { customer, readSetting, recordReceipt } from "@/lib/business/database";
import { randomUUID } from "node:crypto";
import type { UsageItem, UsageReceipt } from "@/lib/geo/apiUsage";

export function workspaceUsageOwner(brandId: string | null) {
  const owners = brandId ? readSetting<Record<string, string>>("brandOwners") : undefined;
  const owner = owners && brandId && Object.hasOwn(owners, brandId) ? owners[brandId] : undefined;
  return typeof owner === "string" && customer(owner)?.status === "active" ? owner : undefined;
}

export const ownKeysOnly = new AsyncLocalStorage<boolean>();
const active = new AsyncLocalStorage<UsageItem[]>();
function tokenCount(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function recordModelUsage(provider: string, model: string, usage: Record<string, unknown> | null | undefined, anthropic: boolean) {
  const input = tokenCount(usage?.prompt_tokens ?? usage?.input_tokens);
  const cached = anthropic ? (tokenCount(usage?.cache_read_input_tokens) ?? 0) + (tokenCount(usage?.cache_creation_input_tokens) ?? 0) : 0;
  active.getStore()?.push({ kind: "model", provider, model, input: input === null ? null : input + cached,
    output: tokenCount(usage?.completion_tokens ?? usage?.output_tokens) });
}

export function recordServiceUsage(provider: string, model: string) {
  active.getStore()?.push({ kind: "service", provider, model, input: null, output: null });
}

export async function withUsageReceipt(req: Request, handler: (req: Request) => Promise<Response>, tenantId?: string) {
  const items: UsageItem[] = [];
  let receipt: UsageReceipt | undefined;
  let response: Response;
  try { response = await active.run(items, handler, req); }
  finally {
    if (items.length) {
      receipt = { id: randomUUID(), at: Date.now(), tenantId, feature: new URL(req.url).pathname.split("/").pop()!, items };
      recordReceipt(receipt);
    }
  }
  if (!receipt) return response;
  const body = await response.json();
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  headers.set("Cache-Control", "private, no-store");
  return Response.json({ ...body, usageReceipt: receipt }, { status: response.status, headers });
}
