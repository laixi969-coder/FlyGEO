"use client";

import { directoryIndex, type DirectoryRow } from "@/lib/geo/keywordDirectory";
import { printDirectory } from "@/components/client-report/KeywordDirectory";
import { useState } from "react";
import type { businessSummary } from "@/lib/business/referrals";
import { correctionAdvice, points, surfaces, type Impact } from "@/lib/geo/impact";
import { beijingDay } from "@/lib/geo/clientReport";

export type Results = ReturnType<typeof businessSummary>;
export function yuan(fen: number | null) {
  return fen == null
    ? "未填金额"
    : "¥" + (fen / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function periodLabel(data: Impact) {
  return (data.days ? beijingDay(data.span.from) + " 至 " : "累计至 ") + beijingDay(data.span.to);
}
export function advise(data: Impact, business?: Results) {
  const error = data.cards.find((c) => c.errors && c.kind === "产品归属") ?? data.cards.find((c) => c.errors);
  if (error) return correctionAdvice(error.kind);
  if (data.alerts.some((c) => c.status === "推荐减少"))
    return "先查推荐下降的原答与竞品理由。核实变化能否复现，再决定是否扩大投入。";
  if (data.cards.some((c) => c.negatives.length))
    return "核实不推荐的具体原因，先查适用限制和售后条款，避免只看正向回答。";
  if (!data.current.length) return "先选一条客户购买前会问的问题，用不含品牌和产品名的原题建立基线。";
  if (!data.matched) return "先补同条件复测。当前只有观察值，不宜根据本期推荐数追加预算。";
  if (data.after.length < 5) return "可比样本较少。再跑一轮相同条件，观察推荐是否持续。";
  if ((data.metrics[0].delta ?? 0) <= 0) return "暂缓扩大发稿。优先核对尚未获荐的场景，检查同题下买家还缺哪些依据。";
  if (!business?.current.linkedLeads && !business?.current.linkedOrders)
    return "配对样本中的推荐增加了。先核对落地页和咨询记录，确认有无业务线索。";
  return "核对已关联咨询和订单的质量。先在同类问题小范围复测，再考虑扩大投入。";
}

// Shareable summary deliberately excludes prompts, quotes, private links, business identifiers and rival lists.
function renderBrief(data: Impact, income?: Results) {
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
  const context = canvas.getContext("2d");
  if (!context) throw Error();
  const ctx = context;
  const ink = "#133b35",
    green = "#096153",
    muted = "#465f5a";
  ctx.fillStyle = "#fcfcf6";
  ctx.fillRect(0, 0, 1240, 1754);
  function text(msg: string, x: number, y: number, size = 30, bold = false, color = ink, width = 1060) {
    ctx.font = (bold ? "650 " : "400 ") + size + 'px "PingFang SC","Microsoft Yahei",sans-serif';
    ctx.fillStyle = color;
    const chars = [...msg.replace(/[\u0000-\u001f]/g, " ").slice(0, 200)];
    while (chars.length > 1 && ctx.measureText(chars.join("")).width > width) chars.splice(-2, 2, "…");
    ctx.fillText(chars.join(""), x, y);
  }
  function line(y: number) {
    ctx.fillStyle = "#c9dad1";
    ctx.fillRect(88, y, 1064, 2);
  }
  text("FlyGEO     /     " + (data.days === 7 ? "每周简报" : "效果简报"), 88, 102, 36, true, green);
  text(periodLabel(data), 698, 101, 29, false, muted);
  line(145);
  text(data.brand, 88, 247, 60, true);
  text(surfaces[data.surface] + "   ·   未点名购买问题   ·   本期 " + data.current.length + " 份回答", 88, 317, 34);
  const metric = data.metrics[0];
  ctx.fillStyle = "#103f38";
  ctx.fillRect(88, 377, 1064, 235);
  text(
    metric.total ? metric.count + " / " + metric.total + " 份明确推荐" : "暂无可判定回答",
    132,
    482,
    58,
    true,
    "#ffffff",
  );
  text(
    data.matched
      ? "配对变化   " +
          points(metric.delta) +
          "   ·   每期 " +
          data.after.length +
          " 份" +
          (data.after.length < 5 ? "，仅作观察" : "")
      : "尚无可比样本，暂不计算变化",
    132,
    554,
    33,
    false,
    "#c0ecd2",
  );
  text("本期观察", 88, 704, 34, true);
  text("本期占比", 525, 704, 28, false, muted);
  text("同条件前后", 832, 704, 28, false, muted);
  data.metrics.forEach((m, i) => {
    const y = 795 + 86 * i;
    line(y - 54);
    text(m.label, 88, y, 32);
    text(
      m.total ? m.count + "/" + m.total + (m.total < 5 ? "   小样本" : "   " + m.percent + "%") : "待核实",
      525,
      y,
      30,
    );
    text(
      m.delta === null ? "—" : m.before.count + "/" + m.before.total + " → " + m.after.count + "/" + m.after.total,
      832,
      y,
      30,
    );
  });
  line(1090);
  text(
    !data.timeline.length && !data.due.length
      ? "品牌进度    /    本期未记录执行动作，暂无到期复测"
      : "品牌进度    /    排期 " +
          data.timeline.filter((t) => t.kind === "已排期").length +
          " 项    ·    登记发布 " +
          data.timeline.filter((t) => t.kind === "登记发布").length +
          " 篇    ·    " +
          data.due.length +
          " 篇待复测",
    88,
    1165,
    30,
    true,
  );
  const c = income?.current;
  text(
    c
      ? "AI 来源访问 " +
          c.visits +
          " 次   ·   已关联咨询 " +
          c.linkedLeads +
          " 条   ·   已关联订单 " +
          c.linkedOrders +
          " 笔"
      : "本简报仅含监测与执行数据，未附经营数据。",
    88,
    1235,
    28,
    false,
    muted,
  );
  if (c)
    text(
      "已填实付  " +
        yuan(c.paidFen) +
        "   ·   已填 " +
        c.pricedOrders +
        "/" +
        c.linkedOrders +
        " 笔，关联无法证明因果",
      88,
      1287,
      27,
      false,
      muted,
    );
  text(
    data.errors ? "下一步    /    " + data.errors + " 份人工标错，含所有题型" : "下一步",
    88,
    1396,
    36,
    true,
    green,
  );
  const next = [...advise(data, income)];
  [0, 1, 2].forEach((i) => text(next.slice(i * 28, (i + 1) * 28).join(""), 88, 1466 + i * 48, 35));
  line(1614);
  text(
    data.surface === "api"
      ? "每题取本期末轮，与前一轮配对。官网引用仅看确认检索的 API 回答。"
      : "相邻等长时段内按题目、平台、模型、设备、地区、模式和登录状态配对。",
    88,
    1666,
    26,
    false,
    muted,
  );
  text("仅统计已启用题目。执行进度按整个品牌计算，样本变化不代表市场份额。", 88, 1710, 26, false, muted);
  return canvas.toDataURL();
}
export function ImpactBrief({ data, results, rows }: { data: Impact; results?: Results; rows: DirectoryRow[] }) {
  const [money, setMoney] = useState(false);
  const [failed, setFailed] = useState(false);
  function send(mode: "png" | "brief" | "full") {
    try {
      const image = renderBrief(data, money ? results : undefined);
      if (mode === "full") {
        printDirectory(
          data.brand,
          periodLabel(data) + " · " + surfaces[data.surface] + " · 词库按当前资料列出",
          directoryIndex(rows),
          image,
        );
      } else if (mode === "png") {
        const a = document.createElement("a");
        a.href = image;
        a.download = "FlyGEO-" + surfaces[data.surface] + "-" + beijingDay(data.span.to) + ".png";
        a.click();
      } else {
        const frame = document.createElement("iframe");
        frame.title = "打印效果简报";
        frame.style.cssText = "position:fixed;width:0;height:0;border:none";
        document.body.append(frame);
        const doc = frame.contentDocument!;
        doc.head.innerHTML =
          "<title>FlyGEO 单页简报</title><style>@page{size:A4;margin:0}body{margin:0}img{display:block;width:100%;max-height:296mm;object-fit:contain}</style>";
        const img = doc.createElement("img");
        doc.body.append(img);
        img.onload = () => {
          frame.contentWindow?.print();
          setTimeout(() => frame.remove(), 60000);
        };
        img.src = image;
      }
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs">
      <button onClick={() => send("png")} className="fg-btn-secondary px-3 py-2">
        保存微信长图
      </button>
      <button onClick={() => send("brief")} className="underline">
        打印单页 / 存 PDF
      </button>
      {rows.length > 0 && (
        <button onClick={() => send("full")} className="underline">
          完整报告 PDF（含全部词表与原话）
        </button>
      )}
      {results && (
        <label>
          <input type="checkbox" checked={money} onChange={(e) => setMoney(e.target.checked)} />{" "}
          简报及完整报告包含业务汇总及金额
        </label>
      )}
      {failed && <span role="alert">浏览器无法生成图片，请重试。</span>}
    </div>
  );
}
