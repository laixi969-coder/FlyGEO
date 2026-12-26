export function downloadBlob(content: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function csvCell(value: string | number | null | undefined) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^(?:[\t\r\n]|[\s\u0000-\u001f]*[=+@\-＝＋＠－])/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

// Escape in the final HTML script context, including JSON saved by earlier versions.
export function scriptSafeJson(json: string) {
  return json.replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function splitCsvRecords(content: string) {
  const lines: string[] = [];
  let record = "", quoted = false;
  for (const line of content.replace(/^\uFEFF/,"").split(/\r?\n/)) {
    record = record ? record + "\n" + line : line;
    for (const char of line) if (char === '"') quoted = !quoted;
    if (!quoted) { if (record.trim()) lines.push(record); record = ""; }
  }
  if (quoted) throw new Error("CSV 中有未闭合的引号。");
  return lines;
}
