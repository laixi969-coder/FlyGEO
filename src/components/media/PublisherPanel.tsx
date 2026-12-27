"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/business/client";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { readPublications } from "@/lib/geo/publisherClient";
import { impactLabel, outletImpact, type Impact } from "@/lib/geo/pressImpact";
import { compareSignal, hostOf, signalLabel, platformLabel, type FirstPlacements } from "@/lib/geo/firstPlacement";
import { publishIssue } from "@/lib/geo/publication";
import {
  money,
  publishers,
  submissionArticle,
  trackable,
  type CitationLead,
  type Cover,
  type Placement,
  type Publisher,
  type Publication,
  type PublishMode,
  type PublisherHome,
  type PublisherAccount,
  type PublishPreview,
} from "@/lib/geo/publishers";
import type { BrandProfile, GeoArticle } from "@/types/geo";

const path = "/api/geo/publishers";
const primary = "fg-btn-primary h-9 px-4 text-sm font-medium disabled:opacity-50";
const secondary = "fg-btn-secondary h-9 px-3 text-sm disabled:opacity-50";
const field = "fg-input h-9 w-full min-w-0 text-sm";
const link = "text-[var(--accent)] hover:underline";
const labels = { live: "正式发文", test: "接口测试", draft: "草稿" };
const options = Object.keys(publishers) as Publisher[];
type Props = {
  id: string;
  pick: (id: string) => void;
  first: FirstPlacements;
  impacts: Impact[];
  brand: BrandProfile;
  articles: GeoArticle[];
  ready: boolean;
};
type Results = { items: Placement[]; page: number; more: boolean };
type Preview = PublishPreview & { payload: Record<string, unknown>; article?: GeoArticle };
const errors = (e: unknown) => (e instanceof Error ? e.message : "未收到有效回执，请查原单");

export function PublisherPanel({ id, pick, first, impacts, brand, articles, ready }: Props) {
  const [provider, choose] = useState<Publisher>("matrix");
  const [home, setHome] = useState<PublisherHome>({ polling: false, accounts: [], orders: [] });
  const [busy, setBusy] = useState(false);
  const [message, say] = useState("");
  const [trialAccepted, acceptTrial] = useState(false);
  const [remoteBrands, setRemoteBrands] = useState<{ id: string; name: string }[]>([]);
  const [remoteBrand, setRemoteBrand] = useState("");
  const [leads, setLeads] = useState<CitationLead[]>();
  const [mediaType, setMediaType] = useState("website");
  const [slot, select] = useState<Placement>();
  const [cover, chooseCover] = useState<Cover>();
  const [library, setLibrary] = useState<{ items: Cover[]; page: number; more: boolean }>();
  const [query, setQuery] = useState("");
  const [geo, filter] = useState(true);
  const [max, budget] = useState("");
  const [results, show] = useState<Results>();
  const [preview, setPreview] = useState<Preview>();
  const [confirmed, confirm] = useState(false);
  const [configure, edit] = useState(false);
  const [balance, amount] = useState<number>();
  const [pollError, warning] = useState("");
  const polling = useRef(false);
  const demo = brand.id === DEMO_BRAND_ID;
  const readOnly = typeof document !== "undefined" && document.documentElement.dataset.view === "preview";
  const account = home.accounts.find((c) => c.provider === provider);
  const wx = provider === "wechat";
  const unicorn = provider === "unicorn";
  const paid = provider === "matrix" || unicorn;
  const article = articles.find((a) => a.id === id);
  const issue = publishIssue(article, brand);
  const proof = slot && outletImpact(impacts, article?.targetPrompt, slot.name, slot.sample);
  const signal = first.signals.get(hostOf(slot?.sample));
  const trial = paid && !proof && !article?.publishedUrl ? signal?.trial : undefined;
  const brandId = brand.id;
  const reload = useCallback(async () => {
    setHome(await readPublications(brandId));
  }, [brandId]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setQuery(params.get("outlet") || "");
    if (params.get("provider") === "unicorn") choose("unicorn");

    if (ready && !demo && document.documentElement.dataset.view !== "preview")
      void reload().catch((e) => say(errors(e)));
  }, [ready, demo, reload]);

  useEffect(() => {
    if (!ready || !home.polling) return;
    const active = home.orders.filter(
      (o) =>
        trackable(o) &&
        home.accounts.some(
          (a) => a.provider === o.provider && (o.provider !== "wechat" || o.destination === a.site),
        ),
    );
    if (!active.length) return;
    let closed = false;
    const poll = async () => {
      if (polling.current || document.hidden || busy) return;
      polling.current = true;
      try {
        if (!closed) {
          warning("");
          await reload();
        }
      } catch (e) {
        if (!closed) warning(errors(e));
      } finally {
        polling.current = false;
      }
    };
    const timer = setInterval(poll, 30000);
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [home, ready, brandId, busy, reload]);

  function call<T>(action: string, values: Record<string, unknown> = {}) {
    return api<T>(path, { action, brand: brandId, provider, ...values });
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    say("");
    try {
      await fn();
    } catch (e) {
      say(errors(e));
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setLeads(undefined);
    chooseCover(undefined);
    setLibrary(undefined);
    select(undefined);
    show(undefined);
    setPreview(undefined);
    confirm(false);
    say("");
  }
  async function search(page: number) {
    reset();
    if (unicorn) {
      const options = await call<{ id: string; name: string }[]>("brands");
      setRemoteBrands(options);
      if (!options.some((o) => o.id === remoteBrand)) setRemoteBrand("");
    }
    show(await call<Results>("search", { page, q: query, geo, max, mediaType }));
  }
  async function covers(page: number) {
    chooseCover(undefined);
    setLibrary(await call("covers", { page }));
  }
  async function prepare(mode: PublishMode) {
    confirm(false);
    acceptTrial(false);
    const chosen = mode === "test" ? undefined : article;
    const payload = {
      impact: paid && chosen ? proof : undefined,
      trial: chosen ? trial : undefined,
      brandName: paid && chosen && proof ? brand.name : undefined,
      mode,
      article: chosen && submissionArticle(chosen),
      slot,
      cover: cover?.id,
      remoteBrand: unicorn ? remoteBrand : undefined,
    };
    const data = await call<PublishPreview>("prepare", payload);
    amount(data.balance);
    setPreview({ ...data, payload, article: chosen });
  }
  async function submit(p: Preview) {
    if (
      !confirmed ||
      (paid && p.order.mode === "live" && !proof && !(trial && trialAccepted && p.order.trial)) ||
      (p.article && (issue || article !== p.article))
    )
      return;
    setPreview(undefined);
    confirm(false);
    try {
      const receipt = await call<Publication>("submit", {
        ...p.payload,
        ticket: p.ticket,
        confirm: p.order.mode,
        maxFen: p.order.fen,
        acceptSettlement: unicorn && confirmed,
        acceptTrial: !!p.order.trial && trialAccepted,
      });
      say(receipt.note);
    } finally {
      amount(undefined);
      await reload();
    }
  }
  const order = preview?.order;
  const unproven = paid && order?.mode === "live" && !proof && !order.trial;
  const insufficient = order?.mode === "live" && paid && (preview?.balance ?? 0) < order.fen;
  const changed =
    !!preview?.article &&
    (!!issue ||
      preview.article !== article ||
      (paid &&
        (JSON.stringify(proof) !== JSON.stringify(preview.payload.impact) ||
          JSON.stringify(trial) !== JSON.stringify(preview.payload.trial))));
  const modes: PublishMode[] = unicorn ? ["live"] : paid ? ["test", "live"] : ["draft", "live"];
  return (
    <section id="publish" className="fg-card scroll-mt-20 space-y-4 p-5 text-sm text-[var(--ink-1)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">发文接口与回执</h2>
        <span className="text-xs text-[var(--ink-3)]">仅当前品牌 · 密钥在服务端加密保存</span>
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {options.map((p) => (
          <button
            key={p}
            disabled={busy}
            aria-pressed={provider === p}
            onClick={() => {
              choose(p);
              setRemoteBrands([]);
              setRemoteBrand("");
              setMediaType("website");
              edit(false);
              reset();
              amount(undefined);
            }}
            className={
              "rounded-xl border p-3 text-left " +
              (provider === p ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)]")
            }
          >
            <span className="flex flex-wrap items-center justify-between gap-1 font-semibold">
              {publishers[p]}
              <span className="text-xs font-normal">
                {home.accounts.some((c) => c.provider === p) ? "已接入" : "待接入"}
              </span>
            </span>
            <span className="mt-1 block text-xs text-[var(--ink-2)]">
              {p === "unicorn"
                ? "网站与自媒体"
                : p === "matrix"
                  ? "媒体库 · 按篇报价"
                  : p === "wechat"
                    ? "公众号图文 · 不群发"
                    : "自有站点 · 图文"}
            </span>
          </button>
        ))}
      </div>
      {unicorn ? (
        <div className="space-y-1 text-xs leading-5 text-[var(--ink-2)]">
          <a className={link} target="_blank" rel="noreferrer" href="https://geo.yueyuezi.com/dashboard/api-keys">
            获取账户 API Key ↗
          </a>
          {" · "}
          <a
            className={link}
            target="_blank"
            rel="noreferrer"
            href="https://geo-docs.yueyuezi.com/intergration/api-doc"
          >
            查看媒体发稿协议 ↗
          </a>
          <p>
            需在供应商工作区已有启用品牌。单篇按供应商收到 DOCX
            时的价格扣账户钱包余额，不提供测试单或硬性限价。只接受固定上限时请选媒体矩阵。
          </p>
        </div>
      ) : paid ? (
        <p className="text-xs leading-5 text-[var(--ink-2)]">
          <a className={link} href="https://meitijuzhen.com/register" target="_blank" rel="noreferrer">
            注册并获取 API Key ↗
          </a>
          {" · "}
          <a className={link} href="https://meitijuzhen.com/login" target="_blank" rel="noreferrer">
            供应商控制台 ↗
          </a>
          {" · "}
          <a className={link} href="https://meitijuzhen.com/docs/api" target="_blank" rel="noreferrer">
            发稿规则 ↗
          </a>
          <br />
          未充值可累计查 100 条媒体。供应商要求充值到账后才能交测试单，标准接口首次正式下单需充值 ¥1,000
          起。费用由供应商收取，FlyGEO 不自动充值。发文后是否被 AI 引用需复测。
        </p>
      ) : wx ? (
        <p className="text-xs leading-5 text-[var(--ink-2)]">
          <a className={link} href="https://mp.weixin.qq.com/" target="_blank" rel="noreferrer">
            微信公众平台 ↗
          </a>
          {" · "}请填写有接口权限的公众号凭据，并按微信要求配置出口 IP
          白名单。验证账号后可从永久素材选封面。公开发文将新建图文并提交发布，不群发消息。
        </p>
      ) : (
        <p className="text-xs text-[var(--ink-2)]">
          {provider === "wordpress"
            ? "请用有发文权限的站点账号，在用户资料中生成应用程序密码。请勿填写登录密码。"
            : "在 Ghost 自定义集成中获取 Admin API Key。"}{" "}
          只读验证通过后可先存草稿。
        </p>
      )}
      {readOnly ? (
        <p>客户视角仅供查看。</p>
      ) : demo ? (
        <p>演示品牌不会接入真实账号。请切换到自己的品牌。</p>
      ) : !ready ? (
        <p>等待工作区可用后接入。</p>
      ) : (
        <>
          {account && (
            <div className="flex flex-wrap items-center gap-2">
              <strong className="mr-auto break-all">
                {account.site} {balance !== undefined && " · 余额 " + money(balance)}
              </strong>
              <button
                disabled={busy}
                className={secondary}
                onClick={() =>
                  run(async () => {
                    const v = await call<PublisherAccount>("verify");
                    amount(v.balance);
                    say("当前账号验证通过");
                  })
                }
              >
                {paid ? "查余额" : "重新验证"}
              </button>
              <button
                className={secondary}
                disabled={busy}
                onClick={() => {
                  reset();
                  edit(!configure);
                }}
              >
                {configure ? "收起" : "管理账号"}
              </button>
            </div>
          )}
          {!account || configure ? (
            <form
              key={provider}
              autoComplete="off"
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  values = Object.fromEntries(new FormData(form));
                form.reset();
                void run(async () => {
                  const info = await call<PublisherAccount>("connect", values);
                  amount(info.balance);
                  setRemoteBrand("");
                  setRemoteBrands([]);
                  edit(false);
                  reset();
                  await reload();
                  say("账号验证通过，已保存");
                });
              }}
            >
              <div className="flex flex-wrap gap-2">
                {unicorn && (
                  <input
                    name="workspace"
                    className={field + " flex-1 basis-44"}
                    placeholder="工作区 ID（可选）"
                    aria-label="独角兽工作区"
                  />
                )}
                {!paid && !wx && (
                  <input
                    required
                    type="url"
                    name="site"
                    aria-label="站点地址"
                    className={field + " flex-1 basis-56"}
                    placeholder="https://站点域名"
                  />
                )}
                {(provider === "wordpress" || wx) && (
                  <input
                    required
                    name="user"
                    aria-label={wx ? "公众号 AppID" : "站点用户名"}
                    className={field + " flex-1 basis-36"}
                    placeholder={wx ? "公众号 AppID" : "站点用户名"}
                  />
                )}
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  name="key"
                  aria-label="发文密钥"
                  className={field + " flex-1 basis-56"}
                  placeholder={
                    paid
                      ? unicorn
                        ? "独角兽 API Key"
                        : "媒体矩阵 API Key"
                      : wx
                        ? "公众号 AppSecret"
                        : provider === "wordpress"
                          ? "应用程序密码"
                          : "Admin API Key（id:secret）"
                  }
                />
                <button className={primary} disabled={busy}>
                  {account ? "验证并替换" : "验证并接入"}
                </button>
              </div>
              {account && (
                <button
                  type="button"
                  className={link + " text-xs"}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await call("forget");
                      edit(false);
                      reset();
                      amount(undefined);
                      await reload();
                    })
                  }
                >
                  移除密钥并暂停查单，保留历史记录
                </button>
              )}
            </form>
          ) : preview && order ? (
            <div className="space-y-3 rounded-xl border border-[var(--border-strong)] p-4">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {labels[order.mode]} · {order.destination}
                  {preview.remoteName && " · 归属品牌 " + preview.remoteName}
                </strong>
                {paid && (
                  <span>
                    {order.mode === "test" ? "不扣款" : (unicorn ? "实时参考价 " : "单篇上限 ") + money(order.fen)}{" "}
                    · 余额 {money(preview.balance ?? 0)}
                  </span>
                )}
              </div>
              {wx && cover && <p className="break-all">封面 · {cover.name}</p>}
              <h3 className="break-words font-semibold">{order.title}</h3>
              <iframe
                sandbox=""
                title="发文正文预览"
                className="h-56 w-full rounded-lg bg-white"
                srcDoc={
                  '<meta charset="utf-8"><style>body{padding:4px 14px;line-height:1.7;font-size:14px;overflow-wrap:anywhere}</style>' +
                  preview.html
                }
              />
              <p className="text-xs text-[var(--ink-3)]">
                本地预览，确认后发送标题与正文。预览有效至 {new Date(preview.expires).toLocaleTimeString()}。
                {paid && "媒体可能调整排版与链接。"}
                {unicorn && " 按预览文字生成 DOCX，实际排版以供应商解析为准。"}
              </p>
              {order.trial && (
                <div className="rounded-xl bg-[var(--accent-soft)] p-3">
                  <strong>
                    单篇首投 · {order.trial.host} · {platformLabel(order.trial.platform)}
                  </strong>
                  <p>{article?.targetPrompt}</p>
                  <p>
                    只验证过同题来源和媒体公开样例，尚无本品牌投放效果。该问题在此域名只开放一次付费首投，回链后需复测。
                  </p>
                  <label className="mt-2 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={trialAccepted}
                      onChange={(e) => acceptTrial(e.target.checked)}
                    />
                    我接受首次试投可能没有新增引用或获荐
                  </label>
                </div>
              )}
              {unproven ? (
                <div role="alert" className="text-sm">
                  {article?.publishedUrl
                    ? "当前稿件已有发布链接。请使用独立的新稿，保留原稿复测。"
                    : signal
                      ? "只有本地来源线索，请用托管访客采样或官方联网接口重新采集同题凭据。"
                      : "缺少该媒体的同题来源或复投依据。"}
                  暂不付费。
                  <a className={link} href="#press">
                    查看复投依据
                  </a>
                </div>
              ) : insufficient || changed ? (
                <p role="alert">
                  {changed ? "稿件已更改，请重新预览" : "余额不足，未下单。充值到账后请重新预览。"}
                </p>
              ) : (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
                  {order.mode === "test"
                    ? "仅发送系统测试稿，不交媒体"
                    : order.mode === "draft"
                      ? "确认只保存草稿"
                      : paid
                        ? unicorn
                          ? "我接受下单时重新计价及扣款，最终价格可能高于 " + money(order.fen)
                          : "同意向该媒体投稿，最高支出 " + money(order.fen)
                        : wx
                          ? "确认提交公众号公开发布，不群发"
                          : "确认在该站点公开发布"}
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                <button className={secondary} disabled={busy} onClick={() => setPreview(undefined)}>
                  返回修改
                </button>
                <button
                  disabled={
                    busy || unproven || (!!order.trial && !trialAccepted) || !confirmed || insufficient || changed
                  }
                  className={primary}
                  onClick={() => run(() => submit(preview))}
                >
                  {order.mode === "test"
                    ? "提交测试单"
                    : order.mode === "draft"
                      ? "保存草稿"
                      : paid
                        ? unicorn
                          ? "按供应商结算价下单"
                          : "确认付费下单 " + money(order.fen)
                        : "确认公开发文"}
                </button>
              </div>
            </div>
          ) : (
            <>
              {wx && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button className={secondary} disabled={busy} onClick={() => run(() => covers(1))}>
                      选择公众号封面
                    </button>
                    {library && (
                      <>
                        <button
                          className={secondary}
                          disabled={busy || library.page <= 1}
                          onClick={() => run(() => covers(library.page - 1))}
                        >
                          上一页
                        </button>
                        <button
                          className={secondary}
                          disabled={busy || !library.more}
                          onClick={() => run(() => covers(library.page + 1))}
                        >
                          下一页
                        </button>
                      </>
                    )}
                  </div>
                  {library && (
                    <div className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-4">
                      {library.items.length === 0 && <p>暂无图片，请先在公众号添加永久封面素材。</p>}
                      {library.items.map((item) => (
                        <label
                          key={item.id}
                          className="cursor-pointer break-all rounded-lg border border-[var(--border)] p-2 text-xs"
                        >
                          {item.url && (
                            <img
                              src={item.url}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="mb-1 h-20 w-full rounded object-contain"
                            />
                          )}
                          <input
                            type="radio"
                            name="cover"
                            disabled={busy}
                            checked={item === cover}
                            onChange={() => chooseCover(item)}
                          />{" "}
                          {item.name}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {paid && (
                <>
                  <form
                    className="flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(() => search(1));
                    }}
                  >
                    <input
                      className={field + " flex-1 basis-48"}
                      aria-label="媒体名称"
                      placeholder="按媒体名称搜索"
                      value={query}
                      onChange={(e) => {
                        reset();
                        setQuery(e.target.value);
                      }}
                    />
                    <input
                      className={field + " max-w-36"}
                      type="number"
                      step="0.01"
                      min="0.01"
                      aria-label="单篇预算"
                      placeholder="单篇上限 ¥"
                      value={max}
                      onChange={(e) => {
                        reset();
                        budget(e.target.value);
                      }}
                    />
                    <select
                      aria-label="媒体类型"
                      className={field + " max-w-40"}
                      value={mediaType}
                      onChange={(e) => {
                        reset();
                        setMediaType(e.target.value);
                      }}
                    >
                      <option value="website">网站新闻媒体</option>
                      {unicorn ? (
                        <option value="wemedia">自媒体</option>
                      ) : (
                        <option value="all">全部图文渠道</option>
                      )}
                    </select>
                    {!unicorn && (
                      <label className="text-xs">
                        <input
                          type="checkbox"
                          checked={geo}
                          onChange={(e) => {
                            reset();
                            filter(e.target.checked);
                          }}
                        />{" "}
                        仅供应商标注 GEO 可发
                      </label>
                    )}
                    <button className={secondary} disabled={busy}>
                      查实时媒体库
                    </button>
                  </form>
                  {results &&
                    unicorn &&
                    (remoteBrands.length ? (
                      <select
                        aria-label="供应商品牌"
                        value={remoteBrand}
                        disabled={busy}
                        onChange={(e) => {
                          setLeads(undefined);
                          setRemoteBrand(e.target.value);
                        }}
                        className={field}
                      >
                        <option value="">请选择此次发稿对应的独角兽品牌</option>
                        {remoteBrands.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} · {b.id.slice(-6)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p>此工作区没有已启用的品牌，请先到独角兽后台配置品牌。</p>
                    ))}
                  {results && unicorn && remoteBrand && (
                    <div className="space-y-2">
                      <button
                        className={secondary}
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            setLeads(await call<CitationLead[]>("citations", { remoteBrand }));
                          })
                        }
                      >
                        读取所选品牌近 30 天引用
                      </button>
                      {leads && (
                        <details className="text-xs leading-5">
                          <summary className="cursor-pointer">
                            {leads.length} 条独角兽引用记录 · 按原文、平台和话题去重，仅供选题
                          </summary>
                          <div className="max-h-48 overflow-auto">
                            {leads.map((l, i) => (
                              <p className="break-words" key={i}>
                                <a target="_blank" rel="noreferrer" href={l.url} className={link}>
                                  {new URL(l.url).hostname} ↗
                                </a>{" "}
                                · {l.platform} · {l.keyword} · 引用 {l.count} 次
                              </p>
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                  {paid && (
                    <p className="text-xs leading-5">
                      {proof
                        ? impactLabel(proof)
                        : trial && signal
                          ? "可申请单篇首投 · " + signalLabel(signal)
                          : "同题来源优先。首投需最近 30 天的同题采样凭据和可读样例，复投需获荐提升。"}
                    </p>
                  )}
                  {results && (
                    <div className="space-y-2">
                      <div className="max-h-72 divide-y divide-[var(--border)] overflow-y-auto">
                        {!results.items.length && <p className="py-3">本页无匹配图文媒体。试试简称或放宽预算。</p>}
                        {[...results.items]
                          .sort(
                            (a, b) =>
                              compareSignal(
                                first.signals.get(hostOf(a.sample)),
                                first.signals.get(hostOf(b.sample)),
                              ) || a.fen - b.fen,
                          )
                          .map((item) => (
                            <label
                              key={item.model_id + ":" + item.rid}
                              className="flex cursor-pointer items-center gap-3 py-3"
                            >
                              <input
                                type="radio"
                                name="outlet"
                                disabled={busy}
                                checked={slot === item}
                                onChange={() => select(item)}
                              />
                              <span className="min-w-0 flex-1 break-words">
                                {item.name}{" "}
                                {item.sample && (
                                  <a
                                    href={item.sample}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={link + " text-xs"}
                                  >
                                    查看供应商样例 ↗
                                  </a>
                                )}
                                <small className="block text-[var(--ink-3)]">{item.details}</small>
                                {first.signals.has(hostOf(item.sample)) && (
                                  <small className={link + " block"}>
                                    {signalLabel(first.signals.get(hostOf(item.sample))!)}
                                  </small>
                                )}
                                {item.sample &&
                                  leads
                                    ?.filter((l) => new URL(l.url).hostname === new URL(item.sample!).hostname)
                                    .slice(0, 3)
                                    .map((l, i) => (
                                      <small key={i} className="block">
                                        独角兽 · {l.url === item.sample ? "同页" : "同域线索"} · {l.platform} ·{" "}
                                        {l.keyword} ·{" "}
                                        <a target="_blank" rel="noreferrer" className={link} href={l.url}>
                                          引用 {l.count} 次 ↗
                                        </a>
                                      </small>
                                    ))}
                                {outletImpact(impacts, article?.targetPrompt, item.name, item.sample) && (
                                  <small className={link}>有同题复投依据</small>
                                )}
                              </span>
                              <strong>{money(item.fen)}</strong>
                            </label>
                          ))}
                      </div>
                      <div className="flex items-center justify-end gap-2 text-xs">
                        <button
                          className={secondary}
                          disabled={busy || results.page <= 1}
                          onClick={() => run(() => search(results.page - 1))}
                        >
                          上一页
                        </button>
                        第 {results.page} 页
                        <button
                          className={secondary}
                          disabled={busy || !results.more}
                          onClick={() => run(() => search(results.page + 1))}
                        >
                          下一页
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="发文稿件"
                  className={field + " flex-1 basis-52"}
                  value={article?.id || ""}
                  disabled={busy}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="">选择当前品牌稿件</option>
                  {articles.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} · 第 {a.revision ?? 1} 版
                    </option>
                  ))}
                </select>
                {modes.map((mode) => (
                  <button
                    key={mode}
                    className={mode === "live" ? primary : secondary}
                    disabled={
                      busy ||
                      (unicorn && !remoteBrand) ||
                      (wx && !cover) ||
                      (paid && !slot) ||
                      (mode !== "test" && !!issue)
                    }
                    onClick={() => run(() => prepare(mode))}
                  >
                    {mode === "live"
                      ? paid
                        ? "核价并预览"
                        : "预览公开发文"
                      : mode === "draft"
                        ? "预览草稿"
                        : "预览测试单"}
                  </button>
                ))}
              </div>
              {issue && (
                <p className="text-xs text-[var(--ink-2)]">
                  {issue} ·{" "}
                  <Link className={link} href={id ? "/content?article=" + encodeURIComponent(id) : "/content"}>
                    前往稿件工坊 →
                  </Link>
                </p>
              )}
            </>
          )}
        </>
      )}
      {(busy || message) && (
        <p role="status" className="break-words rounded-lg bg-[var(--panel-2)] p-3 text-xs">
          {busy ? "正在核对，请稍候…" : message}
        </p>
      )}
      {home.orders.length > 0 && (
        <div className="space-y-2 border-t border-[var(--border)] pt-4">
          <h3 className="font-semibold">
            发文回执{" "}
            <small className="font-normal text-[var(--ink-3)]">
              {home.polling ? "服务端自动查单 7 天 · 仅限媒体和微信已受理任务" : "后台查询已停用，可点查原单更新"}
            </small>
          </h3>
          {pollError && <p role="status">{pollError}</p>}
          <div className="max-h-80 divide-y divide-[var(--border)] overflow-y-auto">
            {home.orders.map((o) => (
              <div key={o.id} className="flex flex-wrap items-center gap-2 py-3">
                <div className="min-w-0 flex-1 basis-56 break-words">
                  <strong>{o.title}</strong> · {o.destination}
                  <p className="mt-1 text-xs">
                    {o.trial ? "单篇首投 · " + o.trial.host : labels[o.mode]} · {o.note}{" "}
                    {o.provider === "matrix" && o.mode === "live" && " · 单价 " + money(o.fen)}
                    {o.provider === "unicorn" &&
                      " · " + (o.chargedFen == null ? "预览价 " + money(o.fen) : "成交价 " + money(o.chargedFen))}
                  </p>
                  <p className="mt-1 break-all text-xs text-[var(--ink-3)]">
                    {new Date(o.created).toLocaleString()} · {o.id} {o.remoteId}{" "}
                    {o.draftId && " · 草稿 " + o.draftId}
                  </p>
                </div>
                {trackable(o) && home.accounts.some((c) => c.provider === o.provider) && (
                  <button
                    className={secondary}
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await call("refresh", { provider: o.provider, id: o.id });
                        warning("");
                        await reload();
                      })
                    }
                  >
                    查原单
                  </button>
                )}
                {o.links.map((url, i) => (
                  <a key={url} href={url} className={link} target="_blank" rel="noreferrer">
                    发布链接 {i + 1} ↗
                  </a>
                ))}
                {o.links.length > 0 && (
                  <Link href="/effect" className={link}>
                    跟踪引用
                  </Link>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
