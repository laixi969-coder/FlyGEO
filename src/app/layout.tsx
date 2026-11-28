import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans-latin",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono-latin",
  display: "swap",
});

export const metadata: Metadata = {
  title: "FlyGEO - AI 搜索曝光监测 · 品牌口碑分析 · GEO 优化平台",
  description:
    "本地可运行的多引擎 GEO 品牌曝光监测、竞品声量分析、AI 信源追溯、口碑监测与稿件优化闭环平台",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('flygeo-theme');if(t==='editorial'||t==='instrument'){document.documentElement.dataset.theme=t;}else{document.documentElement.dataset.theme='instrument';}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      data-theme="instrument"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="antialiased selection:bg-[var(--accent-soft)] selection:text-[var(--ink-1)]">
        {children}
      </body>
    </html>
  );
}
