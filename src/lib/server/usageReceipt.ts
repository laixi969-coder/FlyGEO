import { AsyncLocalStorage } from "node:async_hooks";
import { BusinessError, customer, readSetting, recordReceipt } from "@/lib/business/database";
import { ADMIN_WORKSPACE_ID } from "@/data/pricing";
import { assertServerKeyBudget, creditCostConfig, reserveServerCredits, settleServerCredits, type CreditOrder } from "@/lib/business/entitlements";
import { randomUUID } from "node:crypto";
import type { UsageItem, UsageReceipt } from "@/lib/geo/apiUsage";

export function workspaceUsageOwner(brandId: string | null) {
  const owners = brandId ? readSetting<Record<string, string>>("brandOwners") : undefined;
  const owner = owners && brandId && Object.hasOwn(owners, brandId) ? owners[brandId] : undefined;
  return typeof owner === "string" && customer(owner)?.status === "active" ? owner : undefined;
}

export const ownKeysOnly = new AsyncLocalStorage<boolean>();
type ReceiptScope = {
  id: string;
  request: Request;
  items: UsageItem[];
  charge?: { customerId: string; succeeded: number };
};
const active = new AsyncLocalStorage<ReceiptScope>();

// Called before opening the provider connection. Only the server selects tariffs.
export function beginCredits(customerId: string | undefined, feature: CreditOrder["feature"], hosted: number, personal: number) {
  if (!customerId || customerId === ADMIN_WORKSPACE_ID) return;
  const scope = active.getStore();
  if (!scope || scope.charge) throw new BusinessError("调用缺少独立回执。", 409);
  const rates = creditCostConfig();
  const price = feature === "auto-retest" || !hosted ? 0
    : feature === "content" ? rates.articleGeneration
    : feature === "keyword-mining" ? rates.keywordLiveScan : rates.probePerCall;
  const quoted = scope.request.headers.get("x-flygeo-credit-limit");
  if (quoted !== null && (!/^\d+$/.test(quoted) || Number(quoted) < price * hosted))
    throw new BusinessError("预扣点数已变化，请刷新并重新确认。", 409);
  if (hosted) assertServerKeyBudget(customerId, hosted);
  const operation = scope.request.headers.get("x-flygeo-operation") ?? scope.id;
  reserveServerCredits({ id: scope.id, customerId, operation, feature, hosted, personal, price });
  return scope.charge = { customerId, succeeded: 0 };
}

function tokenCount(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function recordModelUsage(provider: string, model: string, usage: Record<string, unknown> | null | undefined, anthropic: boolean) {
  const input = tokenCount(usage?.prompt_tokens ?? usage?.input_tokens);
  const cached = anthropic ? (tokenCount(usage?.cache_read_input_tokens) ?? 0) + (tokenCount(usage?.cache_creation_input_tokens) ?? 0) : 0;
  active.getStore()?.items.push({ kind: "model", provider, model, input: input === null ? null : input + cached,
    output: tokenCount(usage?.completion_tokens ?? usage?.output_tokens) });
}

export function recordServiceUsage(provider: string, model: string) {
  active.getStore()?.items.push({ kind: "service", provider, model, input: null, output: null });
}

export async function withUsageReceipt(req: Request, handler: (req: Request) => Promise<Response>, tenantId?: string) {
  const scope: ReceiptScope = { id: randomUUID(), request: req, items: [] };
  const { items } = scope;
  let creditReceipt: ReturnType<typeof settleServerCredits> | undefined;
  let receipt: UsageReceipt | undefined;
  let response: Response;
  try { response = await active.run(scope, handler, req); }
  finally {
    if (items.length) {
      receipt = { id: scope.id, at: Date.now(), tenantId, feature: new URL(req.url).pathname.split("/").pop()!, items };
    }
    if (scope.charge) {
      creditReceipt = settleServerCredits(scope.id, scope.charge.customerId, scope.charge.succeeded, receipt);
    } else if (receipt) recordReceipt(receipt);
  }
  if (!receipt && !creditReceipt) return response;
  const body = await response.json();
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  headers.set("Cache-Control", "private, no-store");
  return Response.json({ ...body, usageReceipt: receipt, creditReceipt }, { status: response.status, headers });
}
