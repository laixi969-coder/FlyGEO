// Run on the business API host, using the same persistent database path.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import { bills, customers, usageSince } from "../src/lib/business/database";
import { runMigration } from "../src/lib/business/migration";
loadEnvConfig(process.cwd());
const [action, file] = process.argv.slice(2);
if (action === "status") {
  const billing = bills(),
    usage = usageSince(0);
  console.log(
    JSON.stringify({
      customers: customers().length,
      billing: billing.length,
      renewals: billing.filter((b) => b.kind === "renewal").length,
      receipts: usage.length,
      calls: usage.reduce((n, r) => n + r.items.length, 0),
    }),
  );
} else if ((action === "verify" || action === "import") && file) {
  console.log(
    JSON.stringify(runMigration(JSON.parse(readFileSync(resolve(file), "utf8")), action === "import")),
  );
} else {
  console.error("Use status, verify <export.json> or import <export.json>");
  process.exitCode = 2;
}
