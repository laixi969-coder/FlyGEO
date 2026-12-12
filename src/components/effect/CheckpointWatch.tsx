"use client";
import { useEffect, useRef, useState } from "react";
import type { GeoArticle } from "@/types/geo";
import { checkpoints } from "@/lib/geo/verification";

// Deliberately session-only. A backup, a shared link or a page reload cannot authorize paid calls.
export function CheckpointWatch({
  article,
  now,
  busy,
  requestCount,
  onRun,
}: {
  article: GeoArticle;
  now: number;
  busy: boolean;
  requestCount: number;
  onRun: () => boolean;
}) {
  const [armed, setArmed] = useState(false);
  const attempted = useRef(new Set<number>());
  const remaining = checkpoints(article, now).filter((c) => !c.done && !c.missed && !attempted.current.has(c.day));
  const due = remaining.find((c) => c.due);
  useEffect(() => {
    if (!armed || !due || busy || !requestCount || document.visibilityState !== "visible") return;
    if (attempted.current.has(due.day)) return;
    if (onRun()) attempted.current.add(due.day);
  }, [armed, due, busy, requestCount, onRun]);
  if (!requestCount || !remaining.length) return null;
  return (
    <label className="mt-3 flex items-start gap-2 text-[var(--ink-2)]">
      <input type="checkbox" checked={armed} onChange={(e) => setArmed(e.target.checked)} />
      <span>
        本页前台自动复测 · {due ? "开启后立即执行本期，" : ""}剩余最多 {remaining.length * requestCount}{" "}
        个付费样本。 每个节点仅尝试一次，离开页面、刷新或更改探测配置即停止。
      </span>
    </label>
  );
}
