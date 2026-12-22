import type { FactCardNumber } from "@/types/geo";

// A complete reference permits review. It does not establish public usage rights.
export function hasNumberReference(n: FactCardNumber) {
  return [n?.label, n?.value, n?.source, n?.asOf].every(v => typeof v === "string" && v.trim()) &&
    !/^(?:企业提供资料|无|未知|待补充?|待核实|暂无|未提供|不详|[-—]+|n\/a)$/i.test(n.source.trim()) &&
    /^\d{4}-(?:0[1-9]|1[0-2])$/.test(n.asOf);
}

// Do not assemble a value from one paragraph and evidence from another.
export function extractFactNumbers(candidates: unknown, material: string): FactCardNumber[] {
  if (!Array.isArray(candidates)) return [];
  const compact = (s: string) => s.replace(/\s/g, "");
  const rows = material.split(/[。！？；\n]/).map(compact);
  const result: FactCardNumber[] = [];
  for (const candidate of candidates) {
    if (!hasNumberReference(candidate)) continue;
    const { label, value, source, asOf } = candidate as FactCardNumber;
    if (!rows.some(row => {
      const start = row.indexOf(compact(label));
      if (start < 0 || !row.includes(compact(source)) || !row.includes(asOf)) return false;
      const tail = row.slice(start + compact(label).length).replace(/^[|:：=为约是]*[“"]?/, "");
      return tail.startsWith(compact(value)) && !/[\d.]/.test(tail[compact(value).length] ?? "");
    })) continue;
    if (result.some(n => n.label === label && n.value === value && n.asOf === asOf)) continue;
    result.push({ id: "num-ai-" + Date.now() + "-" + result.length, label, value, source, asOf });
    if (result.length === 6) break;
  }
  return result;
}
