import { referenceCards, publisherTitles } from "./references";
import type { Page } from "playwright";
import type { ConsumerPlatformId } from "../../src/types/geo";
import {
  consumerPlatforms,
  modeOnly,
  officialConversation,
  unavailableReply,
  validConsumerAnswer,
} from "../../src/lib/geo/consumerEvidence";
import type { WebObservation } from "../../src/lib/geo/webObservations";
import { ask, gate, onSite, visit, verificationVisible, challengeRoute } from "./browser";

type Target = (typeof consumerPlatforms)[number];
export type Outcome =
  | {
      status: "collected";
      observation: WebObservation & { sentAt: string };
      http?: number;
    }
  | {
      status:
        | Exclude<Awaited<ReturnType<typeof visit>>["status"], "ready">
        | Exclude<Awaited<ReturnType<typeof ask>>, "sent">
        | "review"
        | "timeout"
        | "pending"
        | "browser"
        | "profile_missing";
      http?: number;
      observation?: never;
    };
type Reader = { answer: string; done: string; exclude?: string; mode?: string; turn?: string };
const readers: Record<ConsumerPlatformId, Reader> = {
  ernie: {
    turn: ".conversation-flow-answer-container",
    answer: ".conversation-flow-answer-container .ai-entry-block.ai-markdown",
    done: '[data-testid="wise-interact-tts"]',
    mode: '[data-testid="chat-mode-selector"]',
  },
  glm: {
    turn: ".assistant-message-item",
    answer: ".assistant-message-item .part-bubble .markdown-body",
    done: ".assistant-message-item .message-toolbar__btn",
    mode: ".think-mode-button",
  },
  qwen: {
    turn: ".answer-common-card",
    answer: ".answer-common-card .qk-markdown",
    done: ".answer-common-card .qk-markdown-complete",
    exclude: ".card,button,[role=button],.qk-md-has-multi-modal",
  },
  doubao: {
    answer: '[data-testid="receive_message"] [class*="markdown-body"]',
    done: '[data-testid="message_action_copy"]',
    mode: '[data-testid="chat_input_action_model"]',
  },
  hunyuan: {
    turn: ".agent-chat__bubble--ai",
    answer: ".agent-chat__bubble--ai .hyc-content-md",
    done: '.agent-chat__bubble--ai [class*="copy"]',
  },
  kimi: {
    turn: ".segment-assistant",
    answer: ".segment-assistant .markdown",
    done: ".segment-assistant .segment-assistant-actions",
  },
  deepseek: { answer: ".ds-message .ds-markdown", done: ".ds-message + div .ds-icon-button" },
  openai: {
    answer: '[data-message-author-role="assistant"] .markdown',
    done: '[data-testid="copy-turn-action-button"]',
  },
  gemini: {
    turn: "model-response",
    answer: "model-response message-content .markdown",
    done: 'model-response [data-test-id="copy-button"],model-response button[aria-label*="复制"]',
  },
  claude: { answer: '[data-is-streaming="false"] .font-claude-response', done: '[data-testid="action-bar-copy"]' },
  perplexity: {
    answer: '[data-testid="answer"] .prose',
    done: 'button[aria-label="复制"],button[aria-label="Copy"]',
  },
  grok: { answer: ".response-content-markdown", done: '[data-testid="copy-button"]' },
};

const generating =
  '[data-testid="stop-button"],button[aria-label*="停止生成"],button[aria-label*="停止回答"],button[aria-label*="Stop generating"]';
export async function readTurn(page: Page, target: Target, question: string, initial: string) {
  if (challengeRoute(page.url())) return { blocked: "verification" as const };
  if (!onSite(page.url(), target)) return { blocked: "redirect" as const };
  if (await verificationVisible(page)) return { blocked: "verification" as const };
  const body = await page.locator("body").innerText({ timeout: 3000 });
  if (challengeRoute(page.url())) return { blocked: "verification" as const };
  if (!onSite(page.url(), target)) return { blocked: "redirect" as const };
  const sourceUrl = officialConversation(target.id, page.url());
  const visible = (selector: string) => page.locator(selector).filter({ visible: true });
  const { answer, done, exclude, mode, turn } = readers[target.id];
  const blocks = visible(answer);
  // Keep genuine login/limit notices inside a reply, but don't let an
  // explanation of such notices masquerade as an invitation to resubmit.
  let chrome = body;
  for (const text of await blocks.allInnerTexts()) {
    if (text.trim() && !unavailableReply(text)) chrome = chrome.replace(text, "");
  }
  const blocked = gate(chrome, question);
  if (blocked) return { blocked };
  if (
    !sourceUrl ||
    sourceUrl === initial ||
    !body.replace(/[\u00a0\u202f]/g, " ").includes(question) ||
    !(await visible(done).count()) ||
    (await visible(generating).count())
  )
    return {};
  if (!(await blocks.count())) return {};
  const result = await blocks.evaluateAll(
    (nodes, { question, exclude, turn, done }) => {
      // Follow the latest rendered prompt. Never trust a draft, history entry or
      // a search result shown in the assistant's own reasoning section.
      const roots = nodes.filter(
        (node) =>
          !nodes.some((other) => node !== other && other.contains(node)) && !(exclude && node.closest(exclude)),
      );
      if (!roots.length) return "";
      const first = turn ? roots[0].closest(turn) : roots[0];
      if (!first || roots.some((root) => !first.contains(root))) return "";
      // Some sites render controls immediately after the response. Only a
      // single visible turn is safe there. Never trust an earlier copy button.
      if (
        turn &&
        [...document.querySelectorAll(turn)].filter(
          (el) => el.getClientRects().length && getComputedStyle(el).visibility === "visible",
        ).length !== 1
      )
        return "";
      const completed = [...document.querySelectorAll(done)].some(
        (el) =>
          el.getClientRects().length &&
          getComputedStyle(el).visibility === "visible" &&
          (first.contains(el) ||
            ((!turn || turn === ".conversation-flow-answer-container") &&
              !!(first.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))),
      );
      if (!completed) return "";
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let matched = false;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!(n.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
        const element = n.parentElement;
        if (
          !element ||
          !element.getClientRects().length ||
          element.closest("textarea,[contenteditable],nav,aside,script,style")
        )
          continue;
        const text = element.innerText?.replace(/[\u00a0\u202f]/g, " ").trim();
        if (text === question) matched = true;
        else if (text && /[？?]$/.test(text)) matched = false;
      }
      if (!matched) return "";
      const result: string[] = [];
      for (const node of roots) {
        let text = (node as HTMLElement).innerText;
        if (exclude) {
          // Only remove the text of rendered accessory cards, in reverse DOM
          // order. Leave the page itself untouched and keep the original lines.
          const cards = [...node.querySelectorAll<HTMLElement>(exclude)].filter(
            (el) => el.getClientRects().length && !el.parentElement?.closest(exclude),
          );
          let end = text.length;
          for (const card of cards.reverse()) {
            const label = card.innerText.trim();
            if (!label) continue;
            const index = text.lastIndexOf(label, end - label.length);
            if (index < 0 || text.indexOf(label) !== index || text.lastIndexOf(label) !== index) return "";
            text = text.slice(0, index) + text.slice(index + label.length);
            end = index;
          }
        }
        if (text.trim()) result.push(text.trim());
      }
      const links = new Set<string>();
      for (const node of roots) for (const a of node.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        if (!a.getClientRects().length || getComputedStyle(a).visibility !== "visible" || (exclude && a.closest(exclude))) continue;
        if (!/^https?:$/.test(a.protocol) || a.username || a.password || !a.hostname || a.hostname === location.hostname) continue;
        // Visible outbound links are leads only. Drop query strings and fragments, which may carry identifiers.
        if (links.size < 200) links.add(a.origin + a.pathname);
      }
      return { text: result.join("\n\n"), links: [...links] };
    },
    { question, exclude, turn, done },
  );
  if (!result || result.text.length < 30 || !validConsumerAnswer(question, result.text)) return {};
  const label = mode ? (await visible(mode).allInnerTexts()).join("\n").trim() : "";
  const displayed =
    target.id === "glm"
      ? label.match(/^GLM[-.\w]+/)?.[0]
      : target.id === "qwen"
        ? body.match(/^Qwen-[\w\u4e00-\u9fa5-]{1,32}$/m)?.[0]
        : undefined;
  const model = modeOnly(displayed) ? undefined : displayed;
  const modeLabel = (target.id === "qwen" ? displayed?.slice(5) : label.split("\n").at(-1)) || "未记录";
  if (officialConversation(target.id, page.url()) !== sourceUrl) return {};
  return { response: { sourceUrl, answer: result.text, ...(result.links.length ? { citations: result.links } : {}), model, mode: modeLabel.slice(0, 100) } };
}

export async function collect(
  page: Page,
  target: Target,
  question: string,
  persistent: boolean,
  mark: (when: string) => void,
): Promise<Outcome> {
  const { http, status } = await visit(page, target);
  if (status !== "ready") return { http, status };
  const initial = officialConversation(target.id, page.url());
  if (await page.locator(readers[target.id].answer).filter({ visible: true }).count())
    return { http, status: "busy" };
  let sentAt = "";
  let denied: number | undefined;
  // A site can clear its editor without showing an error after a failed POST.
  // Observe only status codes, never the request body, headers or credentials.
  page.on("response", (res) => {
    if (!sentAt || !onSite(res.url(), target) || res.request().method() !== "POST") return;
    if ([401, 403, 429].includes(res.status())) denied = res.status();
  });
  const state = await ask(page, target, question, () => {
    sentAt = new Date().toISOString();
    return mark(sentAt);
  });
  if (state !== "sent") return { http, status: state };
  const started = Date.now();
  let previous = "",
    stableSince = started;
  while (Date.now() - started < 120000) {
    await page.waitForTimeout(Date.now() - started < 4000 ? 350 : 1200);
    const turn = await readTurn(page, target, question, initial).catch((err: Error) => {
      if (/execution context was destroyed|frame was detached/i.test(err.message)) return {};
      throw err;
    });
    if ("blocked" in turn && turn.blocked) return { http, status: turn.blocked };
    const response = "response" in turn ? turn.response : undefined;
    const signature = JSON.stringify(response || null);
    if (previous !== signature) {
      previous = signature;
      stableSince = Date.now();
    }
    if (response && Date.now() - stableSince >= 5000) {
      const reader = readers[target.id];
      const references = await referenceCards(page, target.id, reader.turn ?? reader.answer).catch(() => []);
      const titles = await publisherTitles(page, target.id, reader.turn ?? reader.answer).catch(() => []);
      if (officialConversation(target.id, page.url()) !== response.sourceUrl || await verificationVisible(page))
        return { http, status: "review" };
      return {
        http,
        status: "collected",
        observation: {
          platform: target.id,
          question,
          channel: "official_web",
          ...response,
          ...(references.length ? { references } : {}),
          ...(titles.length ? { publisherTitles: titles } : {}),
          device: "desktop",
          region: "未核实",
          session: persistent ? "unknown" : "guest",
          sentAt,
          observedAt: new Date().toISOString(),
        },
      };
    }
    if (new URL(page.url()).searchParams.has("from_logout")) return { http, status: "login" };
    if (Date.now() - started > 25000 && !officialConversation(target.id, page.url())) {
      if (denied)
        return { http: denied, status: denied === 401 ? "login" : denied === 429 ? "limited" : "restricted" };
      return { http, status: "review" };
    }
  }
  return { http, status: "timeout" };
}
