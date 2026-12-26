"use client";

import { productFetch } from "@/lib/business/client";
import { useState } from "react";
import type { ConsumerPlatformId } from "@/types/geo";

export function OfficialAccess({ id, name, home }: { id: ConsumerPlatformId; name: string; home: string }) {
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState("");
  const check = async () => {
    setChecking(true);
    try {
      const reply = await productFetch("/api/geo/platform-access?platform=" + id, { cache: "no-store" });
      if (!reply.ok) throw new Error();
      const data = await reply.json();
      const at = new Date(data.timestamp).toLocaleTimeString("zh-CN", { hour12: false });
      const message = data.reached ? "官网服务器已响应（HTTP " + data.status + "），请在官网确认对话权限。"
        : data.error + "，可在浏览器打开官网重试。";
      setStatus(at + " · " + message);
    } catch {
      setStatus("FlyGEO 未能完成本次连接检测。");
    } finally {
      setChecking(false);
    }
  };
  return <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
    <a className="text-[var(--accent)]" href={home} target="_blank" rel="noopener noreferrer">打开{name}官网</a>
    <button className="text-[var(--ink-2)]" disabled={checking} onClick={check}>{checking ? "检测中…" : "检测官网连接"}</button>
    {status && <p role="status" className="basis-full text-[var(--ink-2)]">{status}</p>}
  </div>;
}
