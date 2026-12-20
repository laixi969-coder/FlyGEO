import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-start justify-center gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold text-[var(--ink-1)]">页面不存在（404）</h1>
      <p className="text-sm text-[var(--ink-2)]">请检查访问链接是否正确，或返回工作台首页。</p>
      <Link href="/" className="fg-btn-primary px-4 py-2 text-sm font-medium">
        返回首页
      </Link>
    </main>
  );
}
