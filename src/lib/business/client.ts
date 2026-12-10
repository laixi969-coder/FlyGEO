export async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(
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
  if (!response.ok) throw new Error(result.error || "操作失败，请重试。");
  return result;
}
