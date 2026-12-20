"use client";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-start justify-center gap-4 px-6 py-12">
      <h1 className="text-xl font-semibold text-[var(--ink-1)]">页面加载遇到意外错误</h1>
      <p className="text-sm text-[var(--ink-2)]">
        {error?.message || "请重试当前操作或刷新页面；本地工作区已保存的数据不会丢失。"}
      </p>
      <div className="flex gap-3">
        <button type="button" onClick={reset} className="fg-btn-primary px-4 py-2 text-sm font-medium">
          重试
        </button>
        <a href="/" className="fg-btn-secondary px-4 py-2 text-sm font-medium">
          返回首页
        </a>
      </div>
    </main>
  );
}
