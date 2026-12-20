import { loadEnvConfig } from "@next/env";
import { db } from "../src/lib/business/database";
import { applyMigrations, migrationStatus, rollbackMigration } from "../src/lib/business/schemaMigrations";

loadEnvConfig(process.cwd());

const [cmd, arg] = process.argv.slice(2);
const sql = db();

if (cmd === "status" || !cmd) {
  console.log(JSON.stringify(migrationStatus(sql), null, 2));
} else if (cmd === "up") {
  applyMigrations(sql);
  console.log(JSON.stringify(migrationStatus(sql), null, 2));
} else if (cmd === "down") {
  const target = Number(arg);
  if (!Number.isSafeInteger(target) || target < 1) {
    console.error("Usage: npx tsx scripts/db-migrate.ts down <targetVersion>=1");
    process.exitCode = 2;
  } else {
    rollbackMigration(sql, target);
    console.log(JSON.stringify(migrationStatus(sql), null, 2));
  }
} else {
  console.error("Usage: npx tsx scripts/db-migrate.ts [status|up|down <version>]");
  process.exitCode = 2;
}
