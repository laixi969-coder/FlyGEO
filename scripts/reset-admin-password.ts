import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { loadEnvConfig } from "@next/env";
import { staffEmail } from "@/lib/business/adminIdentity";
import { atomic, changePassword, db, digest, recordAudit, validPassword } from "@/lib/business/database";

// Cross-platform (Linux / Docker / macOS) emergency super-admin password reset CLI.
// Accepts FLYGEO_NEW_ADMIN_PASSWORD env var (for non-interactive container exec) or stdin prompt.
loadEnvConfig(process.cwd());

async function main() {
  let password = process.env.FLYGEO_NEW_ADMIN_PASSWORD || "";
  if (!password) {
    if (!stdin.isTTY) {
      throw new Error("非交互终端请通过环境变量 FLYGEO_NEW_ADMIN_PASSWORD 传入 12–256 位新密码。");
    }
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      const first = await rl.question(`为 ${staffEmail()} 输入新密码（12–256 位）：`);
      const confirm = await rl.question("再次输入新密码确认：");
      if (first !== confirm) throw new Error("两次输入的密码不一致。");
      password = first;
    } finally {
      rl.close();
    }
  }
  if (password.length < 12 || password.length > 256) {
    throw new Error("密码长度需在 12 至 256 位之间。");
  }
  atomic(() => {
    changePassword("staff", password);
    if (!validPassword("staff", password)) throw new Error("密码校验失败，未保存。");
    db().prepare("DELETE FROM attempts").run();
    db().prepare("DELETE FROM workspace_views").run();
    recordAudit(staffEmail(), "CLI 紧急重置超管密码并清除全部会话", "", "staff", "cli");
  });
  console.log(`已重置 ${staffEmail()} 密码，所有历史管理员会话与锁定记录已清除。`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "重置失败");
  process.exitCode = 1;
});
