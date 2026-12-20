import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { staffEmail } from "@/lib/business/adminIdentity";
import { atomic, changePassword, db, digest, validPassword } from "@/lib/business/database";

// This utility runs on the database owner's Mac. No reset route is exposed over HTTP.
const file = resolve(__dirname, "../.flygeo-business/workspace.sqlite");
if (process.platform !== "darwin" || !existsSync(file) ||
    (process.env.FLYGEO_BUSINESS_DB && resolve(process.env.FLYGEO_BUSINESS_DB) !== file)) {
  throw new Error("此工具仅用于 macOS 上现有的本地默认业务库。");
}
process.env.FLYGEO_BUSINESS_DB = file;

function dialog(message: string, button: string, hidden = true): string | null {
  // Read the result only through a private pipe. Never log the subprocess output.
  const result = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", `
    const app = Application.currentApplication();
    app.includeStandardAdditions = true;
    const options = { withTitle: "FlyGEO · 本机超级管理员", buttons: ["取消", ${JSON.stringify(button)}],
      cancelButton: "取消", defaultButton: ${JSON.stringify(button)} };
    if (${hidden}) { options.defaultAnswer = ""; options.hiddenAnswer = true; }
    function ask() {
      try { return app.displayDialog(${JSON.stringify(message)} , options).textReturned || ""; }
      catch (e) { if (e.errorNumber === -128) return null; throw e; }
    }
    JSON.stringify(ask());
  `], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status === 0) {
    try {
      const value = JSON.parse(result.stdout);
      if (value === null || typeof value === "string") return value;
    } catch { /* Never expose the raw answer in a parsing error. */ }
  }
  throw new Error("无法读取本机密码窗口。");
}

function reset() {
  const email = staffEmail();
  const prompt = `为 ${email} 设置新密码（12 至 256 位）。保存后所有管理员会话将退出。`;
  let message = prompt;
  while (true) {
    const password = dialog(message, "下一步");
    if (password === null) return;
    if (password.length < 12 || password.length > 256) {
      message = "密码长度不符合要求。\n" + prompt;
      continue;
    }
    const confirm = dialog(`请再次输入 ${email} 的新密码。`, "保存密码");
    if (confirm === null) return;
    if (password !== confirm) {
      message = "两次输入不一致，请重新设置。\n" + prompt;
      continue;
    }
    atomic(() => {
      changePassword("staff", password);
      if (!validPassword("staff", password)) throw new Error("验证失败，未保存密码。");
      db().prepare("DELETE FROM attempts WHERE account = ?").run(digest("staff/staff"));
    });
    console.log("已保存并验证本机超级管理员密码。");
    dialog("密码已重置。请返回 FlyGEO 运营后台，用新密码登录。", "完成", false);
    return;
  }
}
reset();
