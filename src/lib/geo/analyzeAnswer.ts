import type { BrandProfile, SentimentType } from "@/types/geo";
import { extractUrlsFromText } from "./sourceLinks";
import { analyzeSentimentScoped, buildEntityMatcher, visibleAnswerText } from "./diagnostics";

/**
 * Deterministic GEO answer analyzer:
 * Extracts brand mention, recommendation rank (1st/2nd/3rd...), competitor mentions,
 * sentiment polarity, and citation domains from any LLM answer.
 */
export function analyzeProbeAnswer(
  answerText: string,
  brand: BrandProfile,
  explicitCitations: string[] = []
): {
  mentioned: boolean;
  rank: number | null;
  sentiment: SentimentType;
  competitorsMentioned: string[];
  citations: string[];
} {
  // Inspect only visible prose (excluding Markdown link URLs & raw URLs) to prevent slug false-positives
  const prose = visibleAnswerText(answerText);
  const brandMatcher = buildEntityMatcher([brand.name, ...(brand.aliases || [])]);
  const mentioned = Boolean(brandMatcher?.test(prose));
  const competitorsMentioned = (brand.competitors || []).filter((name) =>
    buildEntityMatcher([name])?.test(prose)
  );

  // A name in a preamble or a factual answer does not establish a recommendation rank.
  let rank: number | null = null;
  if (mentioned && brandMatcher) {
    for (const line of prose.split("\n")) {
      const item = line.match(/^\s*(?:#{1,4}\s*)?(?:\*\*)?(\d{1,2})[.、)）\]]\s*(.+)/);
      if (!item) continue;
      const subject = item[2].split(/[:：]|\s[—–]\s/)[0];
      const position = Number(item[1]);
      if (position >= 1 && position <= 20 && brandMatcher.test(subject)) {
        rank = position;
        break;
      }
    }
  }

  // Sentence-scoped sentiment (strips "不推荐" / "不建议" before positive cue counting)
  const sentiment: SentimentType =
    mentioned && brandMatcher ? analyzeSentimentScoped(prose, brandMatcher) : "neutral";

  const citations = [
    ...new Set([...explicitCitations, ...extractUrlsFromText(answerText)]),
  ];

  return {
    mentioned,
    rank,
    sentiment,
    competitorsMentioned,
    citations,
  };
}
