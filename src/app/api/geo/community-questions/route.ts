import { workspaceGet } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";

interface Topic {
  id?: number;
  title?: string;
  created?: string;
  content?: string;
}

async function originalTopic(id: string) {
  if (!/^[1-9]\d{0,9}$/.test(id)) return NextResponse.json({ error: "帖子编号无效。" }, { status: 400 });
  try {
    const response = await fetch("https://www.v2ex.com/api/topics/show.json?id=" + id, {
      next: { revalidate: 600 }, redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error();
    const [post] = await response.json();
    if (String(post?.id) !== id || typeof post.title !== "string" || !Number.isFinite(post.created)) throw new Error();
    return NextResponse.json({
      title: post.title,
      observedOn: new Date((post.created + 8 * 3600) * 1000).toISOString().slice(0, 10),
      reference: "https://cn.v2ex.com/t/" + id,
    });
  } catch {
    return NextResponse.json({ error: "原帖暂时无法读取，请打开帖子链接手动录入。" }, { status: 502 });
  }
}

async function handleGet(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.has("topic")) return originalTopic(params.get("topic") || "");
  const keyword = params.get("keyword")?.trim();
  if (!keyword || keyword.length > 100) {
    return NextResponse.json({ error: "请输入 1 到 100 字的公开检索词。" }, { status: 400 });
  }
  const search = new URL("https://www.sov2ex.com/api/search");
  search.searchParams.set("q", keyword);
  search.searchParams.set("size", "40");
  try {
    const response = await fetch(search, { next: { revalidate: 600 }, redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    const data = await response.json() as { hits?: { _source?: Topic }[] };
    if (!Array.isArray(data.hits)) throw new Error();
    const segments = new Intl.Segmenter("zh", { granularity: "word" }).segment(keyword.toLowerCase());
    const terms = Array.from(segments).filter(segment => segment.isWordLike).map(segment => segment.segment);
    const topics = [];
    const seen = new Set<number>();
    for (const { _source: topic } of data.hits) {
      if (!topic?.id || !/^[1-9]\d{0,9}$/.test(String(topic.id)) || !Number.isInteger(topic.id) || seen.has(topic.id) ||
          typeof topic.title !== "string" || typeof topic.created !== "string") continue;
      const title = topic.title.trim();
      const searchable = (title + " " + (topic.content || "")).toLowerCase();
      if (!terms.length || !terms.every(term => searchable.includes(term))) continue;
      if (!/[?？]|求助|请教|求推荐|多少钱|怎么|有没有|如何|哪[个里些家]|能否|能不能|是不是|[吗么][啊呀呢\s]*$/.test(title)) continue;
      const observedOn = topic.created.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(observedOn) || !Number.isFinite(Date.parse(observedOn)) ||
          new Date(observedOn).toISOString().slice(0, 10) !== observedOn) continue;
      seen.add(topic.id);
      topics.push({ id: topic.id, title, observedOn, reference: "https://cn.v2ex.com/t/" + topic.id });
    }
    return NextResponse.json({ topics });
  } catch {
    return NextResponse.json({ error: "公开索引暂时无法读取，可以打开社区搜索核对原帖，或稍后重试。" }, { status: 502 });
  }
}

export const GET = workspaceGet(handleGet);
