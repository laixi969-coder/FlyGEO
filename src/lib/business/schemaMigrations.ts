import type { DatabaseSync } from "node:sqlite";

export interface Migration {
  version: number;
  name: string;
  up(sql: DatabaseSync): void;
  down(sql: DatabaseSync): void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "baseline_business_schema",
    up(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS credentials (subject TEXT PRIMARY KEY, hash TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, subject TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS sessions_subject ON sessions(subject);
        CREATE TABLE IF NOT EXISTS workspace_views (
          digest TEXT PRIMARY KEY, parent TEXT NOT NULL, target TEXT NOT NULL, office TEXT NOT NULL,
          pending INTEGER NOT NULL, expires INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS views_parent ON workspace_views(parent);
        CREATE TABLE IF NOT EXISTS billing (id TEXT PRIMARY KEY, customer TEXT NOT NULL, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS billing_customer ON billing(customer);
        CREATE TABLE IF NOT EXISTS usage (id TEXT PRIMARY KEY, customer TEXT, at INTEGER NOT NULL, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS usage_date ON usage(at);
        CREATE INDEX IF NOT EXISTS usage_customer_date ON usage(customer,at);
        CREATE TABLE IF NOT EXISTS instant_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, customer TEXT NOT NULL, reserved_until INTEGER);
        CREATE INDEX IF NOT EXISTS instant_reports_customer ON instant_reports(customer,reserved_until);
        CREATE TABLE IF NOT EXISTS retest_plans (
          id TEXT PRIMARY KEY, owner TEXT NOT NULL, brand TEXT NOT NULL, article TEXT NOT NULL,
          state TEXT NOT NULL, snapshot TEXT NOT NULL, created INTEGER NOT NULL, message TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS retest_account ON retest_plans(owner,brand,article);
        CREATE TABLE IF NOT EXISTS retest_runs (
          plan TEXT NOT NULL, day INTEGER NOT NULL, due INTEGER NOT NULL, deadline INTEGER,
          state TEXT NOT NULL, started INTEGER, finished INTEGER, reserved INTEGER NOT NULL DEFAULT 0,
          message TEXT NOT NULL DEFAULT '', round_id TEXT, result TEXT, signal TEXT, PRIMARY KEY(plan,day)
        );
        CREATE INDEX IF NOT EXISTS retest_due ON retest_runs(state,due);
        CREATE TABLE IF NOT EXISTS strategy_settings (
          owner TEXT NOT NULL, brand TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
          since INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,brand)
        );
        CREATE TABLE IF NOT EXISTS report_links (
          id TEXT PRIMARY KEY, manager TEXT NOT NULL, ownerHash TEXT NOT NULL, mode TEXT NOT NULL,
          expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, options TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS current_report ON report_links(manager) WHERE mode='live' AND revoked=0;
        CREATE TABLE IF NOT EXISTS report_views (
          link TEXT NOT NULL, visitor TEXT NOT NULL, event TEXT NOT NULL, PRIMARY KEY(link,visitor,event)
        );
        CREATE TABLE IF NOT EXISTS signups (customer TEXT PRIMARY KEY, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS quick_segments (visit TEXT PRIMARY KEY, entry TEXT NOT NULL, device TEXT NOT NULL, available INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS quick_events (visit TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(visit,action));
        CREATE TABLE IF NOT EXISTS quick_visits (
          id TEXT PRIMARY KEY, visitor TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL,
          data TEXT, viewed INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0,
          booked INTEGER NOT NULL DEFAULT 0, started INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS quick_recent ON quick_visits(created);
        CREATE TABLE IF NOT EXISTS quick_calls (visit TEXT NOT NULL, visitor TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS quick_budget ON quick_calls(at);
        CREATE INDEX IF NOT EXISTS quick_calls_visit ON quick_calls(visit);
        CREATE TABLE IF NOT EXISTS sales_leads (id TEXT PRIMARY KEY, created INTEGER NOT NULL, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS leads_recent ON sales_leads(created);
        CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts (account TEXT PRIMARY KEY, failures INTEGER NOT NULL, until INTEGER NOT NULL);
      `);
    },
    down() {
      throw new Error("Baseline migration v1 cannot be rolled back.");
    },
  },
  {
    version: 2,
    name: "security_audit_limits_deliveries_referrals_indexes",
    up(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at INTEGER NOT NULL,
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          target TEXT NOT NULL DEFAULT '',
          detail TEXT NOT NULL DEFAULT '',
          ip_hash TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS audit_logs_at ON audit_logs(at DESC);

        CREATE TABLE IF NOT EXISTS rate_limits (
          bucket TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          reset_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS rate_limits_reset ON rate_limits(reset_at);

        CREATE TABLE IF NOT EXISTS site_audit_usage (
          customer TEXT NOT NULL,
          month TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(customer, month)
        );

        CREATE TABLE IF NOT EXISTS referral_events (
          id TEXT PRIMARY KEY,
          brand_id TEXT NOT NULL,
          source_engine TEXT NOT NULL,
          referrer_domain TEXT NOT NULL,
          landing_path TEXT NOT NULL,
          visitor_hash TEXT,
          created_at TEXT NOT NULL,
          at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS referral_brand_at ON referral_events(brand_id, at DESC);

        CREATE TABLE IF NOT EXISTS gateway_deliveries (
          id TEXT PRIMARY KEY,
          idempotency_key TEXT UNIQUE,
          owner TEXT NOT NULL,
          kind TEXT NOT NULL,
          gateway_id TEXT NOT NULL,
          gateway_name TEXT NOT NULL,
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 1,
          http_status INTEGER,
          external_order_id TEXT,
          published_url TEXT,
          message TEXT NOT NULL DEFAULT '',
          response_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS gateway_deliveries_owner_at ON gateway_deliveries(owner, created_at DESC);
        CREATE INDEX IF NOT EXISTS gateway_deliveries_status ON gateway_deliveries(status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS mfa_factors (
          subject TEXT PRIMARY KEY,
          secret_enc TEXT NOT NULL,
          recovery_hashes TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS leads_status_created ON sales_leads(json_extract(data, '$.status'), created DESC);
      `);
    },
    down(sql) {
      sql.exec(`
        DROP INDEX IF EXISTS leads_status_created;
        DROP TABLE IF EXISTS mfa_factors;
        DROP TABLE IF EXISTS gateway_deliveries;
        DROP TABLE IF EXISTS referral_events;
        DROP TABLE IF EXISTS site_audit_usage;
        DROP TABLE IF EXISTS rate_limits;
        DROP TABLE IF EXISTS audit_logs;
      `);
    },
  },
];

export function applyMigrations(sql: DatabaseSync) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);
  const applied = new Set(
    sql
      .prepare("SELECT version FROM schema_migrations")
      .all()
      .map((r) => Number(r.version)),
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    sql.exec("BEGIN IMMEDIATE");
    try {
      migration.up(sql);
      sql
        .prepare("INSERT INTO schema_migrations(version, name, applied_at) VALUES(?,?,?)")
        .run(migration.version, migration.name, Date.now());
      sql.exec("COMMIT");
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  }
}

export function rollbackMigration(sql: DatabaseSync, targetVersion: number) {
  const applied = sql
    .prepare("SELECT version FROM schema_migrations WHERE version > ? ORDER BY version DESC")
    .all(targetVersion)
    .map((r) => Number(r.version));
  for (const version of applied) {
    const migration = MIGRATIONS.find((m) => m.version === version);
    if (!migration) throw new Error(`Unknown migration version ${version}`);
    sql.exec("BEGIN IMMEDIATE");
    try {
      migration.down(sql);
      sql.prepare("DELETE FROM schema_migrations WHERE version=?").run(version);
      sql.exec("COMMIT");
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  }
}

export function migrationStatus(sql: DatabaseSync) {
  const rows = sql
    .prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version")
    .all() as Array<{ version: number; name: string; applied_at: number }>;
  const applied = new Set(rows.map((r) => Number(r.version)));
  return {
    applied: rows,
    pending: MIGRATIONS.filter((m) => !applied.has(m.version)).map((m) => ({
      version: m.version,
      name: m.name,
    })),
  };
}
