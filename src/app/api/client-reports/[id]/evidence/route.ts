import { NextRequest, NextResponse } from "next/server";
import { readEdition } from "@/lib/geo/clientReportStore";

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const q = req.nextUrl.searchParams.get("question") || "", r = req.nextUrl.searchParams.get("revision") || "";
  if (!/^\d{1,6}$/.test(q) || !/^[1-9]\d{0,9}$/.test(r)) return NextResponse.json({ error: "问题编号或版本号无效" }, { status: 400 });
  const edition = await readEdition(id, Number(r));
  const question = edition?.data.questions[Number(q)];
  if (!question) return NextResponse.json({ error: "未找到问题" }, { status: 404 });
  return NextResponse.json({ samples: question.samples, retests: question.retests ?? [] }, { headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } });
}
