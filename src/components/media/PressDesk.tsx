"use client";
import { useState, useEffect } from "react";
import { creatorSites, pressSites, type Listing, type Creator, type Portal } from "@/data/press";
import snapshot from "@/data/pressSnapshot.json";
import { articleDocx, toutiaoRss } from "@/lib/geo/pressFiles";
import { downloadAssistant, downloadPress, notePack } from "@/lib/geo/pressDownloads";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { publishIssue } from "@/lib/geo/publication";
import { impactLabel, outletImpact, topicHosts, type Impact } from "@/lib/geo/pressImpact";
import type { BrandProfile, GeoArticle, ProbeResult } from "@/types/geo";

const items = snapshot.items as Listing[];
const primary = "fg-btn-primary h-9 px-4 text-sm disabled:opacity-50";
const btn = "fg-btn-secondary h-9 px-3 text-sm disabled:opacity-50";
const field = "fg-input h-9 min-w-0 w-full text-sm";
const link = "font-medium text-[var(--accent)] hover:underline";
const subtle = "text-xs leading-5 text-[var(--ink-3)]";
const tab = (selected: boolean) => (selected ? primary : btn);
const sites = { ...creatorSites, ...pressSites };
type Target = keyof typeof sites;
type Props = {
  brand: BrandProfile;
  articles: GeoArticle[];
  ready: boolean;
  probes: ProbeResult[];
  impacts: Impact[];
};
export function PressDesk({ brand, articles, ready, probes, impacts }: Props) {
  const [news, setNews] = useState(false);
  const [site, choose] = useState<Target>("baijiahao");
  const [portal, setPortal] = useState<Portal | "">("");
  const [id, pick] = useState("");
  const [query, search] = useState("");
  const [budget, limit] = useState("");
  const [show, filter] = useState("proven");
  const [published, time] = useState("");
  const [notice, say] = useState("");
  const [busy, run] = useState(false);
  const [selected, select] = useState<Listing>();
  const [job, stage] = useState<{ article: GeoArticle; ticket: string; site: Target }>();
  const [preview, readOnly] = useState(true);
  useEffect(() => {
    readOnly(document.documentElement.dataset.view === "preview");
    const params = new URLSearchParams(location.search);
    pick(params.get("article") || "");
    const q = params.get("outlet");
    if (q) {
      setNews(true);
      search(q);
      choose("hezi");
      filter("sample");
    }
  }, []);
  const article = articles.find((a) => a.id === id);
  const prompt = article?.targetPrompt;
  const hosts = topicHosts(brand.id, prompt, probes);
  const proof = impacts.filter((x) => !article || x.prompt === prompt);
  const rows = items
    .filter(
      (r) =>
        (!portal || portal === r.site) &&
        (!budget || (r.price !== undefined && r.price <= Number(budget))) &&
        (r.name + " " + pressSites[r.site].name + " " + (r.sample ? new URL(r.sample).hostname : ""))
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .map((r) => {
      const host = r.readable && r.sample ? new URL(r.sample).hostname : "";
      const match = host && outletImpact(proof, prompt, r.name, r.sample);
      return { r, host, match, engines: hosts.get(host) };
    })
    .filter(
      (x) =>
        show === "all" ||
        (show === "sample" && x.host) ||
        (show === "signal" && x.engines) ||
        (show === "proven" && x.match),
    )
    .sort((a, b) => Number(!!b.match) - Number(!!a.match) || (b.engines?.size ?? 0) - (a.engines?.size ?? 0));
  const current = sites[site];
  const merchant = news ? pressSites[site as Portal] : undefined;
  const issue =
    !ready || preview || brand.id === DEMO_BRAND_ID
      ? "请在可编辑的自有品牌中准备稿件"
      : publishIssue(article, brand);
  const canStage = !news || (selected?.readable && !!outletImpact(proof, prompt, selected.name, selected.sample));
  const staged = job && job.site === site && job.article === article && !issue && canStage;
  function reset() {
    stage(undefined);
    say("");
    select(undefined);
  }
  async function act(fn: () => unknown, message: string) {
    run(true);
    say("");
    try {
      await fn();
      say(message);
    } catch (e) {
      say(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      run(false);
    }
  }
  function switchTo(paid: boolean) {
    reset();
    setNews(paid);
    choose(paid ? portal || "hezi" : "baijiahao");
  }
  function url(provider: string) {
    return (
      "/media?" + new URLSearchParams({ provider, article: id, outlet: selected?.name || query }) + "#publish"
    );
  }
  return (
    <section id="press" className="fg-card min-w-0 space-y-4 p-4 sm:p-5 scroll-mt-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">按目标问题选信源</h2>
        <div className="flex flex-wrap gap-2">
          <button className={tab(!news)} aria-pressed={!news} onClick={() => switchTo(false)}>
            自有账号
          </button>
          <button className={tab(news)} aria-pressed={news} onClick={() => switchTo(true)}>
            新闻媒体
          </button>
        </div>
      </div>
      <select
        className={field}
        aria-label="按稿件匹配目标问题"
        value={id}
        onChange={(e) => {
          reset();
          pick(e.target.value);
          time("");
        }}
      >
        <option value="">选择稿件，匹配本品牌的同题实测</option>
        {articles.map((a) => (
          <option key={a.id} value={a.id}>
            {a.title}
          </option>
        ))}
      </select>
      <div className="space-y-2 rounded-xl bg-[var(--accent-soft)] p-4 text-sm leading-6 break-words">
        {prompt && <div className="font-medium">{prompt}</div>}
        <strong>
          {proof.length
            ? new Set(proof.map((x) => x.url)).size + " 个发布页出现持续获荐提升"
            : "暂无满足复投条件的发布页，建议先从自有账号验证"}
        </strong>
        {proof.map((x) => (
          <div key={x.articleId + x.engine}>
            <a href={x.url} className={link} target="_blank" rel="noreferrer">
              {x.channel || new URL(x.url).hostname} ↗
            </a>
            {" · "}
            {impactLabel(x)}
            {" · "}
            <a className={link} href={"/effect#article-" + encodeURIComponent(x.articleId)}>
              查看复测
            </a>
            {!article && <p>{x.prompt}</p>}
          </div>
        ))}
        <p className={subtle}>
          先做
          <a className={link} href="/probes">
            同题基线
          </a>
          ，再登记原文并
          <a className={link} href="/effect">
            定期复测
          </a>
          。每轮同一引擎至少 3
          个样本，最近两轮至少相隔一天，每轮同一引擎均引用原文并明确推荐，获荐率均高于基线。最近一轮限 30
          天内。付款前复核原文，变化不能单独归因于发稿。
        </p>
      </div>
      {news ? (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <select
              className={field}
              aria-label="发稿服务商"
              value={portal}
              onChange={(e) => {
                reset();
                const value = e.target.value as Portal | "";
                setPortal(value);
                choose(value || "hezi");
              }}
            >
              <option value="">全部公开目录</option>
              {Object.entries(pressSites).map(([k, s]) => (
                <option key={k} value={k}>
                  {s.name}
                </option>
              ))}
            </select>
            <input
              type="search"
              className={field}
              aria-label="查找样例媒体"
              placeholder="媒体名或域名"
              value={query}
              onChange={(e) => {
                reset();
                search(e.target.value);
              }}
            />
            <select
              className={field}
              value={show}
              aria-label="媒体证据"
              onChange={(e) => {
                reset();
                filter(e.target.value);
              }}
            >
              <option value="proven">仅可复投</option>
              <option value="signal">同题同域引用线索</option>
              <option value="sample">可读样例</option>
              <option value="all">全部待核实刊位</option>
            </select>
            <input
              className={field}
              type="number"
              min="0"
              placeholder="最高参考价（元）"
              aria-label="最高参考价"
              value={budget}
              onChange={(e) => {
                reset();
                limit(e.target.value);
              }}
            />
          </div>
          <p className={subtle}>
            {snapshot.at.slice(0, 10)} 公开目录快照 · 匹配 {rows.length} / {items.length}{" "}
            条。供应商名称、样例和参考价均需复核，收录宣传不计作实测。
          </p>
          {rows.length ? (
            <div className="max-h-80 overflow-auto divide-y divide-[var(--border)]">
              {rows.map(({ r, host, match, engines }) => (
                <div
                  key={r.site + r.name}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1 basis-56 break-words">
                    <div className="font-medium">
                      {r.name} · {pressSites[r.site].name} · {r.price ? "参考 ¥" + r.price : "登录询价"}
                    </div>
                    <div className={subtle}>
                      {match
                        ? impactLabel(match)
                        : engines
                          ? "同题同域线索 · " + [...engines].join("、") + " · 尚未验证该刊位"
                          : host
                            ? "样例可读 · 缺少获荐提升证据"
                            : "样例未通过网页初筛"}
                    </div>
                    {host && (
                      <a className={link + " break-all text-xs"} target="_blank" rel="noreferrer" href={r.sample}>
                        样例 · {host} ↗
                      </a>
                    )}
                  </div>
                  <button
                    className={tab(selected === r)}
                    onClick={() => {
                      reset();
                      select(r);
                      choose(r.site);
                    }}
                  >
                    {selected === r ? "已选" : match ? "核对刊位" : "查看渠道"}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg bg-[var(--panel-2)] p-3 text-sm">
              {show === "proven"
                ? article
                  ? "本题尚无匹配的复投刊位。"
                  : "先选择目标稿件，再匹配历史发布记录。"
                : "没有符合当前条件的刊位。"}
              <button
                className={link + " ml-2"}
                onClick={() => {
                  reset();
                  filter("sample");
                  search("");
                  limit("");
                }}
              >
                浏览可读样例
              </button>
            </div>
          )}
          <p className="flex flex-wrap gap-4 text-sm">
            <a className={link} href={url("matrix")}>
              媒体矩阵实时核价 →
            </a>
            <a className={link} href={url("unicorn")}>
              独角兽实时核价 →
            </a>
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {Object.entries(creatorSites).map(([key, target]) => (
            <button
              key={key}
              className={tab(site === key)}
              aria-pressed={site === key}
              onClick={() => {
                reset();
                choose(key as Creator);
              }}
            >
              {target.name}
            </button>
          ))}
        </div>
      )}
      {(!news || portal || selected) && (
        <>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <strong>
                {current.name} {selected?.name}
              </strong>
              <a className={link} href={current.url} target="_blank" rel="noreferrer">
                打开官方后台 ↗
              </a>
              {merchant && (
                <>
                  <a className={link} href={selected?.detail || merchant.catalog} target="_blank" rel="noreferrer">
                    核对官网刊位 ↗
                  </a>
                  <a className={link} href={merchant.guide} target="_blank" rel="noreferrer">
                    接入说明 ↗
                  </a>
                </>
              )}
            </div>
            <p className={subtle}>
              {current.note} {news && !canStage && "缺少该刊位的复投证据，仅供查阅，暂不转交稿件。"}
            </p>
          </div>
          {canStage && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {site !== "rednote" ? (
                  <button
                    disabled={!!issue || busy}
                    className={primary}
                    onClick={() => {
                      stage(staged ? undefined : { article: article!, site, ticket: crypto.randomUUID() });
                      say("");
                    }}
                  >
                    {staged ? "取消填稿" : "准备自动填稿"}
                  </button>
                ) : (
                  <button
                    disabled={!!issue || busy}
                    className={primary}
                    onClick={() => act(() => notePack(article!), "已生成笔记图片和原文，请逐页核对后上传。")}
                  >
                    下载图文包
                  </button>
                )}
                <button
                  className={btn}
                  disabled={!!issue || busy}
                  onClick={() =>
                    act(
                      () => downloadPress(article!.title.slice(0, 45) + ".docx", articleDocx(article!)),
                      "已生成 Word 稿件",
                    )
                  }
                >
                  下载 DOCX
                </button>
                {(["title", "content"] as const).map((k) => (
                  <button
                    key={k}
                    className={btn}
                    disabled={!!issue || busy}
                    onClick={() =>
                      act(
                        () => navigator.clipboard.writeText(article![k]),
                        "已复制" + (k === "title" ? "标题" : "正文"),
                      )
                    }
                  >
                    复制{k === "title" ? "标题" : "正文"}
                  </button>
                ))}
              </div>
              {issue && (
                <p className={subtle}>
                  {issue} ·{" "}
                  <a href={"/content?article=" + encodeURIComponent(id)} className={link}>
                    稿件工坊
                  </a>
                </p>
              )}
              {site === "toutiao" && (
                <details className={subtle}>
                  <summary className="cursor-pointer">已开通网站内容源 · 导出单篇全文 RSS</summary>
                  <p>仅限品牌官网已发布的原创文章，填写实际发布时间，在同站托管 XML 后按头条号要求接入。</p>
                  <input
                    aria-label="官网发布时间"
                    type="datetime-local"
                    className="fg-input"
                    value={published}
                    onChange={(e) => time(e.target.value)}
                  />
                  <button
                    className={btn}
                    disabled={!!issue || !article?.publishedUrl || !published}
                    onClick={() =>
                      act(
                        () => downloadPress("toutiao.xml", toutiaoRss(brand, article!, published)),
                        "已生成 RSS 文件",
                      )
                    }
                  >
                    导出 RSS
                  </button>
                </details>
              )}
              {site !== "rednote" && (
                <div className={subtle}>
                  <button
                    disabled={busy}
                    className={link}
                    onClick={() => act(downloadAssistant, "助手已打包，仅适用于本站。")}
                  >
                    下载 Chrome 填稿助手
                  </button>{" "}
                  ·
                  解压后在扩展程序开发者模式加载目录。准备好后在本站点一次助手，登录官网并打开空白编辑器，再点助手确认填入。遇到不兼容的编辑器请使用文档。官网可能自动保存草稿，发布和支付均由本人确认。
                </div>
              )}
              {staged && job && (
                <>
                  <span hidden id="flygeo-press-ready">
                    {JSON.stringify({
                      ticket: job.ticket,
                      site,
                      title: job.article.title,
                      body: job.article.content,
                    })}
                  </span>
                  <p className={link + " text-sm"}>
                    已准备好 {current.name} 稿件。保持本页打开，点击浏览器工具栏中的 FlyGEO 助手。
                  </p>
                </>
              )}
            </>
          )}
        </>
      )}
      {notice && (
        <p role="status" className={subtle}>
          {notice}
        </p>
      )}
    </section>
  );
}
