import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FlyGEO — AI 搜索曝光监测 · 品牌口碑分析 · GEO 优化平台",
  description:
    "本地可运行的多引擎 GEO 品牌曝光监测、竞品声量分析、AI 信源追溯、口碑监测与稿件优化闭环平台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased selection:bg-[#0e6e7e]/15 selection:text-[#111827]">
        {children}
      </body>
    </html>
  );
}
