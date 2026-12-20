import { DatabaseSync } from "node:sqlite";
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import { db, dbFilePath } from "../src/lib/business/database";

loadEnvConfig(process.cwd());

const [cmd, first, second] = process.argv.slice(2);

function verifySqlite(file: string) {
  if (!existsSync(file)) throw new Error(`Backup file not found: ${file}`);
  const checkDb = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = checkDb.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    if (integrity.integrity_check !== "ok") {
      throw new Error(`SQLite integrity check failed: ${integrity.integrity_check}`);
    }
    const tables = checkDb
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'")
      .get() as { n: number };
    const migrations = checkDb
      .prepare("SELECT max(version) AS v FROM schema_migrations")
      .get() as { v: number | null };
    return { ok: true, file, tables: Number(tables.n), schemaVersion: Number(migrations.v ?? 0) };
  } finally {
    checkDb.close();
  }
}

if (cmd === "backup") {
  const outDir = resolve(first || ".flygeo-backups");
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = join(outDir, `flygeo-business-${stamp}.sqlite`);
  const sql = db();
  // SQLite online consistent snapshot without stopping the running server.
  const escaped = target.replace(/'/g, "''");
  sql.exec(`VACUUM INTO '${escaped}'`);
  try {
    chmodSync(target, 0o600);
  } catch {
    /* ignore */
  }
  const verified = verifySqlite(target);
  console.log(JSON.stringify({ action: "backup", ...verified }));
} else if (cmd === "verify" && first) {
  console.log(JSON.stringify({ action: "verify", ...verifySqlite(resolve(first)) }));
} else if (cmd === "restore" && first) {
  const backupFile = resolve(first);
  const destination = resolve(second || dbFilePath());
  const verified = verifySqlite(backupFile);
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  for (const suffix of ["-wal", "-shm"]) {
    rmSync(destination + suffix, { force: true });
  }
  copyFileSync(backupFile, destination);
  try {
    chmodSync(destination, 0o600);
  } catch {
    /* ignore */
  }
  const post = verifySqlite(destination);
  console.log(JSON.stringify({ action: "restore", source: verified.file, destination: post.file, schemaVersion: post.schemaVersion }));
} else {
  console.error("Usage: npx tsx scripts/db-backup.ts [backup <dir> | verify <file> | restore <backupFile> [targetDb]]");
  process.exitCode = 2;
}
