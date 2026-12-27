"use client";

import { useEffect, useMemo, useState } from "react";
import {
  lookupReport,
  reportError,
  reportLinks,
  shareEvent,
  syncReport,
  manageLink,
} from "@/lib/geo/syncClientReport";
import { extraTerms, sceneWords } from "@/lib/geo/keywordDirectory";
import { coverageTotals, forDelivery, makeClientReport, domesticReportIds, reportPlatforms, type ReportPlatformId, type ReportHandle } from "@/lib/geo/clientReport";
import { useGeoStore } from "@/store/useGeoStore";

export function ClientReportLink({ brandId }: { brandId: string }) {
  const { brands, prompts, probes, articles, actionItems, keywordAssets, keywordPools,questionSources } = useGeoStore();
  const [attach,setAttach]=useState(false);
  const inventory=useMemo(()=>extraTerms(brandId,{prompts,keywordAssets,keywordPools,questionSources}),[brandId,prompts,keywordAssets,keywordPools,questionSources]);
  const [links, setLinks] = useState<ReportHandle[]>([]);
  const [busy, setBusy] = useState(true),
    [message, setMessage] = useState("");
  const [mode, setMode] = useState("fixed"),
    [days, setDays] = useState(30);
  const [issuer, setIssuer] = useState(""),
    [originals, setOriginals] = useState(false),
    [retests, setRetests] = useState(false),
    [notes, setNotes] = useState(false),
    [conversations, setConversations] = useState(false);
  const [consumer, setConsumer] = useState(true);
  const [preview, setPreview] = useState(false);
  const activeBrand = brands.find((b) => b.id === brandId);
  const [platformIds, setPlatformIds] = useState<ReportPlatformId[]>(() => activeBrand?.market === "global"
    ? reportPlatforms.map(p => p.id).filter(id => !domesticReportIds.includes(id))
    : domesticReportIds);
  const raw = useMemo(
    () =>
      activeBrand
        ? makeClientReport(activeBrand, prompts, probes, articles, actionItems, platformIds)
        : { brand: "", questions: [] },
    [activeBrand, prompts, probes, articles, actionItems, platformIds],
  );
  const options = { inventory: mode==="fixed" && attach,platformIds, consumer, issuer, originals, notes, retests, conversations: originals && conversations };
  const delivery = useMemo(
    () => forDelivery({...raw,inventory}, options),
    [raw, inventory,attach,mode,issuer, originals, notes, conversations, retests, consumer, platformIds],
  );
  const { answered, target } = coverageTotals(delivery.questions, platformIds);
  const delivered = links.filter((l) => l.mode === "fixed" && l.receipt);
  const accepted = delivered.filter((l) => l.receipt?.accepted);
  const live = links.some((l) => l.mode === "live");
  useEffect(() => {
    let mounted = true;
    const update = () => {
      if (mounted) {
        setLinks(reportLinks(brandId));
        setMessage(reportError(brandId));
      }
    };
    const event = (e: Event) => {
      if ((e as CustomEvent).detail === brandId) update();
    };
    window.addEventListener(shareEvent, event);
    lookupReport(brandId, true)
      .then(update)
      .catch((e) => {
        if (mounted) setMessage(e.message);
      })
      .finally(() => {
        if (mounted) setBusy(false);
      });
    return () => {
      mounted = false;
      window.removeEventListener(shareEvent, event);
    };
  }, [brandId]);
  async function run(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
      setMessage(success);
      setPreview(false);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "操作失败，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="client-report-link" className="fg-card space-y-4 p-5 text-sm">
      <h2 className="text-lg font-semibold">客户监测报表</h2>
      <p>
        固定版保留交付当天的数据。实时版会在本工作台改动时同步题库和实测。持有链接的人均可查看，链接由当前浏览器管理。
      </p>
      <fieldset className="border-y border-[var(--border)] py-2" onChange={() => setPreview(false)}>
        <legend className="pr-3 font-medium">报表平台 · 已选 {platformIds.length} 个</legend>
        <div className="grid grid-cols-2 gap-x-3 md:grid-cols-4 xl:grid-cols-5">
          {reportPlatforms.map(({id, name}) => (
            <label key={id} className="inline-flex min-h-11 cursor-pointer items-center gap-2">
              <input type="checkbox" className="accent-[var(--accent)]" checked={platformIds.includes(id)}
                onChange={e => setPlatformIds(e.target.checked ? [...platformIds, id] : platformIds.filter(p => p !== id))} />
              {name}
            </label>
          ))}
        </div>
        <p className="pb-2 text-xs leading-relaxed text-[var(--ink-2)]">
          {platformIds.length ? `已测 ${answered} / ${target} 组。` : "请至少选一个平台。"}
          国内七家官网与模型 API 分开标注。OpenRouter 仅展示 API。自定义域名和本地模型不归入平台。跨平台复测需选齐该轮平台才展示验收记录。
        </p>
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" checked={consumer} onChange={e => setConsumer(e.target.checked)} /> 包含所选平台的官方应用及海外官网回答
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-4" onChange={() => setPreview(false)}>
        <label>
          版本{" "}
          <select className="fg-input" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="fixed">固定快照</option>
            <option value="live">实时看板</option>
          </select>
        </label>
        <label>
          有效期{" "}
          <select className="fg-input" value={days} onChange={(e) => setDays(+e.target.value)}>
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                {n} 天
              </option>
            ))}
          </select>
        </label>
        <label>
          出品方{" "}
          <input
            className="fg-input"
            maxLength={60}
            value={issuer}
            placeholder="默认 FlyGEO"
            onChange={(e) => setIssuer(e.target.value)}
          />
        </label>
        <label>
          <input type="checkbox" checked={originals} onChange={(e) => setOriginals(e.target.checked)} />{" "}
          回答原文和来源
        </label>
        <label>
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> 人工核验备注
        </label>
        <label>
          <input type="checkbox" checked={retests} onChange={(e) => setRetests(e.target.checked)} />{" "}
          稿件标题与复测验收（含前后样本，发布网址随原文显示）
        </label>
        {mode==="fixed" && inventory.length>0 && <label>
          <input type="checkbox" checked={attach} onChange={e=>setAttach(e.target.checked)}/> 附上词库及未入题库的用户原话（{inventory.length} 行，先确认已脱敏）
        </label>}
        {originals && (
          <label>
            <input
              type="checkbox"
              checked={conversations}
              onChange={(e) => setConversations(e.target.checked)}
            />{" "}
            官方会话链接
          </label>
        )}
      </div>
      <p className="text-[var(--ink-2)]">
        包含全部题库问法（含未启用题）、核心词、长尾词、场景词、原话记录数、取样时间、模型、提及与核验结论。渠道未知的历史回答保留在明细，不计入覆盖。
        {mode === "live" && "授权范围也适用于后续新增数据。"}
        {!answered && "暂无已启用题目的实测数据，分享范围仅供核对。"}
      </p>
      {preview && (
        <div className="space-y-2 rounded-lg bg-[var(--panel-2)] p-4">
          <b>
            {issuer.trim() || "FlyGEO"} · {raw.brand} · {new Date().toLocaleDateString("zh-CN")}
          </b>
          <p>
            {raw.questions.length} 道问题 · 已测 {answered} / {target} 个启用问题与平台组合 · {days} 天后失效
          </p>
          <p>{reportPlatforms.filter(p => platformIds.includes(p.id)).map(p => p.name).join("、")}</p>
          <div className="max-h-64 overflow-y-auto break-words">
            {delivery.inventory?.map((r,i)=><p key={i} className="border-b py-2">{r.source} · {[r.raw,r.core,r.longTail,sceneWords(r).join("、"),r.text].filter(Boolean).join(" · ")}</p>)}
            {delivery.questions.map((q) => (
              <details key={q.text}>
                <summary className="cursor-pointer py-1">
                  {q.text} · {q.enabled ? "启用" : "候选"} · {q.samples.length} 份回答
                </summary>
                <p>
                  {q.core}　{q.longTail}　{sceneWords(q).join("、")}　{q.intent}　{q.originalCount ? "原话记录 "+q.originalCount+" 条" : ""}
                </p>
                {q.retests?.map((r, i) => (
                  <div key={i} className="border-t py-2">
                    <strong>
                      {r.title} · {r.citation} · {r.reason || "同条件可比"}
                    </strong>{" "}
                    {r.page}
                    {[...r.before, ...r.after].map((s, j) => (
                      <p key={j}>
                        {[
                          s.model,
                          s.date,
                          s.recommendation,
                          s.answer,
                          s.review?.note,
                          ...s.links,
                          ...s.providerLinks,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ))}
                  </div>
                ))}
                {q.samples.map((s, i) => (
                  <p className="whitespace-pre-wrap border-t border-[var(--border)] py-2" key={i}>
                    {[
                      s.platform,
                      s.model,
                      s.channel === "api" ? "模型 API" : s.channel === "official_web" ? "官网" : s.channel === "official_app" ? "应用" : "渠道未知",
                      s.recommendation,
                      s.date,
                      s.mentioned ? "提及" : "未提及",
                      s.answer,
                      s.review?.note,
                      s.conversation,
                      ...s.links,
                      ...s.providerLinks,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ))}
              </details>
            ))}
          </div>
        </div>
      )}
      {mode === "live" && live ? (
        <p>已有实时链接。如需更改授权，请先撤销旧链接。</p>
      ) : preview ? (
        <button
          className="fg-btn-primary px-4 py-2"
          disabled={busy}
          onClick={() =>
            run(
              () => manageLink(brandId, { action: "create", mode, days, ...options, data: delivery }),
              "已创建客户链接，尚未发送。",
            )
          }
        >
          确认创建{mode === "live" ? "实时看板" : "固定快照"}
        </button>
      ) : (
        <button
          className="fg-btn-secondary px-4 py-2"
          disabled={busy || !raw.questions.length || !platformIds.length}
          onClick={() => setPreview(true)}
        >
          预览分享内容
        </button>
      )}
      {!raw.questions.length && <p>先在题库添加监测问题，再创建分享。</p>}
      {links.some((r) => r.mode === "fixed") && (
        <p className="text-xs text-[var(--ink-2)]">
          有效固定快照 · 已登记验收 {accepted.length} / 已交付 {delivered.length}
          {delivered.length > 0 && "（" + Math.round((100 * accepted.length) / delivered.length) + "%）"}
          。由管理人凭客户回执登记，打开报表不计验收。编号仅管理人可见。
        </p>
      )}
      {links.map((r) => {
        const url = r.url || "/client-report/" + r.id;
        return (
          <div key={r.id} className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-3">
            <div className="grow">
              <b>
                {r.mode === "fixed" ? "固定快照" : "实时看板"} · 第 {r.revision} 版
              </b>
              　{new Date(r.date).toLocaleString("zh-CN")}
              <p className="text-xs text-[var(--ink-2)]">
                {r.options?.platformIds?.length ?? domesticReportIds.length} 个平台 · {r.options?.consumer ? "含应用及海外官网" : "仅 API 与国内官网"} ·{" "}
                {r.expires ? new Date(r.expires).toLocaleDateString("zh-CN") + " 到期" : "旧链接 · 长期有效"}{" "}
                · {r.options?.originals === false ? "隐藏原文" : "含原文"} · {r.opens ?? 0} 个外部浏览器打开 ·{" "}
                {r.evidence ?? 0} 个查看证据
              </p>
            </div>
            <a className="text-[var(--accent)]" target="_blank" rel="noreferrer" href={url}>
              打开报表 ↗
            </a>
            <button
              disabled={busy}
              onClick={async () => {
                const href = new URL(url, location.origin).href;
                try {
                  await navigator.clipboard.writeText(href);
                  setMessage("已复制客户链接");
                } catch {
                  setMessage(href);
                }
              }}
            >
              复制链接
            </button>
            {r.mode === "fixed" &&
              (r.receipt?.accepted ? (
                <span className="break-all text-xs">
                  已验收 · {r.receipt.reference} · {new Date(r.receipt.accepted).toLocaleDateString("zh-CN")}
                </span>
              ) : r.receipt ? (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const reference = String(new FormData(e.currentTarget).get("reference") ?? "").trim();
                    if (
                      reference &&
                      confirm("客户已确认此版，凭据编号为“" + reference + "”？登记后不可覆盖。")
                    )
                      void run(
                        () =>
                          manageLink(brandId, {
                            action: "accept",
                            id: r.id,
                            revision: r.revision,
                            reference,
                          }),
                        "已登记验收。",
                      );
                  }}
                >
                  <span className="text-xs">
                    已交付 · {new Date(r.receipt.delivered).toLocaleDateString("zh-CN")}
                  </span>
                  <input
                    className="fg-input max-w-48"
                    required
                    maxLength={64}
                    name="reference"
                    aria-label="验收凭据编号"
                    placeholder="凭据编号，勿填个人信息"
                  />
                  <button disabled={busy}>登记验收</button>
                </form>
              ) : (
                <button
                  disabled={busy}
                  onClick={() => {
                    if (confirm("确认您已将此固定快照交付给客户？此操作只登记交付，不会发送消息。"))
                      void run(
                        () => manageLink(brandId, { action: "deliver", id: r.id, revision: r.revision }),
                        "已登记交付。",
                      );
                  }}
                >
                  登记已交付
                </button>
              ))}
            {r.mode === "live" && (
              <button disabled={busy} onClick={() => run(() => syncReport(brandId), "实时看板已同步。")}>
                同步最新实测
              </button>
            )}
            <button
              className="text-[var(--down)]"
              disabled={busy}
              onClick={() => {
                if (confirm("撤销后此链接及所有历史版本都无法继续访问。已下载的文件不受影响。"))
                  void run(() => manageLink(brandId, { action: "revoke", id: r.id }), "链接已撤销。");
              }}
            >
              撤销
            </button>
          </div>
        );
      })}
      {links.length > 0 && (
        <button
          className="text-[var(--accent)]"
          disabled={busy}
          onClick={() => run(() => lookupReport(brandId, true), "已刷新有效链接。")}
        >
          刷新有效链接与访问统计
        </button>
      )}
      {message && (
        <p className="break-all" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
