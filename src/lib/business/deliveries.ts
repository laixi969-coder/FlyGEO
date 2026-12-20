import { randomUUID } from "node:crypto";
import { db } from "./database";

export interface DeliveryRecord {
  id: string;
  idempotencyKey?: string;
  owner: string;
  kind: "media" | "creator";
  gatewayId: string;
  gatewayName: string;
  status: "delivered" | "dead_letter";
  attempts: number;
  httpStatus?: number;
  externalOrderId?: string;
  publishedUrl?: string;
  message: string;
  responseJson?: string;
}

export function findCachedDelivery(owner: string, idempotencyKey: string): { status: number; body: unknown } | null {
  const row = db()
    .prepare("SELECT response_json FROM gateway_deliveries WHERE owner=? AND idempotency_key=?")
    .get(owner, idempotencyKey);
  if (!row?.response_json) return null;
  try {
    return { status: 200, body: JSON.parse(String(row.response_json)) };
  } catch {
    return null;
  }
}

export function recordDelivery(rec: Omit<DeliveryRecord, "id">) {
  const now = Date.now();
  const id = "dlv-" + randomUUID();
  db()
    .prepare(
      `INSERT OR IGNORE INTO gateway_deliveries
      (id, idempotency_key, owner, kind, gateway_id, gateway_name, status, attempts, http_status, external_order_id, published_url, message, response_json, created_at, updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      id,
      rec.idempotencyKey ?? null,
      rec.owner,
      rec.kind,
      rec.gatewayId,
      rec.gatewayName,
      rec.status,
      rec.attempts,
      rec.httpStatus ?? null,
      rec.externalOrderId ?? null,
      rec.publishedUrl ?? null,
      rec.message.slice(0, 500),
      rec.responseJson ?? null,
      now,
      now,
    );
  return id;
}
