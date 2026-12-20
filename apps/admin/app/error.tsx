"use client";

export default function AdminErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-start justify-center gap-4 px-6 py-12">
      <h1 className="text-xl font-semibold">运营后台加载异常</h1>
      <p className="text-sm text-neutral-600">{error?.message || "请重试或重新登录运营后台。"}</p>
      <div className="flex gap-3">
        <button type="button" onClick={reset} className="fg-btn-primary px-4 py-2 text-sm font-medium">
          重试
        </button>
        <a href="/admin" className="fg-btn-secondary px-4 py-2 text-sm font-medium">
          返回运营后台
        </a>
      </div>
    </main>
  );
}
