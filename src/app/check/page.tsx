import type { Metadata } from "next";
import { QuickCheck } from "./QuickCheck";

export const metadata: Metadata = {
  title: "免费 AI 品牌检测 | FlyGEO",
  description: "用客户的购买问题，查看模型是否提到你的品牌、回答中还出现了谁，以及下一步值得核查的内容。",
};
export default async function CheckPage({ searchParams }: { searchParams: Promise<{ entry?: string }> }) {
  return <QuickCheck formFirst={(await searchParams).entry === "form"} />;
}
