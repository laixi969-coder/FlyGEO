"use client";
import { useEffect, useState } from "react";
import type { creditStatement } from "@/lib/business/database";
import { api } from "@/lib/business/client";
import { billingKinds, type BillingEntry } from "@/lib/geo/customerBilling";
import { useGeoStore, type GeoState } from "@/store/useGeoStore";
type Account = {
  id: string;
  email: string;
  companyName: string;
  planId: string;
  credits: number;
  instantReportUsedCount?: number;
  settings: Partial<
    Pick<GeoState, "pricingPlans" | "creditPacks" | "creditCosts" | "mediaChannels" | "inboxMessages" | "distributionGateways">
  >;
  billing: Pick<BillingEntry, "kind" | "date" | "reference" | "cents" | "paymentRef">[];
  creditStatement?: ReturnType<typeof creditStatement>;
  usage?: { calls: number; probes: number; articles: number };
};
let latestRequest = 0;
export async function syncAccount(includeUsage = false, creditPage = 1) {
  const ticket = ++latestRequest;
  const account = await api<Account>("/api/v1/customer/account" + (includeUsage ? "?includeUsage=1&creditPage=" + creditPage : ""));
  if (account.id !== document.documentElement.dataset.customer) {
    location.reload();
    throw new Error("账户已切换。");
  }
  if (ticket === latestRequest) useGeoStore.setState({
    ...account.settings,
    currentPlanId: account.planId,
    currentUserCredits: account.credits,
    ...(typeof account.instantReportUsedCount === "number" && { instantReportUsedCount: account.instantReportUsedCount }),
  });
  return account;
}
export function useAccountStatement(creditPage = 1) {
  const [statement, setStatement] = useState<Account | "workspace" | "error">();
  useEffect(() => {
    if (!document.documentElement.dataset.customer) {
      setStatement("workspace");
      return;
    }
    let generation = 0;
    const refresh = async () => {
      const current = ++generation;
      try {
        const account = await syncAccount(true, creditPage);
        if (generation === current) setStatement(account);
      } catch {
        if (generation === current) setStatement("error");
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { generation++; window.removeEventListener("focus", refresh); };
  }, [creditPage]);
  return statement;
}

export function CustomerStatement({ account }: { account: Account }) {
  const [error, setError] = useState("");
  if (error) return <p role="alert">{error}</p>;
  return (
    <section className="fg-card space-y-3 p-5 text-sm">
      <header className="flex justify-between">
        <div>
          <h2 className="font-semibold">我的实收与续约记录</h2>
          <p>
            {account.companyName} · {account.email}
          </p>
        </div>
        {!document.documentElement.dataset.view && <button
          className="fg-btn-secondary px-3"
          onClick={async () => {
            try {
              await api("/api/v1/customer/logout", {});
              localStorage.setItem("flygeo-account-change",String(Date.now()));
              location.replace("/login");
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          退出账户
        </button>}
      </header>
      {account.billing.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th>日期</th>
                <th>类型</th>
                <th>编号</th>
                <th>金额</th>
                <th>关联收款</th>
              </tr>
            </thead>
            <tbody>
              {account.billing
                .slice()
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((r) => (
                  <tr key={JSON.stringify([r.kind, r.reference, r.date])}>
                    <td>{r.date}</td>
                    <td>{billingKinds[r.kind]}</td>
                    <td>{r.reference}</td>
                    <td>{r.kind === "renewal" ? "—" : "¥" + (r.cents / 100).toFixed(2)}</td>
                    <td>{r.paymentRef || "—"}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>尚无已登记的收款或续约。</p>
      )}
    </section>
  );
}


const labels: Record<string, string> = { probe: "手动探测", content: "撰稿", "keyword-mining": "5118 拓词", "auto-retest": "自动复测" };
export function CreditStatement({ statement, setPage }: {
  statement: ReturnType<typeof creditStatement>;
  setPage: (page: number) => void;
}) {
  return <section className="fg-card space-y-3 p-5 text-sm">
    <h2 className="font-semibold">平台点数明细</h2>
    <p>累计预扣 {statement.reserved} 点，退回 {statement.refunded} 点，待结算 {statement.pending} 点。
      <strong>已结算净消耗 {statement.net} 点</strong></p>
    <p className="text-xs text-[var(--ink-2)]">按调用时单价结算。自带密钥、本地模型和自动复测不扣平台点数。旧回执缺少扣退记录，标为未知，不计入累计数。长时间未结算请凭回执号联系顾问核对。</p>
    {statement.rows.length ? <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-left text-xs tabular-nums">
        <thead><tr>{["时间与回执号","服务","计划调用","平台单价","预扣","退回","净消耗"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{statement.rows.map(row => <tr key={row.id} className="border-t border-[var(--border)]">
          <td className="p-2">{new Date(row.at).toLocaleString("zh-CN")}<br/><code className="select-all">{row.id}</code></td>
          <td className="p-2">{labels[row.feature] || row.feature}</td>
          <td className="p-2">{row.price === null ? "未知" : `平台 ${row.hosted} · 自带/本地 ${row.personal}`}</td>
          <td className="p-2">{row.price ?? "未知"}</td>
          <td className="p-2">{row.reserved ?? "未知"}</td>
          <td className="p-2">{row.refunded ?? "—"}</td>
          <td className="p-2">{row.price === null ? "历史未知" : row.net ?? "待核对"}
            {row.settled !== null && <div className="text-[var(--ink-3)]">结算于 {new Date(row.settled).toLocaleString("zh-CN")}</div>}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p>暂无点数记录。</p>}
    {(statement.page > 1 || statement.hasMore) && <div className="flex items-center gap-4">
      <button className="fg-btn-secondary px-3" disabled={statement.page === 1} onClick={() => setPage(statement.page - 1)}>上一页</button>
      第 {statement.page} 页
      <button className="fg-btn-secondary px-3" disabled={!statement.hasMore} onClick={() => setPage(statement.page + 1)}>下一页</button>
    </div>}
  </section>;
}
