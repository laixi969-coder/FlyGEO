// Shared by the on-screen preview and its standalone, script-free HTML download.
export const readerStyles = `
.fg-reading {
  container: reading / inline-size;
  margin-inline: auto; max-width: 42rem; min-width: 0;
  color: var(--ink-2); font-size: 15px; line-height: 1.86; overflow-wrap: anywhere;
}
.fg-reading > * {margin: 0}
.fg-reading > * + * {margin-top: .85em}
.fg-reading :is(h1,h2,h3,h4,strong) {color:var(--ink-1); font-weight:650}
.fg-reading :is(h1,h2,h3,h4) {line-height:1.45; text-wrap:balance; break-after:avoid}
.fg-reading .article-title {font-size:clamp(21px,4cqi,26px); letter-spacing:-.02em}
.fg-reading .article-title + p {color:var(--ink-1);font-size:16px;line-height:1.82}
.fg-reading .section-heading {margin-top:1.55em; font-size:18px}
.fg-reading .subheading {margin-top:1.3em; font-size:16px}
.fg-reading :is(.section-heading,.subheading) + * {margin-top:.5em}
.fg-reading a {color:var(--accent); text-decoration:underline; text-underline-offset:3px}
.fg-reading :is(ol,ul) {padding-left:1.6em}
.fg-reading ol {list-style-type:decimal}
.fg-reading ul {list-style-type:disc}
.fg-reading li + li {margin-top:.35em}
.fg-reading li::marker {color:var(--accent);font-weight:600}
.fg-reading blockquote {padding:.7em 1em; border-radius:var(--r-sm); background:var(--panel-2)}
.fg-reading .source {color:var(--ink-3);font-size:13px;line-height:1.7}
.fg-reading .comparison {border-block:1px solid var(--border-strong)}
.fg-reading table {width:100%;text-align:left;border-collapse:collapse}
.fg-reading table :is(th,td) {vertical-align:top; padding:.7em .78em; font-size:14px;line-height:1.65}
.fg-reading table th {font-weight:600; font-size:13px; color:var(--ink-1); background:var(--panel-2)}
.fg-reading table td:first-child {font-weight:550;color:var(--ink-1)}
.fg-reading tbody tr {border-top:1px solid var(--border);break-inside:avoid}
@container reading (width >= 530px) {
  .fg-reading td[data-short] {white-space:nowrap}
  .fg-reading td:not([data-short]) span {display:block;text-wrap:balance}
}
@container reading (width < 460px) {
  .fg-reading :is(table,tbody,tr) {display:block}
  .fg-reading table:has(tbody tr) thead {position:absolute;clip-path:inset(50%); width:1px; height:1px; overflow:hidden}
  .fg-reading tbody tr {padding-block:.6em}
  .fg-reading tbody tr:first-child {border:none}
  .fg-reading table td {display:grid;grid-template-columns:minmax(0,25%) minmax(0,1fr);gap:.65em;padding:.24em 0;white-space:normal}
  .fg-reading td::before {content:attr(data-label);color:var(--ink-3);font-weight:400;font-size:13px}
  .fg-reading td:first-child {color:var(--accent)}
}
`;

// Fixed token fallbacks let the download render without the workspace, its fonts or any network request.
export const exportedReaderStyles = `
:root {
  --ink-1:#0f211e;--ink-2:#3b4f4b;--ink-3:#5b6e6a;--accent:#0f766e;--panel-2:#e9efed;
  --border:rgba(15,36,32,.10);--border-strong:rgba(15,36,32,.21);--r-sm:9px;
}
body {margin:0; padding:clamp(24px,6vw,72px) clamp(16px,4vw,48px);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
${readerStyles}
@media print {
  @page {size:A4;margin:16mm 17mm}
  body {padding:0}
  .fg-reading {font-size:11.5pt;max-width:none;line-height:1.65}
  .fg-reading .article-title {font-size:18pt}
  .fg-reading .article-title + p {font-size:11.5pt}
  .fg-reading .section-heading {font-size:13.5pt;margin-top:1.15em}
  .fg-reading .subheading {font-size:11.5pt}
  .fg-reading table :is(th,td) {font-size:10pt; padding:.42em .5em}
  .fg-reading p {widows:2; orphans:2}
  .fg-reading a:not([data-bare])::after {content:" (" attr(href) ")";font-size:9pt}
}
`;
