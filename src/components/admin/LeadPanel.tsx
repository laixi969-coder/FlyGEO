"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/business/client";
import { useGeoStore } from "@/store/useGeoStore";
import { stages, summarizeCheck, type Lead, type LeadOverview } from "@/lib/geo/quickCheck";

function LeadRow({ lead, save }: { lead: Lead; save: (record: Lead) => void }) {
  const customers = useGeoStore((s) => s.adminTenants);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const report = lead.report;
  const summary = report && summarizeCheck(report.slots);
  return (
    <details className="fg-card p-4 text-sm [overflow-wrap:anywhere]">
      <summary className="cursor-pointer py-1">
        <strong>{lead.brand}</strong> · {lead.purpose}{" "}
        <span className="ml-1 rounded bg-[var(--accent-soft)] px-2 py-1 text-[var(--accent)]">
          {lead.status}
        </span>
        <p className="mt-2 text-xs text-[var(--ink-2)]">
          {new Date(lead.created).toLocaleString("zh-CN")} · {lead.source} · {lead.owner || "未分配"}
        </p>
      </summary>
      <div className="mt-4 grid gap-6 border-t border-[var(--border)] pt-4 md:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <p>
            联系方式　<strong>{lead.contact}</strong>
          </p>
          {lead.concern && <p>希望核对　{lead.concern}</p>}
          {report && (
            <>
              <p className="text-xs text-[var(--ink-2)]">
                已授权本次咨询 · {report.region} · {report.service}
              </p>
              <h3 className="font-semibold">{report.question}</h3>
              <p>{summary?.answers.length ? summary.title : "未取得实测样本，请先确认需求。"}</p>
              {report.slots.map((slot) => (
                <details key={slot.id} className="rounded-lg bg-[var(--panel-2)] p-3">
                  <summary className="cursor-pointer">
                    {slot.name} · {slot.answer?.verdict || "未取得回答"}
                  </summary>
                  {slot.answer && (
                    <>
                      <p className="mt-2 text-xs">
                        {slot.answer.model} · API · {new Date(slot.answer.at).toLocaleString("zh-CN")} ·{" "}
                        {slot.answer.search}
                      </p>
                      <p className="my-3 whitespace-pre-wrap">{slot.answer.text}</p>
                      {slot.answer.sources.map((url) => (
                        <a key={url} className="block underline" target="_blank" rel="noreferrer" href={url}>
                          {url}
                        </a>
                      ))}
                    </>
                  )}
                </details>
              ))}
              {!!summary?.others.length && <p>其他候选名称（待确认） · {summary.others.join("、")}</p>}
            </>
          )}
          {lead.customerId && (
            <Link
              className="inline-block text-[var(--accent)] underline"
              href={"/admin?tab=tenants&customer=" + encodeURIComponent(lead.customerId)}
            >
              查看关联客户 →
            </Link>
          )}
        </div>
        <div>
          <form
            key={lead.version}
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              setBusy(true);
              try {
                save(
                  await api<Lead>("/api/office/leads", {
                    id: lead.id,
                    version: lead.version,
                    ...Object.fromEntries(fields),
                  }),
                );
                setNotice("已保存本次跟进。");
              } catch (e) {
                setNotice(e instanceof Error ? e.message : "保存失败。");
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              跟进状态
              <select
                className="mt-1 block min-h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3"
                name="status"
                defaultValue={lead.status}
              >
                {stages.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              负责人
              <input
                className="mt-1 block min-h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3"
                name="owner"
                maxLength={48}
                defaultValue={lead.owner}
              />
            </label>
            {!lead.customerId && customers.length > 0 && (
              <label>
                关联已有客户
                <select
                  className="mt-1 block min-h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3"
                  name="customerId"
                >
                  <option value="">暂不关联</option>
                  {customers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.companyName} · {t.email}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              本次跟进备注
              <input
                name="note"
                className="mt-1 block min-h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3"
                maxLength={500}
                placeholder="需求、报价或下次联系时间"
              />
            </label>
            <button disabled={busy} className="fg-btn-primary min-h-11 px-4">
              {busy ? "正在保存…" : "保存跟进"}
            </button>
          </form>
          <p role="status" className="my-2">
            {notice}
          </p>
          {lead.history.map((h, i) => (
            <p key={i} className="border-t border-[var(--border)] py-2 text-xs">
              {new Date(h.at).toLocaleString("zh-CN")} · {h.owner || "未分配"} · {h.status}　{h.note}
            </p>
          ))}
        </div>
      </div>
    </details>
  );
}
export function LeadPanel() {
  const [data, setData] = useState<LeadOverview>();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setData(undefined);
    api<LeadOverview>("/api/office/leads?page=" + page + "&status=" + encodeURIComponent(status))
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [page, refresh, status]);
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">销售线索 {data && "· " + data.total}</h2>
        <button className="fg-btn-secondary min-h-11 px-4 text-sm" onClick={() => setRefresh((r) => r + 1)}>
          刷新列表
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">正在加载…</p>
      ) : (
        <>
          <div className="fg-card p-4">
            <h3 className="font-semibold">访客快检 · 近 30 天</h3>
            <p className="my-2 text-sm text-[var(--ink-2)]">
              {data.engines.length && data.limit ? data.engines.join("、") : "未开放实测，仅示例与人工预约"}
              　今日已预留 {data.used} / {data.limit} 次模型调用（UTC）
            </p>
            <details className="my-3 text-sm">
              <summary className="cursor-pointer font-medium">按入口、来源和设备看有效回答率</summary>
              <p className="my-2 text-xs">
                分母为到达时有可用模型的访问次数。每份有效报告的调用数包含失败和重试。无可用模型时单列，不推断转化提升。
              </p>
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-left">
                  <thead>
                    <tr>
                      {[
                        "来源",
                        "首屏",
                        "设备",
                        "有回答 / 可实测",
                        "不可实测 / 到达",
                        "调用次数 / 有效报告",
                      ].map((h) => (
                        <th key={h} className="p-2">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.segments?.map((s) => (
                      <tr
                        key={[s.source, s.entry, s.device].join("/")}
                        className="border-t border-[var(--border)]"
                      >
                        {[
                          s.source,
                          s.entry,
                          s.device,
                          s.available
                            ? s.answered +
                              " / " +
                              s.available +
                              " · " +
                              Math.round((100 * s.answered) / s.available) +
                              "%"
                            : "待测",
                          s.visits - s.available + " / " + s.visits,
                          s.answered ? (s.calls / s.answered).toFixed(1) : "待测",
                        ].map((v, i) => (
                          <td key={i} className="p-2">
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead>
                  <tr>
                    {[
                      "来源",
                      "到达",
                      "确认实测",
                      "有回答",
                      "看到结果",
                      "查看依据",
                      "预览分享",
                      "选择监测",
                      "加入题库",
                      "体验示例",
                      "提交预约",
                      "调用次数",
                      "已报价",
                      "已成交",
                    ].map((x) => (
                      <th key={x} className="p-2">
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.channels.map((row) => (
                    <tr key={row.source} className="border-t border-[var(--border)]">
                      {[
                        row.source,
                        row.visits,
                        row.started,
                        row.answered,
                        row.viewed,
                        row.evidence,
                        row.shared,
                        row.monitor,
                        row.imported,
                        row.sample,
                        row.booked,
                        row.calls,
                        row.quoted,
                        row.won,
                      ].map((v, i) => (
                        <td className="p-2" key={i}>
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-[var(--ink-2)]">
              到达至预约按访问会话计，含直接预约。报价及成交按去重咨询的当前状态计，保存跟进后刷新统计。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {["", ...stages].map((s) => (
              <button
                key={s}
                aria-pressed={s === status}
                className={(s === status ? "fg-btn-primary" : "fg-btn-secondary") + " min-h-11 px-4 text-sm"}
                onClick={() => {
                  setPage(0);
                  setStatus(s);
                }}
              >
                {s || "全部咨询"}
              </button>
            ))}
          </div>
          {!data.total && <p>当前没有匹配的咨询。访客主动授权预约或客户提交开通申请后，记录会出现在这里。</p>}
          {data.leads.map((lead) => (
            <LeadRow
              key={lead.id}
              lead={lead}
              save={(record) => {
                if (status && status !== record.status) {
                  if (page && data.leads.length === 1) setPage(page - 1);
                  else setRefresh((r) => r + 1);
                  return;
                }
                setData((d) => d && { ...d, leads: d.leads.map((x) => (x.id === record.id ? record : x)) });
              }}
            />
          ))}
          {data.total > 20 && (
            <div className="flex items-center gap-4 text-sm">
              <button className="fg-btn-secondary p-3" disabled={!page} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              第 {page + 1} 页
              <button
                className="fg-btn-secondary p-3"
                disabled={(page + 1) * 20 >= data.total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
