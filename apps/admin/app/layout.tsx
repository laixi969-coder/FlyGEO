import type { ReactNode } from "react";
import "@/app/globals.css";
export const metadata = { title: "FlyGEO 运营后台" };
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" data-theme="instrument" data-customer="staff">
      <body>{children}</body>
    </html>
  );
}
