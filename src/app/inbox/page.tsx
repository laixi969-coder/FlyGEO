"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Bell, CheckCheck, ExternalLink } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import type { InboxMessage } from "@/types/geo";

export default function InboxPage() {
  const { inboxMessages, markInboxRead, markAllInboxRead } = useGeoStore();
  const [filter, setFilter] = useState<"全部" | InboxMessage["category"]>("全部");

  const visible = inboxMessages.filter((m) => (filter === "全部" ? true : m.category === filter));
  const unreadCount = inboxMessages.filter((m) => !m.read).length;

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1160px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              消息中心
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              集中接收风险预警、探测完成通知、媒体出稿动态与超级管理员系统公告
            </p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllInboxRead}
              className="fg-btn-secondary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-medium"
            >
              <CheckCheck className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
              <span>全部标为已读 ({unreadCount})</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          {(["全部", "风险预警", "探测完成", "发稿动态", "系统公告"] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`h-8 rounded-lg px-3.5 font-medium transition-colors ${
                filter === cat
                  ? "bg-[var(--accent)] text-white"
                  : "bg-[var(--bg)] border border-[var(--border)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <section className="fg-card divide-y divide-[var(--border)] overflow-hidden">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-xs text-[var(--ink-3)]">
              <Bell className="h-5 w-5 text-[var(--ink-3)]" strokeWidth={1.5} />
              <span className="mt-2">暂无该分类消息</span>
            </div>
          ) : (
            visible.map((msg) => (
              <div
                key={msg.id}
                onClick={() => markInboxRead(msg.id)}
                className={`flex cursor-pointer flex-wrap items-start justify-between gap-4 px-5 py-4 transition-colors hover:bg-[var(--panel-2)]/60 ${
                  !msg.read ? "bg-[var(--accent-soft)]/35" : ""
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!msg.read && (
                      <span className="h-2 w-2 rounded-full bg-[var(--accent)]" aria-label="未读" />
                    )}
                    <span
                      className="rounded px-2 py-0.5 text-[11px] font-medium"
                      style={
                        msg.category === "风险预警"
                          ? { backgroundColor: "var(--down-soft)", color: "var(--down)" }
                          : { backgroundColor: "var(--panel-2)", color: "var(--ink-2)" }
                      }
                    >
                      {msg.category}
                    </span>
                    <h2 className="text-sm font-semibold text-[var(--ink-1)]">{msg.title}</h2>
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-[var(--ink-2)]">{msg.body}</p>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1.5 text-xs">
                  <span className="font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                    {new Date(msg.createdAt).toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  {msg.href && (
                    <Link
                      href={msg.href}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                    >
                      <span>前往处理</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </GeoShell>
  );
}
