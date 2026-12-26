import { reportPlatforms, sourceStatus, verdictLabels, type PublicSample } from "@/lib/geo/clientReport";
import styles from "./ClientDashboard.module.css";

const formatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
export const dateLabel = (d: string) => formatter.format(new Date(d));
export function entryLabel(s: {channel: string; device?: string}) {
  if (s.channel === "unknown") return "渠道未知";
  if (s.channel === "api") return "模型 API";
  const channel = s.channel === "official_app" ? "应用" : "官网";
  return channel + " · " + (s.device === "desktop" ? "电脑端" : s.device === "mobile" ? "移动端" : "设备未记录");
}
export function SampleAnswer({ s, snapshot }: { s: PublicSample; snapshot?: string }) {
  return <article><b>{reportPlatforms.find(p => p.id === s.platform)?.name} · {s.model}</b>
    <div>{entryLabel(s)} · {dateLabel(s.date)} 北京时间 · {s.mentioned ? "提及母品牌" : "未提及母品牌"}{s.recommendation && " · "+s.recommendation}{s.rank != null && (s.recommendation?" · 推荐位次 ":" · 历史出现位次 ") + s.rank}</div>
    {s.review && <aside className={styles.review}><strong>人工核验 · {verdictLabels[s.review.verdict]}</strong>{s.review.note && <div>{s.review.note}</div>}</aside>}
    <p>{s.answer}</p>
    <div>{sourceStatus(s)}</div>
    {s.answer&&snapshot && <a href={snapshot} target="_blank" rel="noreferrer">本条实测快照 ↗</a>}
    {s.conversation && <a href={s.conversation} target="_blank" rel="noreferrer">官方会话 ↗</a>}
    {([["回答内网址", s.links], ["平台标注引用", s.providerLinks]] as const).map(([label, links]) =>
      links.length > 0 && <div key={label}>{label}　{links.map(l => <a key={l} href={l} title={l} target="_blank" rel="noreferrer">{new URL(l).hostname}{new URL(l).pathname} ↗ </a>)}</div>)}
  </article>;
}
