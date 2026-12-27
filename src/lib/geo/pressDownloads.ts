import { strToU8, zipSync } from "fflate";
import { creatorSites, pressSites } from "@/data/press";
import type { GeoArticle } from "@/types/geo";

export function downloadPress(filename: string, bytes: Uint8Array | string) {
  const url = URL.createObjectURL(new Blob([typeof bytes === "string" ? bytes : new Uint8Array(bytes)]));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[\\/:*?"<>|]/g, "-");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function downloadAssistant() {
  const files: Record<string, Uint8Array> = {};
  for (const name of ["popup.html", "popup.js", "fill.js"]) {
    const response = await fetch("/press-assistant/" + name, { redirect: "error" });
    if (!response.ok) throw Error("助手文件读取失败，请刷新重试");
    files[name] = new Uint8Array(await response.arrayBuffer());
  }
  const extras: Record<string, string[]> = {
    zhihu: ["www.zhihu.com"],
    jishi: ["account.meijiejishi.com"],
    rw178: ["www.178rw.com"],
  };
  const targets = Object.fromEntries(
    Object.entries({ ...creatorSites, ...pressSites })
      .filter(([id]) => id !== "rednote" && id !== "douyin")
      .map(([id, { name, url }]) => [id, { name, url, hosts: [new URL(url).hostname, ...(extras[id] ?? [])] }]),
  );
  files["sites.js"] = strToU8("const config=" + JSON.stringify({ origin: location.origin, targets }) + ";");
  files["manifest.json"] = strToU8(
    JSON.stringify({
      manifest_version: 3,
      name: "FlyGEO 发文助手",
      version: "1.0.0",
      permissions: ["activeTab", "scripting", "storage"],
      action: { default_popup: "popup.html" },
    }),
  );
  downloadPress("FlyGEO-发文助手.zip", zipSync(files));
}

export async function notePack(article: GeoArticle, channel = "小红书") {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("浏览器不支持生成图文包");
  await document.fonts.ready;
  function lines(text: string, font: string) {
    ctx!.font = font;
    const out: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
      let line = "";
      for (const ch of raw) {
        if (ctx!.measureText(line + ch).width > 892) {
          out.push(line);
          line = "";
        }
        line += ch;
      }
      out.push(line);
    }
    return out;
  }
  const heading = "bold 76px sans-serif",
    font = "45px sans-serif";
  const title = lines(article.title, heading);
  const body = lines(article.content.replace(/^#{1,4}\s+/gm, ""), font);
  const pages = Math.ceil(body.length / 15);
  if (title.length > 10 || pages > 17) throw Error("稿件过长，请先在稿件工坊拆成短篇再导出，未截断原文。");
  const files: Record<string, Uint8Array> = { "笔记原文.txt": strToU8(article.title + "\n\n" + article.content) };
  for (let i = 0; i <= pages; i++) {
    const dark = i === 0;
    ctx.fillStyle = dark ? "#0c3836" : "#faf7ed";
    ctx.fillRect(0, 0, 1080, 1440);
    ctx.fillStyle = dark ? "#c5f496" : "#116259";
    ctx.fillRect(90, 100, 105, 11);
    ctx.font = "bold 34px sans-serif";
    ctx.fillText("阅读笔记", 90, 190);
    ctx.fillText(String(i + 1).padStart(2, "0") + "  /  " + (pages + 1), 90, 1350);
    ctx.fillStyle = dark ? "#fffbee" : "#142f2f";
    ctx.font = dark ? heading : font;
    const page = dark ? title : body.slice((i - 1) * 15, i * 15);
    page.forEach((line, n) =>
      ctx.fillText(line, 90, dark ? 730 + (n - (title.length - 1) / 2) * 103 : 275 + n * 69),
    );
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error("图片导出失败")))),
    );
    files[String(i + 1).padStart(2, "0") + ".png"] = new Uint8Array(await blob.arrayBuffer());
  }
  downloadPress(channel + "-" + article.title.slice(0, 42) + ".zip", zipSync(files, { level: 0 }));
}
