import type { Metadata } from "next";
import { QuickCheck } from "./QuickCheck";

export const metadata: Metadata = {
  title: "免费 AI 品牌检测 | FlyGEO",
  description: "客户问「哪家靠谱」，AI 会推荐你吗？看 AI 怎么介绍你和同行，判断官网先补什么。",
};
export default async function CheckPage({ searchParams }: { searchParams: Promise<{ entry?: string }> }) {
  return <QuickCheck formFirst={(await searchParams).entry === "form"} />;
}
