import React from "react";

/**
 * FlyGEO signature: the "scope ring".
 * A filled ring means the brand showed up on the scope (mentioned / live),
 * a hollow ring means no echo. Used for status and rank everywhere.
 */

export function ScopeDot({
  live,
  color,
  className = "",
}: {
  live: boolean;
  color?: string;
  className?: string;
}) {
  const c = color ?? (live ? "var(--up)" : "var(--ink-3)");
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 10 10"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <circle cx="5" cy="5" r="4" fill="none" stroke={c} strokeWidth="1.25" />
      {live && <circle cx="5" cy="5" r="2" fill={c} />}
    </svg>
  );
}

interface RankMarkProps {
  mentioned: boolean;
  rank: number | null;
  className?: string;
}

/** Rank readout: filled ring + mono #rank, or hollow ring + 未提及 */
export function RankMark({ mentioned, rank, className = "" }: RankMarkProps) {
  const weak = mentioned && rank !== null && rank >= 3;
  const color = !mentioned ? "var(--down)" : weak ? "var(--warn)" : "var(--accent)";
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="shrink-0">
        <circle cx="5" cy="5" r="4" fill="none" stroke={color} strokeWidth="1.25" />
        {mentioned && <circle cx="5" cy="5" r="2" fill={color} />}
      </svg>
      {mentioned ? (
        <span className="font-mono text-xs font-medium tabular-nums" style={{ color }}>
          #{rank ?? "—"}
        </span>
      ) : (
        <span className="text-xs font-medium" style={{ color }}>
          未提及
        </span>
      )}
    </span>
  );
}
