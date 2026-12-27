// Anonymous, public pages only. No profile reuse, forms or account APIs.
import { chromium, type Browser } from "playwright";
import { writeFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { creatorSites, pressSites, type Portal, type Listing } from "../../src/data/press";
import { articlePage, publicText } from "../../src/lib/server/pressPage";
import { publicUrl } from "../../src/lib/server/outbound";

const cleanUrl = (href?: string) => {
  if (!href) return;
  try {
    const u = publicUrl(href);
    if (
      u.port ||
      u.pathname === "/" ||
      u.hash ||
      u.search ||
      u.href.length > 220 ||
      /login|signup|register|\/user\//i.test(u.pathname)
    )
      return;
    return u.href;
  } catch {
    return;
  }
};
async function evidence(row: Listing) {
  if (!row.sample && row.detail && ["matrix", "hezi"].includes(row.site)) {
    const raw = await publicText(row.detail).catch(() => "");
    for (const [, url] of raw.matchAll(
      /<a\b[^>]*?href=["'](https?:\/\/[^'"]+)["'][^>]*>\s*(?:查看链接|https?:\/\/)/gi,
    )) {
      if (cleanUrl(url)) {
        row.sample = url;
        break;
      }
    }
  }
  if (!row.sample) return;
  const path = new URL(row.sample).pathname;
  if (
    !/\d/.test(path.split("/").filter(Boolean).at(-1) ?? "") ||
    /(?:^|\/)(?:contact|about|index|category|list|help|search)(?:\.|\/|$)/i.test(path)
  )
    return;
  const raw = await publicText(row.sample).catch(() => "");
  row.readable = !!articlePage(raw);
}
async function listing(browser: Browser, site: Portal, pageNumber = 1) {
  const def = pressSites[site];
  const page = await browser.newPage({ locale: "zh-CN", acceptDownloads: false });
  try {
    const url = new URL(def.catalog);
    if (pageNumber > 1) url.searchParams.set("page", String(pageNumber));
    const res = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 24000 });
    if (!res?.ok() || new URL(page.url()).origin !== new URL(def.catalog).origin) throw Error("目录不可用");
    const selector = site === "kol" ? ".list-item" : site === "jumei" ? ".media-price-row" : "tr";
    await page
      .locator(selector)
      .nth(3)
      .waitFor({ state: "visible", timeout: 12000 })
      .catch(() => {});
    await pause(1800);
    const found = await page.locator(selector).evaluateAll(
      (els, site) =>
        els.flatMap((el) => {
          const cells = Array.from(el.children, (c) => (c as HTMLElement).innerText?.trim() ?? "");
          const links = Array.from(el.querySelectorAll("a"));
          const first = links[0];
          if (!first || !(el as HTMLElement).offsetHeight) return [];
          const raw = (el as HTMLElement).innerText;
          const name =
            site === "kol" || site === "matrix"
              ? first.innerText.trim()
              : cells[0].split(/\n|案例|详情|\(入口\)/)[0].trim();
          const price =
            site === "matrix"
              ? cells[4]?.match(/¥\s*([\d.]+)/)?.[1]
              : site === "hezi"
                ? cells[1]
                : site === "jumei"
                  ? raw.match(/会员价[：:]\s*([\d.]+)/)?.[1]
                  : "";
          const detail = links.find((a) => a.innerText.trim() === "详情") ?? first;
          const sample = links.find((a) => a.innerText.trim() === "案例") ?? first;
          if (!name || name.length > 55 || !/详情|暂不可见|加入购物车|去发布|登录下单/.test(raw)) return [];
          return [{ name, price, detail: detail.href, sample: sample.href }];
        }),
      site,
    );
    const items: Listing[] = [];
    for (const r of found) {
      if (items.some((x) => x.name === r.name)) continue;
      const detail = cleanUrl(r.detail),
        sample = cleanUrl(r.sample);
      const origin = new URL(def.catalog).origin;
      items.push({
        site,
        name: r.name,
        price: Number(r.price) > 0 ? Number(r.price) : undefined,
        detail: detail && new URL(detail).origin === origin ? detail : undefined,
        sample: sample && new URL(sample).origin !== origin ? sample : undefined,
      });
    }
    if (!items.length) throw Error("未提取到公开媒体，保留上次快照");
    return items;
  } finally {
    await page.context().close();
  }
}
async function main() {
  const browser = await chromium.launch();
  const all: Listing[] = [];
  let failed = false;
  try {
    const jobs = Object.entries({ ...creatorSites, ...pressSites });
    async function visit() {
      while (jobs.length) {
        const [id, target] = jobs.shift()!;
        const page = await browser.newPage({ locale: "zh-CN", acceptDownloads: false });
        try {
          const visitPage = () => page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 21000 });
          const response = await visitPage().catch(async (err: Error) => {
            if (err.name !== "TimeoutError") throw err;
            await pause(2500);
            return visitPage();
          });
          await pause(3200);
          const dest = new URL(page.url()),
            txt = await page.locator("body").innerText({ timeout: 3000 });
          const login = /登\s*录|请扫码|输入密码|注册账号/.test(txt);
          const editor = id === "jianshu" && txt.includes("新建文章") && txt.includes("新建文集");
          const ok =
            response?.ok() &&
            dest.protocol === "https:" &&
            dest.hostname.split(".").slice(-2).join(".") ===
              new URL(target.url).hostname.split(".").slice(-2).join(".") &&
            (login || editor);
          console.log(
            id,
            response?.status(),
            dest.origin + dest.pathname,
            editor ? "编辑入口可见" : login ? "登录入口可见" : "需检查",
          );
          if (!ok) failed = true;
        } catch {
          console.log(id, "无法验证");
          failed = true;
        } finally {
          await page.context().close();
        }
      }
    }
    await Promise.all([visit(), visit(), visit()]);
    if (!process.argv.includes("--catalog")) {
      if (failed) process.exitCode = 1;
      return;
    }
    const sites = Object.keys(pressSites) as Portal[];
    async function scan() {
      while (sites.length) {
        const site = sites.shift()!;
        try {
          const rows = await listing(browser, site);
          // Only follow the numbered public catalogue; never query an account API.
          if (site === "matrix") {
            for (let page = 2; page <= 8; page++) {
              const more = await listing(browser, site, page);
              const fresh = more.filter((r) => !rows.some((x) => x.name === r.name));
              if (!fresh.length) break;
              rows.push(...fresh);
            }
          }
          console.log(site, "公开条目", rows.length);
          all.push(...rows);
        } catch (e) {
          console.log(site, String(e).slice(0, 115));
          failed = true;
        }
      }
    }
    await Promise.all([scan(), scan(), scan()]);
  } finally {
    await browser.close();
  }
  const queue = [...all];
  async function check() {
    while (queue.length) {
      const row = queue.shift()!;
      await evidence(row);
      await pause(600);
    }
  }
  await Promise.all([check(), check(), check()]);
  for (const k of Object.keys(pressSites))
    console.log(k, "可读样例", all.filter((m) => m.site === k && m.readable).length);
  if (failed || Object.keys(pressSites).some((k) => !all.some((m) => m.site === k && m.readable))) {
    process.exitCode = 1;
    return;
  }
  all.sort((a, b) => a.site.localeCompare(b.site));
  writeFileSync(
    "src/data/pressSnapshot.json",
    JSON.stringify({ at: new Date().toISOString(), items: all }) + "\n",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
