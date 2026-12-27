import { strToU8, zipSync } from "fflate";
import type { GeoArticle } from "@/types/geo";
type Copy = Pick<GeoArticle, "title" | "content">;
const xml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const cdata = (s: string) => "<![CDATA[" + s.replaceAll("]]>", "]]]]><![CDATA[>") + "]]>";
export function articleDocx(a: Copy) {
  const part = (s: string) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s);
  const para = (value: string, heading = false) =>
    "<w:p><w:r>" +
    (heading ? '<w:rPr><w:b/><w:sz w:val="30"/></w:rPr>' : "") +
    '<w:t xml:space="preserve">' +
    xml(value) +
    "</w:t></w:r></w:p>";
  const paragraphs = a.content
    .split(/\r?\n/)
    .map((line) => para(line.replace(/^#{1,4} +/, ""), /^#{1,4} /.test(line)))
    .join("");
  return zipSync({
    "[Content_Types].xml": part(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": part(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    "word/document.xml": part(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        para(a.title, true) +
        paragraphs +
        "<w:sectPr/></w:body></w:document>",
    ),
  });
}
// Only articles already released on this brand's own site are eligible.
export function toutiaoRss(
  brand: { name: string; website: string },
  a: Copy & { publishedUrl?: string },
  published: string,
) {
  const when = Date.parse(published);
  if (!Number.isFinite(when) || when > Date.now()) throw Error("请填写原站实际发布时间");
  const site = new URL(brand.website),
    url = new URL(a.publishedUrl || "");
  if (
    site.protocol !== "https:" ||
    url.origin !== site.origin ||
    url.username ||
    url.password ||
    site.username ||
    site.password ||
    url.search ||
    url.hash ||
    url.pathname === "/"
  )
    throw Error("请使用与品牌官网同域的 HTTPS 原文固定链接");
  const body = a.content
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => "<p>" + xml(line) + "</p>")
    .join("");
  return (
    '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>' +
    xml(brand.name) +
    "</title><link>" +
    xml(site.origin) +
    "</link><description>" +
    xml(brand.name) +
    " · 原创文章</description><item><title>" +
    cdata(a.title) +
    "</title><link>" +
    xml(url.href) +
    "</link><description>" +
    cdata(body) +
    "</description><source>" +
    xml(brand.name) +
    "</source><pubDate>" +
    new Date(when).toUTCString() +
    "</pubDate></item></channel></rss>"
  );
}
