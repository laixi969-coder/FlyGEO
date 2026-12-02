// Only the launcher that binds the listening socket may enable local passwordless access.
const cli = require.resolve("next/dist/bin/next");
const [mode, ...args] = process.argv.slice(2);
const separator = args.includes("--") ? args.indexOf("--") : args.length;
const options = args.slice(0, separator);
const { values } = require("node:util").parseArgs({ args: options, strict: false, allowPositionals: true,
  options: { hostname: { type: "string", short: "H" } } });
const host = values.hostname || process.env.FLYGEO_BIND_HOST || "127.0.0.1";
process.env.FLYGEO_LOOPBACK_ONLY = host === "127.0.0.1" || host === "::1" ? "1" : "0";
process.argv = [process.execPath, cli, mode, "--port", "3000", ...options, "--hostname", host, ...args.slice(separator)];
require(cli);
