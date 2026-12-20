import { atomic, BusinessError, clientIpHash, db, digest } from "@/lib/business/database";

export interface RateLimitRule {
  scope: string;
  key: string;
  limit: number;
  windowMs: number;
  message?: string;
}

export function enforceRateLimit(rule: RateLimitRule, now = Date.now()) {
  if (rule.limit <= 0) return;
  const bucket = digest(`${rule.scope}:${rule.key}`);
  const result = atomic(() => {
    const sql = db();
    // Periodically clean expired buckets opportunistically.
    if (Math.random() < 0.02) {
      sql.prepare("DELETE FROM rate_limits WHERE reset_at<=?").run(now);
    }
    const existing = sql
      .prepare("SELECT count, reset_at FROM rate_limits WHERE bucket=?")
      .get(bucket);
    if (!existing || Number(existing.reset_at) <= now) {
      sql
        .prepare("INSERT OR REPLACE INTO rate_limits(bucket, count, reset_at) VALUES(?,?,?)")
        .run(bucket, 1, now + rule.windowMs);
      return { allowed: true, retryAfter: 0 };
    }
    const count = Number(existing.count);
    const resetAt = Number(existing.reset_at);
    if (count >= rule.limit) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
    }
    sql.prepare("UPDATE rate_limits SET count=count+1 WHERE bucket=?").run(bucket);
    return { allowed: true, retryAfter: 0 };
  });

  if (!result.allowed) {
    throw new BusinessError(
      rule.message || "请求过于频繁，请稍后重试。",
      429,
      { retryAfter: result.retryAfter },
    );
  }
}

export function rateLimitByIp(req: Request, scope: string, limit: number, windowMs: number, message?: string) {
  enforceRateLimit({ scope, key: clientIpHash(req), limit, windowMs, message });
}
