// Create development credentials only on the local machine. Never replace existing configuration.
const { randomBytes } = require("node:crypto");
const { existsSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const root = resolve(__dirname, "..");
const files = [resolve(root, ".env.local"), resolve(root, "apps/admin/.env.local")];
const origin = new URL(process.argv[2] || "http://127.0.0.1:3000");
if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
  throw new Error("This helper configures local development only.");
if (files.some(existsSync))
  throw new Error(
    "Existing .env.local found. Set the business variables in the existing files as described in README.",
  );
const bridge = randomBytes(32).toString("hex");
writeFileSync(
  files[0],
  `FLYGEO_ADMIN_PASSWORD=${randomBytes(24).toString("base64url")}\nFLYGEO_ADMIN_BRIDGE_KEY=${bridge}\n`,
  { mode: 0o600, flag: "wx" },
);
writeFileSync(files[1], `FLYGEO_BUSINESS_ORIGIN=${origin.origin}\nFLYGEO_ADMIN_BRIDGE_KEY=${bridge}\n`, {
  mode: 0o600,
  flag: "wx",
});
console.log("Local staff bootstrap password is in .env.local (FLYGEO_ADMIN_PASSWORD).");
