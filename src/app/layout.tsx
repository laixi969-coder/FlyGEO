import { headers } from "next/headers";
import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { WorkspaceBoundary } from "@/components/shell/WorkspaceBoundary";

export const metadata: Metadata = {
  title: "FlyGEO - AI 搜索曝光监测 · 品牌口碑分析 · GEO 优化平台",
  description:
    "本地可运行的多引擎 GEO 品牌曝光监测、竞品声量分析、AI 信源追溯、口碑监测与稿件优化闭环平台",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('flygeo-theme');if(t==='editorial'||t==='instrument'){document.documentElement.dataset.theme=t;}else{document.documentElement.dataset.theme='instrument';}}catch(e){}})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const h = await headers();
  const customer = h.get("x-flygeo-customer");
  const raw = h.get("x-flygeo-view");
  const view = raw ? JSON.parse(decodeURIComponent(raw)) : null;
  return (
    <html
      data-workspace={h.has("x-flygeo-workspace")?"true":undefined}
      data-customer={customer || undefined}
      data-view={view ? (view.preview ? "preview" : "personal") : undefined}
      data-view-name={view?.name}
      data-office={view?.office}
      lang="zh-CN"
      data-theme="instrument"
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="antialiased selection:bg-[var(--accent-soft)] selection:text-[var(--ink-1)]">
        {h.has("x-flygeo-workspace") ? <WorkspaceBoundary>{children}</WorkspaceBoundary> : children}
      </body>
    </html>
  );
}
