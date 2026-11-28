import React from "react";

export interface ScopeEngine {
  id: string;
  name: string;
  rate: number; // 0-100 mention rate
  avgRank: number | null; // average recommendation position when mentioned
}

const ACCENT = "#0e6e7e";
const INK = "#334155";
const MUTED = "#94a3b8";

const W = 400;
const H = 344;
const CX = W / 2;
const CY = H / 2;
const RING = 36; // px per rank step
const RIM = 140; // outer rim = no echo

function shortName(name: string) {
  return name.split(/[（(/]/)[0].trim();
}

function polar(r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) };
}

/**
 * Radar scope: each AI engine is a blip.
 * Distance from the center = average recommendation position (#1 closest),
 * blip size = mention rate, hollow on the rim = brand not mentioned.
 */
export function EngineScope({ engines }: { engines: ScopeEngine[] }) {
  const n = Math.max(engines.length, 1);
  const leader = engines.find((e) => e.rate > 0) ?? null;

  const placed = engines.map((e, i) => {
    const angle = -90 + (i * 360) / n;
    const mentioned = e.rate > 0 && e.avgRank !== null;
    const r = mentioned ? Math.min(Math.max((e.avgRank as number) * RING, 16), RIM - 12) : RIM;
    return { ...e, angle, mentioned, r, pos: polar(r, angle) };
  });

  const lead = leader ? placed.find((p) => p.id === leader.id) : null;

  // static sweep wedge trailing behind the leading engine
  let sweep: string | null = null;
  if (lead) {
    const a0 = lead.angle - 32;
    const a1 = lead.angle;
    const p0 = polar(RIM, a0);
    const p1 = polar(RIM, a1);
    sweep = `M ${CX} ${CY} L ${p0.x} ${p0.y} A ${RIM} ${RIM} 0 0 1 ${p1.x} ${p1.y} Z`;
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full max-w-[400px]"
      role="img"
      aria-label="各 AI 引擎推荐位次雷达图"
    >
      {/* rim + rank rings */}
      <circle cx={CX} cy={CY} r={RIM} fill="#f8fafc" stroke="#0f172a" strokeOpacity="0.14" />
      {[1, 2, 3].map((k) => (
        <circle
          key={k}
          cx={CX}
          cy={CY}
          r={k * RING}
          fill="none"
          stroke="#0f172a"
          strokeOpacity="0.08"
        />
      ))}

      {/* crosshair */}
      <path
        d={`M ${CX - RIM} ${CY} H ${CX + RIM} M ${CX} ${CY - RIM} V ${CY + RIM}`}
        stroke="#0f172a"
        strokeOpacity="0.05"
      />

      {/* spokes to each engine */}
      {placed.map((p) => {
        const end = polar(RIM, p.angle);
        return (
          <line
            key={`s-${p.id}`}
            x1={CX}
            y1={CY}
            x2={end.x}
            y2={end.y}
            stroke="#0f172a"
            strokeOpacity="0.06"
            strokeDasharray="2 3"
          />
        );
      })}

      {/* sweep toward the leader */}
      {sweep && lead && (
        <>
          <path d={sweep} fill={ACCENT} fillOpacity="0.07" />
          <line
            x1={CX}
            y1={CY}
            x2={polar(RIM, lead.angle).x}
            y2={polar(RIM, lead.angle).y}
            stroke={ACCENT}
            strokeOpacity="0.45"
          />
        </>
      )}

      {/* rank labels */}
      {[1, 2, 3].map((k) => (
        <text
          key={`l-${k}`}
          x={CX + k * RING - 4}
          y={CY + 14}
          textAnchor="end"
          fontSize="11"
          fill={MUTED}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          #{k}
        </text>
      ))}

      <circle cx={CX} cy={CY} r="2" fill="#0f172a" fillOpacity="0.4" />

      {/* blips */}
      {placed.map((p) => {
        const isLead = lead?.id === p.id;
        const size = p.mentioned ? 3.5 + (p.rate / 100) * 3.5 : 4;
        if (!p.mentioned) {
          return (
            <circle
              key={`b-${p.id}`}
              cx={p.pos.x}
              cy={p.pos.y}
              r={size}
              fill="#ffffff"
              stroke="#dc2626"
              strokeWidth="1.4"
            />
          );
        }
        return (
          <g key={`b-${p.id}`}>
            {isLead && (
              <circle
                cx={p.pos.x}
                cy={p.pos.y}
                r={size + 5}
                fill="none"
                stroke={ACCENT}
                strokeOpacity="0.35"
              />
            )}
            <circle cx={p.pos.x} cy={p.pos.y} r={size} fill={isLead ? ACCENT : INK} />
          </g>
        );
      })}

      {/* engine labels around the rim */}
      {placed.map((p) => {
        const lp = polar(RIM + 14, p.angle);
        const cos = Math.cos((p.angle * Math.PI) / 180);
        const sin = Math.sin((p.angle * Math.PI) / 180);
        const anchor = cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle";
        const dy = sin > 0.3 ? 11 : sin < -0.3 ? -2 : 4;
        const isLead = lead?.id === p.id;
        return (
          <text
            key={`t-${p.id}`}
            x={lp.x}
            y={lp.y + dy}
            textAnchor={anchor}
            fontSize="12"
            fill={isLead ? "#0f172a" : p.mentioned ? "#4b5565" : "#6b7487"}
            fontWeight={isLead ? 500 : 400}
          >
            {shortName(p.name)}
          </text>
        );
      })}
    </svg>
  );
}
