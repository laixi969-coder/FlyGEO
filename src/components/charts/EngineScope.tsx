"use client";

import React from "react";

export interface ScopeEngine {
  id: string;
  name: string;
  rate: number; // 0-100 mention rate
  avgRank: number | null; // average recommendation position when mentioned
  total?: number;
}

const W = 400;
const H = 344;
const CX = W / 2;
const CY = H / 2;
const RING = 36; // px per rank step
const RIM = 136; // outer rim = no echo

function shortName(name: string) {
  return name.split(/[（(/]/)[0].trim();
}

function polar(r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) };
}

/**
 * Interactive precision radar scope: each AI engine is a blip.
 * Distance from center = average recommendation position (#1 closest),
 * blip size = mention rate, hollow on the rim = brand not mentioned.
 * Hovering or focusing any blip syncs with the engine ranking list.
 */
export function EngineScope({
  engines,
  activeId = null,
  onHover,
}: {
  engines: ScopeEngine[];
  activeId?: string | null;
  onHover?: (id: string | null) => void;
}) {
  const n = Math.max(engines.length, 1);
  const leader = engines.find((e) => e.rate > 0) ?? null;

  const placed = engines.map((e, i) => {
    const angle = -90 + (i * 360) / n;
    const mentioned = e.rate > 0;
    const r = e.avgRank !== null ? Math.min(Math.max(e.avgRank * RING, 18), RIM - 14) : RIM;
    return { ...e, angle, mentioned, r, pos: polar(r, angle) };
  });

  const focused = activeId ? placed.find((p) => p.id === activeId) ?? null : null;
  const lead = focused ?? (leader ? placed.find((p) => p.id === leader.id) ?? null : null);

  // Sweep wedge trailing behind the active or leading engine
  let sweep: string | null = null;
  if (lead) {
    const a0 = lead.angle - 34;
    const a1 = lead.angle;
    const p0 = polar(RIM, a0);
    const p1 = polar(RIM, a1);
    sweep = `M ${CX} ${CY} L ${p0.x} ${p0.y} A ${RIM} ${RIM} 0 0 1 ${p1.x} ${p1.y} Z`;
  }

  // Degree ticks around the outer bezel (every 30 deg)
  const ticks = Array.from({ length: 12 }, (_, idx) => {
    const deg = idx * 30;
    const inner = polar(RIM - 4, deg);
    const outer = polar(RIM, deg);
    return { deg, inner, outer };
  });

  return (
    <div className="relative flex w-full flex-col items-center">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full max-w-[400px] select-none"
        role="img"
        aria-label="各 AI 引擎推荐位次雷达图"
        onMouseLeave={() => onHover?.(null)}
      >
        {/* Outer bezel + rank rings */}
        <circle
          cx={CX}
          cy={CY}
          r={RIM}
          fill="var(--panel-2)"
          stroke="var(--ink-1)"
          strokeOpacity="0.14"
        />
        {[1, 2, 3].map((k) => (
          <circle
            key={k}
            cx={CX}
            cy={CY}
            r={k * RING}
            fill="none"
            stroke="var(--ink-1)"
            strokeOpacity={k === 1 ? "0.12" : "0.07"}
            strokeDasharray={k === 1 ? undefined : "3 3"}
          />
        ))}

        {/* Rim degree ticks */}
        {ticks.map((t) => (
          <line
            key={t.deg}
            x1={t.inner.x}
            y1={t.inner.y}
            x2={t.outer.x}
            y2={t.outer.y}
            stroke="var(--ink-1)"
            strokeOpacity="0.16"
            strokeWidth="1"
          />
        ))}

        {/* Crosshair */}
        <path
          d={`M ${CX - RIM} ${CY} H ${CX + RIM} M ${CX} ${CY - RIM} V ${CY + RIM}`}
          stroke="var(--ink-1)"
          strokeOpacity="0.06"
        />

        {/* Spokes to each engine */}
        {placed.map((p) => {
          const end = polar(RIM, p.angle);
          const isHighlighted = activeId === p.id;
          return (
            <line
              key={`s-${p.id}`}
              x1={CX}
              y1={CY}
              x2={end.x}
              y2={end.y}
              stroke={isHighlighted ? "var(--accent)" : "var(--ink-1)"}
              strokeOpacity={isHighlighted ? "0.45" : "0.07"}
              strokeWidth={isHighlighted ? "1.2" : "1"}
              strokeDasharray={isHighlighted ? undefined : "2 3"}
            />
          );
        })}

        {/* Sweep wedge toward active or leading engine */}
        {sweep && lead && (
          <g className="transition-opacity duration-200">
            <path d={sweep} fill="var(--accent)" fillOpacity="0.11" />
            <line
              x1={CX}
              y1={CY}
              x2={polar(RIM, lead.angle).x}
              y2={polar(RIM, lead.angle).y}
              stroke="var(--accent)"
              strokeOpacity="0.55"
              strokeWidth="1.25"
            />
          </g>
        )}

        {/* Rank ring labels */}
        {[1, 2, 3].map((k) => (
          <text
            key={`l-${k}`}
            x={CX + k * RING - 4}
            y={CY + 14}
            textAnchor="end"
            fontSize="10.5"
            fill="var(--ink-3)"
            fontFamily="var(--font-mono-latin), ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            #{k}
          </text>
        ))}

        <circle cx={CX} cy={CY} r="2.4" fill="var(--ink-1)" fillOpacity="0.45" />

        {/* Interactive Engine Blips */}
        {placed.map((p) => {
          const isLead = lead?.id === p.id;
          const isDimmed = Boolean(activeId && activeId !== p.id);
          const size = p.mentioned ? 4 + (p.rate / 100) * 3.8 : 4.4;

          return (
            <g
              key={`b-${p.id}`}
              className="cursor-pointer transition-opacity duration-150"
              style={{ opacity: isDimmed ? 0.35 : 1 }}
              onMouseEnter={() => onHover?.(p.id)}
              onFocus={() => onHover?.(p.id)}
              onBlur={() => onHover?.(null)}
              tabIndex={0}
              role="button"
              aria-label={`${shortName(p.name)}：提及率 ${p.rate}%${
                p.avgRank !== null ? `，平均位次 #${p.avgRank.toFixed(1)}` : p.mentioned ? "，无推荐位次" : "，未提及"
              }`}
            >
              {/* Invisible hit target for comfortable hover/tap */}
              <circle cx={p.pos.x} cy={p.pos.y} r="15" fill="transparent" />

              {!p.mentioned ? (
                <>
                  {isLead && (
                    <circle
                      cx={p.pos.x}
                      cy={p.pos.y}
                      r={size + 5}
                      fill="none"
                      stroke="var(--down)"
                      strokeOpacity="0.35"
                    />
                  )}
                  <circle
                    cx={p.pos.x}
                    cy={p.pos.y}
                    r={size}
                    fill="var(--bg)"
                    stroke="var(--down)"
                    strokeWidth="1.6"
                  />
                </>
              ) : (
                <>
                  {isLead && (
                    <circle
                      cx={p.pos.x}
                      cy={p.pos.y}
                      r={size + 6}
                      fill="var(--accent)"
                      fillOpacity="0.12"
                      stroke="var(--accent)"
                      strokeOpacity="0.48"
                    />
                  )}
                  <circle
                    cx={p.pos.x}
                    cy={p.pos.y}
                    r={size}
                    fill={isLead ? "var(--accent)" : "var(--ink-2)"}
                  />
                </>
              )}
            </g>
          );
        })}

        {/* Engine labels around the rim */}
        {placed.map((p) => {
          const lp = polar(RIM + 15, p.angle);
          const cos = Math.cos((p.angle * Math.PI) / 180);
          const sin = Math.sin((p.angle * Math.PI) / 180);
          const anchor = cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle";
          const dy = sin > 0.3 ? 11 : sin < -0.3 ? -2 : 4;
          const isLead = lead?.id === p.id;
          const isDimmed = Boolean(activeId && activeId !== p.id);
          return (
            <text
              key={`t-${p.id}`}
              x={lp.x}
              y={lp.y + dy}
              textAnchor={anchor}
              fontSize="12"
              className="cursor-pointer transition-opacity duration-150"
              style={{ opacity: isDimmed ? 0.45 : 1 }}
              fill={isLead ? "var(--ink-1)" : p.mentioned ? "var(--ink-2)" : "var(--ink-3)"}
              fontWeight={isLead ? 600 : 400}
              onMouseEnter={() => onHover?.(p.id)}
            >
              {shortName(p.name)}
            </text>
          );
        })}
      </svg>

      {/* Live readout bar for focused or leading engine */}
      {lead && (
        <div className="mt-1 inline-flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3 py-1.5 text-[11.5px] text-[var(--ink-2)]">
          <span className="font-medium text-[var(--ink-1)]">{shortName(lead.name)}</span>
          <span className="text-[var(--border-strong)]">|</span>
          <span className="font-mono tabular-nums">
            提及率 <strong className="font-semibold text-[var(--accent)]">{lead.rate}%</strong>
          </span>
          <span className="text-[var(--border-strong)]">|</span>
          <span className="font-mono tabular-nums">
            {lead.avgRank !== null ? `均位 #${lead.avgRank.toFixed(1)}` : lead.mentioned ? "无推荐位次" : "暂未提及"}
          </span>
          {typeof lead.total === "number" && (
            <>
              <span className="text-[var(--border-strong)]">|</span>
              <span className="font-mono text-[var(--ink-3)] tabular-nums">{lead.total} 次实测</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
