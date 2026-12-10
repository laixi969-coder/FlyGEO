"use client";
import { useEffect, useState } from "react";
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
  billing: BillingEntry[];
};
export async function syncAccount() {
  const account = await api<Account>("/api/v1/customer/account");
  if (account.id !== document.documentElement.dataset.customer) {
    location.reload();
    throw new Error("账户已切换。");
  }
  useGeoStore.setState({
    ...account.settings,
    currentPlanId: account.planId,
    currentUserCredits: account.credits,
    ...(typeof account.instantReportUsedCount === "number" && { instantReportUsedCount: account.instantReportUsedCount }),
  });
  return account;
}
export function CustomerStatement() {
  const [account, setAccount] = useState<Account>(),
    [error, setError] = useState("");
  useEffect(() => {
    if (!document.documentElement.dataset.customer) return;
    syncAccount()
      .then(setAccount)
      .catch((e) => setError(e.message));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!account) return null;
  return (
    <section className="fg-card space-y-3 p-5 text-sm">
      <header className="flex justify-between">
        <div>
          <h2 className="font-semibold">我的实收与续约记录</h2>
          <p>
            {account.companyName} · {account.email}
          </p>
        </div>
        <button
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
        </button>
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
