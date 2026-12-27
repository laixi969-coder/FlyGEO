import type { Page } from "playwright";
import type { ConsumerPlatformId } from "../../src/types/geo";
import { sourceCards, type SourceCard } from "../../src/lib/geo/pressReferences";

// Only open an explicit sources toggle after the sole completed turn. No result
// navigation, scraping unrelated recommendations or reading private page state.
export async function referenceCards(page: Page, platform: ConsumerPlatformId, root: string) {
  const cards: SourceCard[] = [];
  const container =
    platform === "doubao"
      ? '[data-testid="receive_message"]'
      : platform === "deepseek"
        ? ".ds-message:has(.ds-markdown)"
        : root;
  const turn = page.locator(container).filter({ visible: true });
  if ((await turn.count()) !== 1) return [];
  // A labelled, controlled panel can be rendered outside the message. Only
  // trust the panel referenced by this turn, never an arbitrary page sidebar.
  const disclosure = turn
    .getByRole("button", {
      name: /^(?:参考来源|参考资料|引用来源|查看来源|来源|引用)(?:\s*[（(]?\d+[）)]?\s*(?:条|篇|个)?)?$|^\d+\s*(?:条|篇|个)\s*(?:来源|参考资料)$/,
    })
    .and(page.locator("button[aria-controls]:not([disabled])"));
  let links = turn.locator(
    '.search-source-placeholder a[href],a[href][data-citation],sup a[href],a[href][class*="citation"],[data-testid*="reference"] a[href],a[href][class*="reference-link"],[aria-label="参考来源"] a[href],[aria-label="引用来源"] a[href],a[href][data-testid*="citation"]',
  );
  if (
    (await disclosure.count()) === 1 &&
    (await disclosure.evaluate((e) => !e.closest("form,a,nav,aside,[contenteditable=true]")))
  ) {
    const id = await disclosure.getAttribute("aria-controls");
    if (id && /^[\w-]{1,100}$/.test(id)) {
      const panel = page.locator('[id="' + id + '"]');
      if ((await disclosure.getAttribute("aria-expanded")) === "false") {
        await disclosure.click({ timeout: 1600 }).catch(() => {});
        await panel.waitFor({ state: "visible", timeout: 1600 }).catch(() => {});
      }
      if (
        (await panel.count()) === 1 &&
        (await panel.isVisible()) &&
        (await disclosure.getAttribute("aria-expanded")) === "true"
      ) {
        links = links.or(panel.locator("a[href]"));
      }
    }
  }
  const inline = await links.filter({ visible: true }).evaluateAll((nodes) =>
    nodes.slice(0, 80).flatMap((n) => {
      const a = n as HTMLAnchorElement;
      if (
        a.host === location.host ||
        a.closest("nav,form,[contenteditable=true]") ||
        !/^https?:$/.test(a.protocol) ||
        a.pathname === "/" ||
        a.username ||
        a.password
      )
        return [];
      return [{ host: a.hostname, title: a.innerText.trim().slice(0, 240), url: a.origin + a.pathname }];
    }),
  );
  cards.push(...inline);
  if (platform === "qwen" || platform === "ernie") {
    const trigger = page
      .getByText(platform === "qwen" ? /^\s*\d+\s*篇来源\s*$/ : /^\s*搜索全网\s*\d+\s*篇资料\s*$/)
      .filter({ visible: true });
    if (
      (await trigger.count()) === 1 &&
      (await trigger.evaluate(
        (e) => !e.closest("a,form,textarea,[contenteditable=true],.qk-markdown,.ai-markdown,aside,nav"),
      ))
    ) {
      const items = page
        .locator(
          platform === "qwen"
            ? '[class*="deep-think-source"] [class*="source-item-"]'
            : '[class*="thinking-steps"] [class*="source-item"],[class*="thinking-steps"] a[href]',
        )
        .filter({ visible: true });
      if (!(await items.count())) {
        await trigger.click({ timeout: 1800 }).catch(() => {});
        await items
          .first()
          .waitFor({ state: "visible", timeout: 2000 })
          .catch(() => {});
      }
      const visible = await items.evaluateAll((elements) =>
        elements.slice(0, 80).flatMap((el) => {
          const a = el.matches("a[href]")
            ? (el as HTMLAnchorElement)
            : el.querySelector<HTMLAnchorElement>("a[href]");
          const lines = (el as HTMLElement).innerText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean);
          const host = lines.find((s) => /^(?:[\w-]+\.)+[a-z]{2,}$/i.test(s)) || a?.hostname;
          if (!host || host === location.hostname) return [];
          const title = lines
            .filter((s) => s !== host)
            .join(" ")
            .replace(/^\d{1,2}(?=[^\d])/, "")
            .trim()
            .slice(0, 240);
          return [
            {
              host,
              title,
              ...(a && a.hostname === host && !a.username && !a.password ? { url: a.origin + a.pathname } : {}),
            },
          ];
        }),
      );
      cards.push(...visible);
    }
  }
  return sourceCards(cards.slice(0, 100));
}
