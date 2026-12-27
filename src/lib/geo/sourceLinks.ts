import type { ProbeResult } from "@/types/geo";

export function sameHttpOrigin(a: string, b: string) {
  try {
    const url = new URL(a);
    return /^https?:$/.test(url.protocol) && url.origin === new URL(b).origin;
  } catch {
    return false;
  }
}

export function safeLink(value: unknown) {
  if (typeof value !== "string") return;
  try {
    const u = new URL(value);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password) return;
    return u;
  } catch { return; }
}

// Model answers often print hostnames without a scheme. Limit these to common public
// suffixes to avoid treating version numbers, file names, or email domains as citations.
const ANSWER_URL = /https?:\/\/[^\s<>"'（）()\[\]【】，。；、！？：]+|(?<![A-Za-z0-9_@./-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:com|cn|net|org|io|ai|gov|edu|app|co|so|tech|dev|cloud|me|tv|info)(?![A-Za-z0-9_-]|\.[A-Za-z0-9])(?:\/[A-Za-z0-9_~%?&#=+./-]*)?/gi;
export function extractUrlsFromText(text: string, linked: string[] = []): string[] {
  // A rendered anchor often prints just the domain. Keep its actual destination,
  // without inventing an extra visit to the homepage from the display label.
  const hosts = new Set(linked.map(url => safeLink(url)?.hostname.replace(/^www\./, "")));
  const urls = new Set<string>();
  for (const match of (text || "").matchAll(ANSWER_URL)) {
    const printed = match[0].replace(/[.,;:!?`*]+$/, "");
    const value = /^https?:\/\//i.test(printed) ? printed : "https://" + printed;
    const url = safeLink(value);
    if (!url || (!printed.includes("/") && hosts.has(url.hostname.replace(/^www\./, "")))) continue;
    urls.add(value);
  }
  return [...urls];
}

export function stripAnswerUrls(text: string) {
  return text.replace(ANSWER_URL, " ");
}

export function restoreProbeLinks(probe: ProbeResult): ProbeResult {
  if (probe.providerMode !== "live") return probe;
  const citations = [...new Set([...(probe.citations || []), ...extractUrlsFromText(probe.answerText, probe.citations)])];
  return { ...probe, citations };
}
