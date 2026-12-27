import { outboundFetch } from "./outbound";

export async function publicText(url: string) {
  const response = await outboundFetch(url, {
    publishing: true,
    auditPage: true,
    redirect: "manual",
    signal: AbortSignal.timeout(8500),
  });
  if (
    /noindex|nosnippet|\bnone\b/i.test(response.headers.get("x-robots-tag") || "") ||
    !response.ok ||
    !response.headers.get("content-type")?.includes("text/html")
  )
    return "";
  const bytes = await response.arrayBuffer();
  const decoder = /charset=['"]?gb/i.test(
    response.headers.get("content-type") + " " + new TextDecoder().decode(bytes.slice(0, 1024)),
  )
    ? "gb18030"
    : "utf-8";
  return new TextDecoder(decoder).decode(bytes);
}
export function articlePage(raw: string) {
  const visible = raw.replace(/<!--[\s\S]*?-->|<(script|style|nav|footer|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const title = visible.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();
  const body = Array.from(visible.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi), (m) =>
    m[1].replace(/<[^>]+>|\s+/g, ""),
  ).filter((s) => s.length >= 24);
  const blocked =
    /<meta\b(?=[^>]*name\s*=\s*['"]?(?:robots|googlebot|bingbot|baiduspider|oai-searchbot))(?=[^>]*content\s*=\s*['"]?[^'">]*\b(?:noindex|nosnippet|none)\b)/i.test(
      raw,
    );
  const readable =
    !blocked &&
    !!title &&
    title.length >= 6 &&
    !/验证|不存在|已删除|404|登录|安全检查|找不到|访问受限|联系我们|关于我们|网站地图|页面未找到|人机验证|访问异常|访问出错|Access Denied|Not Found/i.test(
      title,
    ) &&
    body.length >= 2 &&
    body.join("").length >= 180;
  if (readable && title) return { title, body: body.join(" ") };
}

const plain = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, "")
    .replace(/[\s\p{P}\p{S}]/gu, "");

// Do not forward credentials or the new article. The URL must have already
// matched a fresh case on the supplier's host, and may not contain query secrets.
export async function stillPublished(link: string, title: string, brand: string) {
  const url = new URL(link);
  if (url.port || url.search || url.hash || url.username || url.password || !plain(title) || !plain(brand))
    return false;
  const page = articlePage(await publicText(url.href).catch(() => ""));
  return !!page && plain(page.title).includes(plain(title)) && plain(page.body).includes(plain(brand));
}
