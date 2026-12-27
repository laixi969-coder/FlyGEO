import { chromium, type Page, type BrowserContext } from "playwright";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { consumerPlatforms, DOMESTIC_PLATFORMS } from "../../src/lib/geo/consumerEvidence";
import type { ConsumerPlatformId } from "../../src/types/geo";
import { scopedNetwork } from "./network";

type Target = (typeof consumerPlatforms)[number];
const editors: Record<ConsumerPlatformId, string> = {
  doubao: '[data-testid="chat_input_input"] .ProseMirror[contenteditable=true]',
  glm: 'textarea.el-textarea__inner,textarea[placeholder*="提问"]',
  hunyuan: ".ql-editor[contenteditable=true]",
  qwen: "[contenteditable=true][role=textbox],div[contenteditable=true]",
  ernie: "#chat-textarea",
  kimi: ".chat-input-editor[contenteditable=true]",
  deepseek: "textarea",
  grok: "textarea,div[contenteditable=true][role=textbox]",
  perplexity: ".composer-editable[contenteditable=true],#ask-input",
  claude: "div[contenteditable=true][role=textbox],.ProseMirror[contenteditable=true]",
  openai: "#mobile-composer-prompt,#prompt-textarea",
  gemini:
    'rich-textarea [contenteditable=true],.ql-editor.textarea[contenteditable=true],[aria-label*="Gemini"][contenteditable=true]',
};

function profileDir(target: Target) {
  return join(homedir(), ".flygeo", "consumer", target.id);
}
export function hasProfile(target: Target) {
  return existsSync(profileDir(target));
}

export async function isolatedBrowser(
  target: Target,
  device?: string,
  profileMode: "guest" | "login" | "profile" = "guest",
) {
  const domestic = DOMESTIC_PLATFORMS.find((p) => p.id === target.id);
  const net = device && domestic ? await scopedNetwork(domestic.id, device) : undefined;
  const profile = profileDir(target);
  const persistent = profileMode !== "guest";
  const login = profileMode === "login";
  if (persistent && !login && !existsSync(profile)) {
    net?.close();
    throw Error("请在采样专用窗口中登录该平台。");
  }
  const config = { headless: !login, proxy: net?.proxy, executablePath: process.env.CHROMIUM_PATH };
  const locale = { locale: "zh-CN", viewport: { width: 1280, height: 850 } };
  try {
    let context: BrowserContext;
    if (persistent) {
      mkdirSync(profile, { recursive: true, mode: 0o700 });
      context = await chromium.launchPersistentContext(profile, {
        ...config,
        ...locale,
        ...(config.executablePath ? {} : { channel: "chrome" }),
      });
    } else {
      const browser = await chromium.launch(config);
      context = await browser.newContext(locale);
    }
    return {
      context,
      persistent,
      async close() {
        try {
          await (context.browser() ?? context).close();
        } finally {
          net?.close();
        }
      },
    };
  } catch {
    net?.close();
    throw Error("未能打开采样专用浏览器。请先安装 Playwright Chromium，或关闭同一平台的采样窗口。");
  }
}

// Only open the public sign-in panel. Never touch a sign-in form, consent
// checkbox, verification control, or anything in a third-party frame.
async function showSignIn(page: Page, target: Target) {
  if (!["glm", "kimi", "qwen", "doubao", "ernie"].includes(target.id)) return;
  const entry = page
    .getByText(target.id === "ernie" ? "请登录" : "登录", { exact: true })
    .filter({ visible: true })
    .first();
  await entry.waitFor({ timeout: 10000 });
  if (!onSite(page.url(), target) || (await verificationVisible(page))) return;
  if (target.id === "doubao") {
    const promo = page.getByRole("dialog").filter({ hasText: /下载电脑版|立即下载/ });
    await promo
      .getByRole("button", { name: "关闭", exact: true })
      .click({ timeout: 3200 })
      .catch(() => {});
  }
  const panel = page.locator(
    "form input:visible,[role=dialog]:visible,input[type=tel]:visible,input[type=password]:visible",
  );
  if ((await panel.count()) || !onSite(page.url(), target) || (await verificationVisible(page))) return;
  if (await entry.evaluate((e) => !!e.closest("form,[role=dialog],[type=submit]"))) return;
  await entry.click({ timeout: 3500 });
}

export async function loginWindow(target: Target, device?: string) {
  const browser = await isolatedBrowser(target, device, "login");
  try {
    const page = browser.context.pages()[0] || (await browser.context.newPage());
    // On macOS closing the last window can leave the browser process alive.
    const closed = page.waitForEvent("close", { timeout: 0 });
    const response = await page
      .goto(target.home, { waitUntil: "domcontentloaded", timeout: 30000 })
      .catch(() => undefined);
    if (!response?.ok()) console.error(target.name, "请检查窗口中的网络提示。");
    else {
      await page.bringToFront().catch(() => {});
      await showSignIn(page, target).catch(() => {});
      console.log(target.name, "请在官网自行登录或验证，完成后关闭此窗口。");
    }
    await closed;
    return !!response?.ok();
  } finally {
    await browser.close();
  }
}

// Probe the editor without sending anything. Never treat a directory or an
// HTTP 200 as proof of login. A server-side gate still stops the first send.
async function usableProfile(site: Target, device?: string) {
  if (!hasProfile(site)) return false;
  const b = await isolatedBrowser(site, device, "profile");
  try {
    const page = await b.context.newPage();
    if ((await visit(page, site)).status !== "ready") return false;
    await page.waitForTimeout(1800);
    const login = page
      .getByText(
        /^(?:登录|立即登录|请登录|未登录|登 录|登录同步历史对话|扫码登录|登录以同步历史会话|注册\/登录|微信登录|手机号登录)$/,
      )
      .filter({ visible: true });
    return onSite(page.url(), site) && !(await verificationVisible(page)) && !(await login.count());
  } finally {
    await b.close();
  }
}

// One QR window at a time. A ready profile needn't queue behind anyone else.
export function loginQueue(device?: string) {
  let previous = Promise.resolve();
  return async (site: Target, status?: string) => {
    if (
      status !== "verification" &&
      status !== "limited" &&
      (await usableProfile(site, device).catch(() => false))
    )
      return true;
    const next = previous.then(() => loginWindow(site, device));
    previous = next.then(
      () => {},
      () => {},
    );
    return next;
  };
}

export function onSite(url: string, target: Target) {
  const u = new URL(url);
  return u.protocol === "https:" && !u.port && !u.username && !u.password && target.hosts.includes(u.hostname);
}
export function editor(page: Page, platform: ConsumerPlatformId) {
  return page.locator(editors[platform]).filter({ visible: true });
}

export function challengeRoute(url: string) {
  return /\/(captcha|verify|challenge)(?:[./_-]|$)/i.test(new URL(url).pathname);
}

export async function verificationVisible(page: Page) {
  if (challengeRoute(page.url())) return true;
  const challenge = page.locator(
    'iframe[src*="captcha" i],iframe[title*="验证"],iframe[src*="challenges.cloudflare.com"],#baxia-dialog-content,#nocaptcha,.geetest_panel',
  );
  return (await challenge.filter({ visible: true }).count()) > 0;
}

// Only UI messages can block a turn. The user's question and the answer can
// themselves discuss sign-in or network problems.
export function gate(
  text: string,
  question?: string,
): "login" | "limited" | "payment" | "network" | "verification" | undefined {
  if (question) text = text.replace(/[\u00a0\u202f]/g, " ").replaceAll(question, "");
  if (
    /验证码登录|扫码登录|微信登录|扫描二维码登录|手机号码登录|请先登录|请登录后|登录后[方才再可]|手机号登录|短信验证码|注册并重复您的请求|注册以继续|需要登录|登录或注册|登入以繼續|log in to continue|sign (?:up|in) to continue|register and repeat your request/i.test(
      text,
    )
  )
    return "login";
  if (
    /验证您是人类|请完成安全验证|请完成验证|滑动滑块|人机验证|拖动滑块|拖动.{0,8}滑块|滑块完成验证|verify (?:that )?you are human|just a moment\.\.\.|security verification/i.test(
      text,
    )
  )
    return "verification";
  if (
    /余额不足|购买后继续|充值后继续|请先充值|付费后(继续|使用)|本次(?:对话|提问|回答)将(?:扣除|消耗)|确认(?:支付|购买|扣费)|免费(?:次数|额度)(?:已用完|不足)/.test(
      text,
    )
  )
    return "payment";
  if (/访问频繁|请求频繁|操作频繁|达到.{0,6}上限|超出.{0,8}额度|rate limit|too many requests/i.test(text))
    return "limited";
  if (
    /网络不给力|稍后重试|请求异常|网络异常|网络错误|连接失败|消息发送失败|出了点问题|something went wrong/i.test(
      text,
    )
  )
    return "network";
}
export async function visit(page: Page, target: Target) {
  const response = await page
    .goto(target.home, { waitUntil: "domcontentloaded", timeout: 30000 })
    .catch(() => undefined);
  if (!response) return { http: undefined, status: "network" as const };
  const http = response.status();
  if (challengeRoute(page.url())) return { http, status: "verification" as const };
  if (!onSite(page.url(), target)) return { http, status: "redirect" as const };
  if (http === 429) return { http, status: "limited" as const };
  if (http === 401 || http === 403) return { http, status: "restricted" as const };
  if (http !== 200) return { http, status: "network" as const };
  const field = editor(page, target.id);
  await field
    .first()
    .waitFor({ timeout: 14000 })
    .catch(() => {});
  // These sites replace the initial static field during hydration.
  if (["doubao", "perplexity", "qwen", "grok"].includes(target.id)) {
    await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
    if (target.id === "doubao") {
      const promo = page.getByRole("dialog").filter({ hasText: /下载电脑版|立即下载/ });
      if (
        await promo.waitFor({ timeout: 4500 }).then(
          () => true,
          () => false,
        )
      ) {
        await promo
          .getByRole("button", { name: "关闭", exact: true })
          .click({ timeout: 2500 })
          .catch(() => {});
        if (await promo.isVisible()) await promo.waitFor({ state: "hidden", timeout: 2500 }).catch(() => {});
        if (await promo.isVisible()) return { http, status: "overlay" as const };
      }
    }
    if (target.id === "perplexity")
      await page
        .getByRole("button", { name: /^(仅必要项|Only necessary|Necessary only)$/i })
        .click({ timeout: 2400 })
        .catch(() => {});
  }
  if (!onSite(page.url(), target)) return { http, status: "redirect" as const };
  if (await verificationVisible(page)) return { http, status: "verification" as const };
  const body = await page.locator("body").innerText();
  if (
    (target.id === "hunyuan" && body.includes("未登录")) ||
    (target.id === "kimi" && body.includes("登录以同步历史会话")) ||
    (target.id === "deepseek" && new URL(page.url()).pathname.startsWith("/sign_in"))
  )
    return { http, status: "login" as const };
  const blocked = gate(body.slice(-2000));
  if (blocked) return { http, status: blocked } as const;
  if ((await field.count()) !== 1 || !(await field.isEditable())) return { http, status: "no_input" as const };
  return { http, status: "ready" as const };
}

// Caller records a durable dispatch mark immediately before the only submission.
export async function ask(page: Page, target: Target, question: string, onDispatch: () => void) {
  const field = editor(page, target.id);
  const read = async () =>
    field.evaluate((el) => {
      if (el instanceof HTMLTextAreaElement) return el.value;
      if (el.hasAttribute("data-slate-editor"))
        return Array.from(el.querySelectorAll("[data-slate-string]"))
          .map((n) => n.textContent)
          .join("");
      return (el as HTMLElement).innerText;
    });
  const clean = (s: string) => s.replace(/[\u200b\ufeff]/g, "").trim();
  if (!onSite(page.url(), target) || clean(await read())) return "busy";
  if ((await field.getAttribute("contenteditable")) === "true") {
    await field.click({ timeout: 4500 });
    await page.keyboard.insertText(question);
  } else await field.fill(question, { timeout: 5500 });
  if (!onSite(page.url(), target) || clean(await read()) !== question) return "unconfirmed";
  if (await verificationVisible(page)) return "verification";
  const block = gate(await page.locator("body").innerText(), question);
  if (block) return block;
  const submitters: Partial<Record<ConsumerPlatformId, string>> = {
    doubao: '[data-testid="chat_input_send_button"]',
    grok: '[data-testid="chat-submit"]',
    qwen: 'button[aria-label="发送消息"]',
    perplexity: 'button[aria-label="提交"],button[aria-label="Submit"]',
  };
  // The rich editor may insert a newline on Enter, leaving the whole draft unsent.
  if (
    target.id === "gemini" &&
    (await page.locator("rich-textarea .ql-editor, [aria-label*='Gemini'][contenteditable=true]").count())
  )
    submitters.gemini = 'button[aria-label="发送"],button[aria-label="Send"],button[aria-label="Submit"]';
  const selector = submitters[target.id];
  const button = selector && page.locator(selector).filter({ visible: true });
  if (button) await button.click({ trial: true, timeout: 4500 });
  if (!onSite(page.url(), target) || clean(await read()) !== question) return "unconfirmed";
  if (await verificationVisible(page)) return "verification";
  const warning = gate(await page.locator("body").innerText(), question);
  if (warning) return warning;
  await onDispatch();
  if (button) await button.click({ timeout: 4500 });
  else await field.press("Enter", { timeout: 4500 });
  return "sent";
}
