// Cookies are shared across tabs. Bind work from this page to its original account
// even if another tab signs in before the storage event arrives.
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function productFetch(url: string, init?: RequestInit) {
  const customer = typeof document !== "undefined" && document.documentElement.dataset.customer;
  if (!customer || customer === "staff") return fetch(url, init);
  const headers = new Headers(init?.headers);
  const preview = document.documentElement.dataset.view === "preview";
  headers.set("x-flygeo-expected-customer", preview ? "preview:" + customer : customer);
  const response = await fetch(url, { ...init, headers });
  if (response.status === 401 && document.documentElement.dataset.office) {
    location.replace(document.documentElement.dataset.office + "/admin");
    throw new Error("工作台已失效，请重新进入。");
  }
  if (response.headers.get("x-flygeo-account-changed") === "1") {
    location.reload();
    throw new Error("登录账户已切换，请刷新后重试。");
  }
  return response;
}

export async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await productFetch(
    url,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          cache: "no-store",
        },
  );
  const result = await response.json();
  if (response.status === 401 && !url.endsWith("/login")) location.replace("/login");
  if (!response.ok) throw new ApiError(result.error || "操作失败，请重试。", response.status, result);
  return result;
}
