import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import type { DomesticPlatformId } from "../../src/types/geo";

// Only for the optional macOS interface. The browser still verifies TLS.
const assets: Record<DomesticPlatformId, string[]> = {
  doubao: [
    "doubao.com",
    "byteimg.com",
    "bytedance.com",
    "bytedance.net",
    "bytetos.com",
    "zijieapi.com",
    "bytednsdoc.com",
    "ibytedapm.com",
    "ibytedtos.com",
    "douyin.com",
    "snssdk.com",
    "bytegoofy.com",
    "bytetcc.com",
    "99uri.com",
    "yhgfb-cn-static.com",
    "bytescm.com",
    "volces.com",
  ],
  glm: ["chatglm.cn", "zhipuai.cn", "bigmodel.cn", "z.ai", "zhipuai.com", "zhipu.cn", "myqcloud.com", "qq.com"],
  hunyuan: ["tencent.com", "qq.com", "weixin.com", "gtimg.com", "myqcloud.com", "qpic.cn", "tencent-cloud.com"],
  qwen: [
    "qianwen.com",
    "aliyun.com",
    "alicdn.com",
    "alipay.com",
    "aliyuncs.com",
    "taobao.com",
    "alibaba.com",
    "ynuf.aliapp.org",
    "cdn.sm.cn",
    "qwen.ai",
    "mmstat.com",
  ],
  ernie: ["baidu.com", "bdstatic.com", "baidubce.com", "bcebos.com", "baiducontent.com", "baidustatic.com"],
  kimi: [
    "kimi.com",
    "moonshot.cn",
    "moonshot.ai",
    "kimi.moonshot.cn",
    "kimi.ai",
    "kimi.link",
    "kimi.com.cn",
    "kimi.team",
    "trustdecision.com",
    "apitd.net",
    "126.net",
    "volces.com",
    "geetest.com",
    "baidu.com",
    "alicdn.com",
    "volccdn.com",
  ],
  deepseek: [
    "deepseek.com",
    "deepseek.cn",
    "cloudflare.com",
    "geetest.com",
    "open.weixin.qq.com",
    "res.wx.qq.com",
    "castatic.fengkongcloud.cn",
    "appleid.cdn-apple.com",
    "lf3-data.volccdn.com",
    "fp-it-acc.portal101.cn",
  ],
};

export async function scopedNetwork(id: DomesticPlatformId, device: string) {
  if (!Object.hasOwn(assets, id) || !/^en\d+$/.test(device) || process.platform !== "darwin")
    throw Error("指定网卡仅适用于 macOS 国内入口。");
  const password = randomBytes(24).toString("hex");
  const child = spawn("python3", [join(__dirname, "interface.py"), device], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const close = () => {
    child.stdin.end();
    child.kill();
  };
  const ready = createInterface({ input: child.stdout });
  child.stdin.on("error", () => {});
  child.stdin.write(JSON.stringify({ domains: assets[id], key: password }) + "\n");
  try {
    const port = Number(
      await Promise.race([
        once(ready, "line").then(([value]) => value),
        once(child, "exit").then(() => 0),
        once(child, "error").then(() => 0),
      ]),
    );
    if (!port) throw Error("请检查网卡、DNS 和 Python 3 是否可用。");
    return { proxy: { server: "http://127.0.0.1:" + port, username: "local", password }, close };
  } catch (e) {
    close();
    throw e;
  }
}
