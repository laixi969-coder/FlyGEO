"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import styles from "./ClientDashboard.module.css";

type Changes = Record<string, string | undefined>;

export function useReportQuery() {
  const params = useSearchParams();
  const href = (changes: Changes, section?: string) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return "?" + next.toString() + (section ? "#" + section : "");
  };
  const update = (changes: Changes) => window.history.replaceState(null, "", href(changes) + window.location.hash);
  return { params, href, update };
}

export function reportPage(raw: string | null, count: number, size: number) {
  const requested = raw && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : 1;
  return Math.min(requested, Math.max(1, Math.ceil(count / size)));
}

interface Props {
  count: number;
  size: number;
  page: number;
  pageKey: string;
  section: string;
  label: string;
}

export function ReportPagination({ count, size, page, pageKey, section, label }: Props) {
  const { href } = useReportQuery();
  const total = Math.ceil(count / size);
  if (total < 2) return null;
  const positions = [...new Set([1, total, page, page - 1, page + 1, ...(total <= 12 ? Array.from({length:total}, (_,i) => i+1) : [])])]
    .filter(n => n >= 1 && n <= total).sort((a,b) => a-b);
  const to = (p: number) => href({ [pageKey]: p === 1 ? undefined : String(p) }, section);
  return <nav className={styles.pager} aria-label={label + "分页"}>
    {page > 1 && <Link prefetch={false} href={to(page-1)}>上一页</Link>}
    {positions.map((n,i) => <span key={n}>
      {i > 0 && n > positions[i-1]+1 && <span aria-hidden="true"> … </span>}
      <Link prefetch={false} href={to(n)} aria-label={label + "第 " + n + " 页"} aria-current={n === page ? "page" : undefined}>{n}</Link>
    </span>)}
    {page < total && <Link prefetch={false} href={to(page+1)}>下一页</Link>}
  </nav>;
}
