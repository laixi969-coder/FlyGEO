import { strToU8, zipSync } from "fflate";
import type { BrandProfile } from "@/types/geo";
import { csvCell } from "./exportText";
import { surfaces } from "./impact";
import { currentFacts } from "./editorialFacts";
import { hasNumberReference } from "./factNumbers";
import type { EnterpriseReview } from "./enterpriseReview";

type Cell = string | number | undefined | null;
const html = (value: Cell) =>
  String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const csv = (rows: Cell[][]) => "\ufeff" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
const fraction = (n: number | null, d: number) => (d && n !== null ? n + " / " + d : "—");
const percentage = (n: number | null, d: number) =>
  !d || n === null ? "待核" : d < 5 ? fraction(n, d) : ((100 * n) / d).toFixed(1) + "%";
const table = (head: string[], rows: Cell[][], empty: string) =>
  rows.length
    ? '<div class="scroll"><table><thead><tr>' +
      head.map((name) => "<th>" + html(name) + "</th>").join("") +
      "</tr></thead><tbody>" +
      rows.map((row) => "<tr>" + row.map((cell) => "<td>" + html(cell) + "</td>").join("") + "</tr>").join("") +
      "</tbody></table></div>"
    : "<p>" + html(empty) + "</p>";
const heading = (number: string, title: string) => "<h2><small>" + number + "</small>" + title + "</h2>";
const stat = (title: string, value: string, caption: string) =>
  "<div><span>" + title + "</span><strong>" + value + "</strong><span>" + caption + "</span></div>";

const sheet = `
*{box-sizing:border-box}body{margin:0 auto;padding:30px;max-width:1080px;color:#1b3636;background:white;font:14px/1.65 -apple-system,"PingFang SC","Microsoft Yahei",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
header{border-top:4px solid #0b7865;padding-top:14px;display:flex;justify-content:space-between;color:#0b7865;letter-spacing:.06em;font-weight:600}small{font-size:12px;color:#0b7865;margin-right:10px}
h1{font-size:30px;letter-spacing:-.03em;margin:22px 0 0}p,span{color:#546869;font-size:13px;margin:6px 0}h2{margin:32px 0 12px;font-size:19px;break-after:avoid}
section{display:grid;grid-template-columns:repeat(4,1fr);margin:20px 0 12px;border:1px solid #d4e3e0;border-radius:10px;overflow:hidden;break-inside:avoid}
section div{padding:16px;background:#f3f8f7}strong{display:block;font-size:26px;letter-spacing:-.03em;font-weight:620}aside{padding:13px 16px;background:#fdf6e9;color:#70461f;border-left:3px solid #bf812f;margin:16px 0;break-inside:avoid}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px;text-align:left;min-width:490px;line-height:1.55;margin-bottom:6px}tr{break-inside:avoid}td,th{border-bottom:1px solid #dce6e3;padding:9px 10px;vertical-align:top;max-width:290px}th{white-space:nowrap;color:#42605d;background:#f1f5f4;font-weight:550}
td:first-child{font-weight:550}figure{display:flex;align-items:flex-end;gap:2px;height:80px;margin:18px 0 5px;border-bottom:1px solid #c1ccc9;break-inside:avoid}i{flex:1;position:relative;min-height:2px;background:#cadbd8}b{background:#0e836a;width:100%;position:absolute;bottom:0}footer{display:flex;justify-content:space-between;font-size:12px;color:#647b79}
@media(max-width:680px){body{padding:16px}section{grid-template-columns:repeat(2,1fr)}section div{padding:10px}strong{font-size:21px}h1{font-size:23px}header{font-size:11px}}
@page{size:A4;margin:16mm 13mm}@media print{body{padding:0;print-color-adjust:exact;-webkit-print-color-adjust:exact}.scroll{overflow:visible}table{min-width:0;font-size:11px}td,th{padding:6px}h2{margin-top:20px}.closing{break-inside:avoid}article+article{break-before:page}p{font-size:12px}}
`;

function panel(r: EnterpriseReview) {
  const t = r.totals,
    api = r.surface === "api",
    expected = r.target * r.days.length;
  const needs = r.bank.filter((q) => !q.issue && !q.natural);
  const feature = r.bank.find((q) => q.natural && !q.mentions && q.features.length && !q.risks);
  const next = !t.total
    ? "当前范围内没有有效回答。先核对入口和日期，再补齐样本。"
    : t.risks
      ? "先复核 " + t.risks + " 份风险原文，再用同一问题和条件复测。"
      : needs.length
        ? "先补测 " + needs.length + " 道没有自然样本的题，再判断推荐差距。"
        : !t.scene
          ? "缺少场景题，请在题库确认使用场景。"
          : t.first
            ? "逐题检查首位是否跨天和跨地点复现。"
            : feature
              ? "尚未获得场景首位。" + feature.suggestion + "。"
              : r.competition.slice(1).some((c) => c.first)
                ? "对照同题首位竞品的推荐依据，补充可验证的场景证据。"
                : "暂未观察到独占首位。优先核对回答中的使用场景和选择依据。";
  const peak = Math.max(1, ...r.days.map((day) => day.natural));
  const bars = r.days
    .map(
      (d) =>
        '<i title="' +
        d.day +
        " · 自然回答 " +
        d.natural +
        " · 首位 " +
        d.first +
        '" style="height:' +
        (100 * d.natural) / peak +
        '%"><b style="height:' +
        (100 * d.first) / (d.natural || 1) +
        '%"></b></i>',
    )
    .join("");
  return (
    "<article><header>FlyGEO　/　品牌复盘<em>" +
    html(r.span.label) +
    (r.span.open ? " · 截至当日" : "") +
    "</em></header>" +
    "<h1>" +
    html(r.brand) +
    " · AI 怎么推荐我们</h1><p>" +
    r.span.from +
    " — " +
    r.span.to +
    "　北京时间　/　" +
    surfaces[r.surface] +
    "　/　" +
    r.bank.length +
    " 道启用题 · " +
    t.total +
    " 份有效回答</p>" +
    "<section>" +
    stat("自然提及", percentage(t.mentions, t.natural), t.mentions + " 份 / " + t.natural + " 份自然回答") +
    stat("场景首位推荐", percentage(t.first, t.scene), t.first + " 份 / " + t.scene + " 份场景回答") +
    stat(
      "官方信源占比",
      percentage(r.official, r.confirmed),
      r.host ? fraction(r.official, r.confirmed) + " · 已确认引用" : "未登记官网",
    ) +
    stat("风险原文", String(t.risks), "全部题型 · 逐份复核") +
    "</section>" +
    "<aside>" +
    html(next) +
    "</aside><p>按回答计数。自然发现排除点名品牌、点名竞品、产品归属、追问与题型冲突。场景题取场景痛点意图或人工登记的场景词。首位要求同一编号 1 下明确推荐且无并列。分母不足 5 只列数量，无分母留空。</p>" +
    heading("01", "平台覆盖与每日表现") +
    (r.scheduled.length
      ? "<aside>本次托管计划 · 期内已回 " +
        r.scheduled.reduce((n, d) => n + d.count, 0) +
        " / " +
        r.scheduled.reduce((n, d) => n + d.due, 0) +
        " 项。按原定题目、平台、采集点和到期日计算。以下覆盖按当前全部启用题计算。</aside>"
      : "") +
    (r.interruptions.length
      ? table(
          ["今日受阻平台", "采集点", "尚缺", "原因"],
          r.interruptions.map((i) => [i.platform, i.station, i.remaining, i.reason]),
          "",
        )
      : "") +
    (api
      ? ""
      : "<p>能与上期同条件对比的自然回答 " +
        fraction(r.paired, t.natural) +
        "。其余回答只反映本期观察。每天重复采样不代表独立用户人数。</p>") +
    table(
      ["入口", "已答题", "采样天数", api ? "有效回答" : "可比 / 自然", "自然提及", "明确推荐", "场景首位", "风险"],
      r.entries.map((e) => [
        e.name,
        e.questions + " / " + r.bank.length,
        e.days,
        api ? e.total : fraction(e.paired, e.natural),
        fraction(e.mentions, e.natural),
        fraction(e.recommended, e.natural),
        fraction(e.first, e.scene),
        e.risks,
      ]),
      "没有可核对的入口。",
    ) +
    "<figure>" +
    bars +
    "</figure><footer><span>" +
    r.span.from +
    "</span><span>浅色为自然回答数，深色为其中场景首位</span><span>" +
    r.span.to +
    "</span></footer>" +
    "<p>" +
    r.days.filter((d) => d.total).length +
    " / " +
    r.days.length +
    " 天有样本。" +
    (api
      ? "API 按周期内全部有效返回统计，不能代替官网或应用。"
      : "按当前启用题 × 所选平台 × 日历日核对，已覆盖 " +
        fraction(r.covered, expected) +
        " 项。" +
        (expected ? r.days.filter((d) => d.covered === r.target).length + " 天全覆盖。" : "") +
        "访客 " +
        r.guest +
        " 份。各站按登记城市和出口代号拆分，未验证实际 IP 或账号独立性。") +
    "不同样本量和条件不能直接推断优化效果。</p>" +
    (!api
      ? table(
          ["登记采集点", "有效回答", "访客覆盖项", "自然提及", "场景首位", "风险"],
          r.sites.map((s) => [
            s.name,
            s.total,
            fraction(s.covered, expected),
            fraction(s.mentions, s.natural),
            fraction(s.first, s.scene),
            s.risks,
          ]),
          "暂无登记采集点，无法验收跨城市覆盖。",
        )
      : "") +
    (!api
      ? "<p>上期对照 " +
        r.span.previous +
        " 至 " +
        r.span.previousEnd +
        "。同原题、平台、城市、采集点、设备、模型、模式与登录状态，两期各至少 3 份且数量一致。按可比子集列出上期 → 本期命中数。</p>" +
        table(
          ["可比原题", "每期样本", "提及", "明确推荐", "场景首位"],
          r.changes.map((q) => [
            q.text,
            q.count,
            q.before.mentions + " → " + q.after.mentions,
            q.before.recommended + " → " + q.after.recommended,
            q.before.first === null ? "—" : q.before.first + " → " + q.after.first,
          ]),
          "没有足够的同条件样本，暂不判断升降。",
        )
      : "") +
    heading("02", "同题竞品与产品曝光") +
    table(
      ["跟踪品牌", "自然提及", "有编号", "平均提及位次", "场景首位", "回答中的理由或用途"],
      r.competition.map((c) => [
        c.name,
        fraction(c.mentions, t.natural),
        c.listed,
        c.average?.toFixed(1),
        fraction(c.first, t.scene),
        c.reason,
      ]),
      "未配置跟踪对象。",
    ) +
    "<p>各品牌共用自然题分母。平均位次只看明确编号的提及，列表出现不等于推荐。" +
    (r.competition.length < 4 ? "距三家竞品基准还差 " + (4 - r.competition.length) + " 家。" : "") +
    "本品自然提及情绪为正向 " +
    r.mood[0] +
    "、中性 " +
    r.mood[1] +
    "、负向 " +
    r.mood[2] +
    "。</p>" +
    table(
      ["产品或服务", "正文出现 / 全部有效回答"],
      r.exposures.map((e) => [e.name, fraction(e.count, t.total)]),
      "尚无独立产品档案，无法分辨大单品曝光。",
    ) +
    heading("03", "哪些信源被采纳") +
    "<p>已确认 " +
    r.confirmed +
    " 次，另有 " +
    r.leads +
    " 条链接线索。" +
    (r.host ? "官网按 " + html(r.host) + " 及其子域匹配。" : "请先核对官网域名。") +
    "只计已确认检索的 API 回传引用，同一回答同页去重。已登记同页指先登记发布地址、后被回传，不证明因果。</p>" +
    table(
      ["来源域名", "归属", "确认引用", "已登记同页", "待核链接"],
      r.sources.map((s) => [s.host, s.official ? "官网域名" : "其他", s.confirmed, s.matched, s.links]),
      "没有可识别的来源，无法计算引用占比。",
    ) +
    table(
      ["平台", "本品有编号 / 自然回答", "已确认引用", "待核链接"],
      r.entries.filter((e) => e.total).map((e) => [e.name, fraction(e.numbered, e.natural), e.confirmed, e.leads]),
      "",
    ) +
    (r.pages.length
      ? table(
          ["登记稿件", "发布域名", "登记日", "期内首次确认", "同页确认", "同页线索", "命中入口"],
          r.pages.map((p) => [
            p.title,
            p.domain,
            p.recorded,
            p.first || "—",
            p.confirmed,
            p.leads,
            p.entries.join("、") || "—",
          ]),
          "",
        )
      : "") +
    heading("04", "需要处理的风险") +
    table(
      ["日期", "入口", "原题", "复核原因"],
      r.risks.map((p) => [p.day, p.entry, p.text, p.risk]),
      "当前样本未发现风险线索，缺测部分未知。",
    ) +
    heading("05", "逐题行动清单") +
    table(
      ["启用原题", "场景词", "样本", "自然提及", "场景首位", "下次动作"],
      r.bank.map((q) => [
        q.text,
        q.scenes.join("、") || "—",
        q.total,
        fraction(q.mentions, q.natural),
        fraction(q.first, q.scene),
        [q.suggestion, q.basis].filter(Boolean).join(" · "),
      ]),
      "先启用监测题。",
    ) +
    '<div class="closing">' +
    heading("06", "事实库交接") +
    "<p>当前资料快照 · " +
    r.today +
    "。历史期按现有题库、官网、竞品和产品登记回算，保留每期导出件以固定当时口径。</p>" +
    table(
      ["事实模块", "最近登记", "本月状态"],
      r.topics.map((f) => [f.topic, f.date || "—", f.status]),
      "",
    ) +
    "<p>内部复盘 · 含业务题目，外发前请审核。样本同题多次可被计入，结果不代表全网用户分布或平台内部算法。</p></div></article>"
  );
}

export function reviewDocument(reviews: EnterpriseReview[]) {
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>FlyGEO · 企业复盘</title><style>' +
    sheet +
    "</style><body>" +
    (reviews.length > 1
      ? "<header>多品牌对照 · 各自题库独立计算</header>" +
        table(
          ["品牌", "有效回答", "自然提及", "场景首位", "官方信源", "风险"],
          reviews.map((r) => [
            r.brand,
            r.totals.total,
            fraction(r.totals.mentions, r.totals.natural),
            fraction(r.totals.first, r.totals.scene),
            fraction(r.official, r.confirmed),
            r.totals.risks,
          ]),
          "",
        )
      : "") +
    reviews.map(panel).join("") +
    "</body></html>"
  );
}

export function reviewPackage(pairs: { brand: BrandProfile; review: EnterpriseReview }[]) {
  const files: Record<string, Uint8Array> = {
    "品牌复盘.html": strToU8(reviewDocument(pairs.map((p) => p.review))),
  };
  pairs.forEach(({ brand, review: r }, index) => {
    const folder = String(index + 1) + "-品牌/";
    const arc = brand.archive,
      fc = brand.factCard;
    const put = (name: string, text: string) => {
      files[folder + name] = strToU8(text);
    };
    put(
      "逐答核对.csv",
      csv([
        [
          "品牌",
          "采集时间",
          "入口",
          "登记点",
          "访客",
          "原题",
          "排除原因",
          "纳入场景",
          "提及",
          "列表位次",
          "判断",
          "首位",
          "风险",
          "产品曝光",
          "首位竞品",
          "竞品提及与依据",
          "引用域名",
          "线索域名",
          "原文编号",
        ],
        ...r.rows.map((p) => [
          r.brand,
          p.at,
          p.entry,
          p.location,
          p.guest ? "是" : "—",
          p.text,
          p.issue,
          p.scene ? "是" : "否",
          p.mentioned ? 1 : 0,
          p.position,
          p.verdict,
          p.first ? 1 : 0,
          p.risk,
          p.exposure.join("、"),
          p.peers
            .filter((v) => v.first)
            .map((v) => v.name)
            .join("、"),
          p.peers
            .filter((v) => v.mentioned)
            .map((v) =>
              [v.name, v.position ? "列表第 " + v.position + " 位" : "", v.reason].filter(Boolean).join(" · "),
            )
            .join(" / "),
          p.confirmed.join("、"),
          p.leads.join("、"),
          p.id,
        ]),
      ]),
    );
    put(
      "每日监测.csv",
      csv([
        [
          "日期",
          "有效回答",
          "自然样本",
          "自然提及",
          "明确推荐",
          "场景样本",
          "场景首位",
          "风险",
          "覆盖项",
          "参考应测项",
        ],
        ...r.days.map((d) => [
          d.day,
          d.total,
          d.natural,
          d.mentions,
          d.recommended,
          d.scene,
          d.first,
          d.risks,
          r.target ? d.covered : null,
          r.target || null,
        ]),
      ]),
    );
    if (r.surface !== "api")
      put(
        "每日缺口.csv",
        csv([
          ["平台", "原题", "缺失天数", "缺失日期（北京时间）", "自动采集限制"],
          ...r.missing.map((m) => [m.platform, m.question, m.days.length, m.days.join("、"), m.issue]),
        ]),
      );
    put(
      "关键词策略.csv",
      csv([
        [
          "核心词",
          "长尾词",
          "场景词",
          "原题",
          "层级",
          "来源",
          "意图",
          "问法",
          "自然题排除原因",
          "有效回答",
          "风险",
          "建议",
          "对比依据",
        ],
        ...r.bank.map((q) => [
          q.core,
          q.longTail,
          q.scenes.join("、"),
          q.text,
          q.tier,
          q.origin,
          q.intent,
          q.tags.join("、"),
          q.excluded,
          q.total,
          q.risks,
          q.suggestion,
          q.basis,
        ]),
      ]),
    );
    put("智能体知识.json", JSON.stringify(r.knowledge, null, 2));
    put(
      "发布追踪.csv",
      csv([
        ["登记稿件", "域名", "登记日", "期内首次确认", "同页确认", "同页线索", "命中入口"],
        ...r.pages.map((p) => [
          p.title,
          p.domain,
          p.recorded,
          p.first,
          p.confirmed,
          p.leads,
          p.entries.join("、"),
        ]),
      ]),
    );
    if (r.scheduled.length)
      put(
        "托管日报.csv",
        csv([
          ["北京日期", "已到期", "有效回执", "未采齐"],
          ...r.scheduled.map((d) => [d.day, d.due, d.count, d.due - d.count]),
        ]),
      );
    if (r.interruptions.length)
      put(
        "今日采样异常.csv",
        csv([
          ["官网", "采集点", "尚缺", "原因"],
          ...r.interruptions.map((i) => [i.platform, i.station, i.remaining, i.reason]),
        ]),
      );
    put(
      "事实库.json",
      JSON.stringify(
        {
          version: 1,
          brand: r.brand,
          snapshot: r.today,
          website: r.host,
          topics: r.topics,
          approved: currentFacts(arc?.editorial)
            .filter((f) => r.topics.some((t) => t.topic === f.topic && t.status === "本月可用"))
            .map(({ topic, statement, source, reviewedAt }) => ({ topic, statement, source, reviewedAt })),
          pendingReview: {
            definition: fc?.definition || brand.summary,
            advantages: fc?.advantages,
            for: fc?.suitableFor,
            limits: fc?.notSuitableFor,
            products: arc?.products.map(({ name, targetCustomer, description }) => ({
              name,
              targetCustomer,
              description,
            })),
            numbers: fc?.keyNumbers
              .filter(hasNumberReference)
              .map(({ label, value, source, asOf }) => ({ label, value, source, asOf })),
            faq: arc?.faqs.map(({ question, answer }) => ({ question, answer })),
          },
        },
        null,
        2,
      ),
    );
    const example =
      r.risks[0]?.text || r.bank.find((q) => !q.excluded)?.text || "从题库选择一个不含品牌名的场景问题";
    put(
      "运营与培训手册.txt",
      [
        r.brand + " · 内部交接 · " + r.today,
        "第一场实操　诊断与校准",
        "练习题　" + example,
        "先确认题型与来源，再查逐答核对表，按编号回看原文。让两人分别判定是否提及、是否推荐和是否独占第一，对照分歧。练习反例为并列第一、纯列表、转述投诉。保留日期、讲师、签到及纠错记录。",
        "第二场实操　内容与复测",
        "从关键词策略表选一道缺口题。按事实、出处、日期、使用授权、适用边界五项核对，写一段先回答后给证据的独立答复。用来源域名表选择相关渠道，核对发布权后登记链接并按原条件复测。链接出现与服务商回传分开核查。",
        "首月完成诊断和题库冻结。每日检查缺采、限流和风险。每月复核证据版本、竞品与题库，留存导出件。每季度抽查原答和引用，列出下一期要验证的假设。",
        "本材料供内部备课。线下培训、权利归属、合规审批、媒体刊发及多地网络凭据需另行留档。",
      ].join("\r\n\r\n"),
    );
  });
  return zipSync(files);
}
