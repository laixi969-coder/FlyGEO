import type { Page } from "playwright";
import type { ConsumerPlatformId } from "../../src/types/geo";
import { sourceCards, type SourceCard } from "../../src/lib/geo/pressReferences";

// Only open an explicit sources toggle after the sole completed turn. No result
// navigation, scraping unrelated recommendations or reading private page state.
export async function referenceCards(page: Page, platform: ConsumerPlatformId, root: string) {
  const cards: SourceCard[] = [];
  const turn = page.locator(root).filter({ visible: true });
  if ((await turn.count()) !== 1) return [];
  const inline = await turn
    .locator(
      '.search-source-placeholder a[href],a[href][data-citation],sup a[href],a[href][class*="citation"],[data-testid*="reference"] a[href],a[href][class*="reference-link"]',
    )
    .filter({ visible: true })
    .evaluateAll((nodes) =>
      nodes.slice(0, 80).flatMap((n) => {
        const a = n as HTMLAnchorElement;
        if (a.host === location.host || (a.search && a.pathname === "/") || a.username || a.password) return [];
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
