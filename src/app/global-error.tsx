"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-CN">
      <body className="p-8 font-sans">
        <main className="mx-auto max-w-md space-y-4">
          <h1 className="text-xl font-semibold">应用发生严重错误</h1>
          <p className="text-sm text-neutral-600">请点击下方按钮重新加载页面。如果问题持续，请联系管理员。</p>
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white"
          >
            重新加载
          </button>
        </main>
      </body>
    </html>
  );
}
