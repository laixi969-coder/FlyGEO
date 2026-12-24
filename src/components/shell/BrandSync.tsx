"use client";

import { useState } from "react";
import { api } from "@/lib/business/client";
import type { Portfolio } from "@/lib/business/portfolio";
import { captureBrand, parseBrandSnapshot, restoreBrand } from "@/lib/geo/brandSnapshot";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { useGeoStore } from "@/store/useGeoStore";
import { savedLocally } from "@/store/workspaceStorage";
import type { GeoArticle } from "@/types/geo";

const endpoint = "/api/geo/brand-sync";
type Entry = {
  brand: string;
  revision: number;
  name: string;
  updated: number;
  owner?: string;
  reviewers?: string[];
};
type Workspace = { own: Entry[]; assigned: Entry[]; metrics: Portfolio };
type Board = {
  revision: number;
  articles: Pick<GeoArticle, "id" | "title" | "content" | "platform" | "targetPrompt" | "revision">[];
  comments: {
    article: string;
    revision: number;
    reviewer: string;
    decision: string;
    note: string;
    updated: number;
  }[];
};
const btn = "fg-btn-secondary min-h-10 px-3 py-2 disabled:opacity-50";
const stamp = (at: number) => new Date(at).toLocaleString("zh-CN");

export function BrandSync({ account }: { account: string }) {
  const state = useGeoStore();
  const selected = state.brands.find((b) => b.id === state.activeBrandId && b.id !== DEMO_BRAND_ID);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [current, setCurrent] = useState<{ item: Entry; board: Board }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [member, setMember] = useState("");
  const rev = (id: string) => state.cloudRevisions[id] ?? 0;
  const own = workspace?.own.find((b) => b.brand === selected?.id);

  async function run(fn: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      setMessage(await fn());
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "操作未完成。");
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setCurrent(undefined);
    setWorkspace(await api<Workspace>(endpoint));
    return "已更新云端清单。";
  }
  async function inspect(item: Entry) {
    setCurrent(undefined);
    const query = new URLSearchParams({ brand: item.brand, owner: item.owner ?? account });
    const board = await api<Board>(endpoint + "?" + query);
    setCurrent({ item, board });
    return "已读取第 " + board.revision + " 版。";
  }
  async function save() {
    if (!selected) return "";
    const id = selected.id;
    const data = captureBrand(useGeoStore.getState(), id);
    if (
      !confirm(
        "上传“" +
          selected.name +
          "”的品牌档案、题库、问句来源、回答原文、口碑、行动、稿件、媒体订单与报告？云端保留最新版本，已有审阅人可查看最新稿件。",
      )
    )
      return "";
    const result = await api<{ revision: number }>(endpoint, {
      action: "save",
      brand: id,
      revision: rev(id),
      data,
    });
    useGeoStore.setState((s) => ({ cloudRevisions: { ...s.cloudRevisions, [id]: result.revision } }));
    await savedLocally();
    await refresh();
    return selected.name + " 已同步 · 第 " + result.revision + " 版。";
  }
  async function pull(item: Entry) {
    const result = await api<{ revision: number; data: unknown }>(
      endpoint + "?view=restore&brand=" + encodeURIComponent(item.brand),
    );
    const data = parseBrandSnapshot(result.data, item.brand);
    const local = useGeoStore.getState();
    const exists = local.brands.some((b) => b.id === item.brand);
    if (
      !confirm(
        "读取“" +
          item.name +
          "”第 " +
          result.revision +
          " 版（" +
          data.prompts.length +
          " 题、" +
          data.probes.length +
          " 条回答、" +
          data.articles.length +
          " 篇稿件）？" +
          (exists
            ? "将替换本机这个品牌的同步资料，未上传的更改会丢失。请先导出备份。"
            : "将加入本机工作区。"),
      )
    )
      return "";
    useGeoStore.setState(restoreBrand(local, data, result.revision));
    await savedLocally();
    return item.name + " 已保存到本机。";
  }
  async function change(item: Entry, action: "delete" | "grant" | "revoke", reviewer?: string) {
    const label =
      action === "delete"
        ? "删除云端副本、授权及审阅意见？本机资料将保留。"
        : action === "grant"
          ? "授权账户 " + reviewer + " 查看该品牌当前和后续同步的全部稿件、目标问句并提交意见？"
          : "撤销 " + reviewer + " 的访问权限？";
    if (!confirm(item.name + " · " + label)) return "";
    await api(endpoint, { action, brand: item.brand, revision: item.revision, reviewer });
    if (action === "delete") {
      useGeoStore.setState((s) => ({ cloudRevisions: { ...s.cloudRevisions, [item.brand]: 0 } }));
      await savedLocally();
    }
    setMember("");
    return refresh();
  }

  return (
    <details
      id="brand-sync"
      className="fg-card space-y-3 p-5 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open && !workspace) void run(refresh);
      }}
    >
      <summary className="cursor-pointer font-semibold">跨设备同步与团队审阅</summary>
      <p className="text-[var(--ink-2)]">
        仅在点击上传后同步所选品牌。每次最多 32
        MB，不含模型密钥、群机器人和访客快检原文。运营统计仅汇总已同步的真实品牌。我的协作编号{" "}
        <code className="break-all">{account}</code>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="fg-input max-w-full"
          aria-label="选择同步品牌"
          disabled={busy}
          value={selected?.id ?? ""}
          onChange={(e) => state.setActiveBrandId(e.target.value)}
        >
          <option value="" disabled>
            选择企业品牌
          </option>
          {state.brands
            .filter((b) => b.id !== DEMO_BRAND_ID)
            .map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
        </select>
        <button
          className="fg-btn-primary min-h-10 px-3"
          onClick={() => run(save)}
          disabled={busy || !selected || !workspace || !!(own && own.revision !== rev(own.brand))}
        >
          上传当前品牌
        </button>
        <button className={btn} onClick={() => run(refresh)} disabled={busy}>
          刷新清单
        </button>
      </div>
      {own && own.revision !== rev(own.brand) && (
        <p>本机与云端版本不一致。请先备份本机资料，再读取云端版本。</p>
      )}
      <p role="status" className="break-words text-[var(--ink-2)]">
        {busy ? "正在处理…" : message}
      </p>
      {workspace && (
        <>
          <h3 className="font-semibold">我的云端品牌 · {workspace.own.length}</h3>
          {workspace.own.map((item) => (
            <div key={item.brand} className="space-y-2 border-t border-[var(--border)] py-3">
              <p className="break-words">
                {item.name} · 第 {item.revision} 版 · {stamp(item.updated)}
              </p>
              <div className="flex flex-wrap gap-2">
                <button className={btn} disabled={busy} onClick={() => run(() => pull(item))}>
                  读取到本机
                </button>
                <button className={btn} disabled={busy} onClick={() => run(() => inspect(item))}>
                  查看审阅
                </button>
                <button className={btn} disabled={busy} onClick={() => run(() => change(item, "delete"))}>
                  删除云端副本
                </button>
              </div>
              {own?.brand === item.brand && (
                <div className="flex flex-wrap gap-2">
                  <input
                    aria-label="协作方账户编号"
                    className="fg-input min-w-0"
                    placeholder="协作方账户编号"
                    value={member}
                    onChange={(e) => setMember(e.target.value)}
                  />
                  <button
                    className={btn}
                    disabled={busy || !member.trim()}
                    onClick={() => run(() => change(item, "grant", member.trim()))}
                  >
                    授权审阅
                  </button>
                </div>
              )}
              {item.reviewers?.map((r) => (
                <button
                  key={r}
                  className={btn + " break-all"}
                  disabled={busy}
                  onClick={() => run(() => change(item, "revoke", r))}
                >
                  撤销审阅 · {r}
                </button>
              ))}
            </div>
          ))}
          <h3 className="font-semibold">受邀审阅 · {workspace.assigned.length}</h3>
          {workspace.assigned.map((item) => (
            <button
              className={btn}
              key={JSON.stringify([item.owner, item.brand])}
              disabled={busy}
              onClick={() => run(() => inspect(item))}
            >
              {item.name} · 第 {item.revision} 版 · {item.owner}
            </button>
          ))}
          {current && (
            <div className="space-y-2 rounded-lg bg-[var(--panel-2)] p-4">
              <p>
                {current.item.name} · 第 {current.board.revision} 版 · {current.board.articles.length}{" "}
                篇稿件。团队意见不代替发稿前的人工审校。
              </p>
              {current.board.articles.map((a) => (
                <details key={a.id} className="break-words border-t border-[var(--border)] py-2">
                  <summary className="cursor-pointer">
                    {a.title} · {a.platform} · 稿件第 {a.revision} 版
                  </summary>
                  <p className="my-2">{a.targetPrompt}</p>
                  <p className="max-h-72 overflow-auto whitespace-pre-wrap">{a.content}</p>
                  {current.board.comments
                    .filter((c) => c.article === a.id)
                    .map((c) => (
                      <p key={c.reviewer + "/" + c.revision} className="my-2">
                        云端第 {c.revision} 版 · {c.reviewer} · {stamp(c.updated)} · {c.decision} {c.note}
                      </p>
                    ))}
                  {current.item.owner && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const fields = new FormData(e.currentTarget);
                        void run(async () => {
                          await api(endpoint, {
                            action: "review",
                            brand: current.item.brand,
                            owner: current.item.owner,
                            revision: current.board.revision,
                            article: a.id,
                            decision: fields.get("decision"),
                            note: fields.get("note"),
                          });
                          await inspect(current.item);
                          return "意见已保存。";
                        });
                      }}
                      className="mt-2 grid gap-2"
                    >
                      <select className="fg-input" aria-label="审阅结论" name="decision">
                        <option>建议修改</option>
                        <option>认可此稿</option>
                      </select>
                      <textarea
                        className="fg-input"
                        aria-label="审阅意见"
                        name="note"
                        placeholder="修改建议或补充说明"
                        maxLength={1500}
                      />
                      <button className={btn} disabled={busy}>
                        保存本版意见
                      </button>
                    </form>
                  )}
                </details>
              ))}
            </div>
          )}
          <CloudMetrics metrics={workspace.metrics} />
        </>
      )}
    </details>
  );
}

function CloudMetrics({ metrics: m }: { metrics: Portfolio }) {
  const value = (n: number, d: number) => (d ? n + "/" + d : "待观察");
  return (
    <div className="space-y-2 border-t border-[var(--border)] pt-3">
      <h3 className="font-semibold">账户交付进度 · {m.brands} 个已同步真实品牌</h3>
      <p>
        7 天首答 {value(m.activated, m.eligible)} · 缺口已排期 {value(m.scheduled, m.gaps)} · 发布后可比复测{" "}
        {value(m.retested, m.published)} · 人工与系统推荐判定一致 {value(m.agreed, m.reviewed)}
      </p>
      <p>首次基线后 30 天内完成复测 · {m.waiting} 个品牌观察中</p>
      {m.weeks.map(([w, c]) => (
        <p key={w}>
          {w} 当周 · {value(c.completed, c.eligible)}
        </p>
      ))}
      {!!m.skipped && <p>{m.skipped} 个版本数据异常，未参与统计。</p>}
    </div>
  );
}
