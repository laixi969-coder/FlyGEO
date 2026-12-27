// Source cards are stronger than a URL generated in prose. Keep a displayed
// domain without guessing its article path. Never persist query credentials.
export type SourceCard = { host: string; title: string; url?: string };
export function pressHost(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 253 ||
    !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value) ||
    /\.(?:local|internal|localhost|invalid|test|arpa)$/i.test(value)
  )
    return;
  return value.toLowerCase();
}
export function sourcePage(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return;
  try {
    const u = new URL(value);
    if (
      !pressHost(u.hostname) ||
      !/^https?:$/.test(u.protocol) ||
      u.username ||
      u.password ||
      u.port ||
      u.pathname === "/" ||
      /\/(?:login|signin|auth|user|preview|redirect|search)(?:[./]|$)/i.test(u.pathname)
    )
      return;
    return u.origin + u.pathname;
  } catch {
    return;
  }
}
export function sourceCards(input: unknown): SourceCard[] {
  if (!Array.isArray(input) || input.length > 100) return [];
  const cards = new Map<string, SourceCard>();
  for (const c of input) {
    const host = pressHost(c?.host);
    const title = typeof c?.title === "string" ? c.title.trim().replace(/\s+/g, " ") : "";
    const url = sourcePage(c?.url);
    if (
      !host ||
      title.length > 240 ||
      (!url && title.length < 4) ||
      (c.url && (!url || new URL(url).hostname !== host))
    )
      continue;
    const key = url || host + "\n" + title;
    if (!cards.has(key)) cards.set(key, { host, title, ...(url ? { url } : {}) });
  }
  return [...cards.values()];
}

// A displayed title cannot be exchanged for a signed host or an order.
export function parsePublisherTitles(input: unknown) {
  if (input === undefined) return [];
  if (
    !Array.isArray(input) ||
    input.length > 100 ||
    input.some((v) => typeof v !== "string" || v.length < 5 || v.length > 240 || /[\p{C}]/u.test(v))
  )
    return null;
  return [...new Set<string>(input)];
}
