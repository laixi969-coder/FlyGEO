import type { TextEngineConfig } from "@/types/geo";

type Target = Pick<TextEngineConfig, "id" | "apiKey">;
export const platformKey = (target: Target) => target.id !== "ollama" && !target.apiKey?.trim();

export function hostedSamples(engines: Target[], questions: number, repeats: number, slots?: number[]) {
  if (!engines.length) return 0;
  if (slots)
    return slots.filter((i) => platformKey(engines[Math.floor(i / repeats) % engines.length])).length;
  return questions * repeats * engines.filter(platformKey).length;
}
