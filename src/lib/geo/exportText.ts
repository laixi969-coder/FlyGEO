export function csvCell(value: string | number | null | undefined) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^(?:[\t\r\n]|[\s\u0000-\u001f]*[=+@\-＝＋＠－])/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

// Escape in the final HTML script context, including JSON saved by earlier versions.
export function scriptSafeJson(json: string) {
  return json.replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
