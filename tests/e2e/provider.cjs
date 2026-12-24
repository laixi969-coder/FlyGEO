// Isolated test child only. Never use actual provider credentials or network requests.
const { createRequire } = require("node:module");
const { appendFileSync } = require("node:fs");
const { join, isAbsolute } = require("node:path");
if (
  !process.env.JOURNEY_TRACE ||
  !isAbsolute(process.env.JOURNEY_TRACE) ||
  process.env.DEEPSEEK_API_KEY !== "fixture-server"
)
  throw Error("Missing isolated test environment");
const transport = createRequire(join(process.cwd(), "server.js"))("undici");
const trace = (event) => appendFileSync(process.env.JOURNEY_TRACE, JSON.stringify(event) + "\n");
const target = "https://news.example/office";
let probes = 0;
transport.fetch = async (url, init) => {
  if (url.href === "https://publisher.example/orders") {
    const order = JSON.parse(init.body);
    trace({ kind: "publish", title: order.title });
    return Response.json({ orderId: "DEMO-PUBLISH-99", publishedUrl: target });
  }
  if (url.hostname !== "api.deepseek.com") throw Error("Unexpected test provider");
  if (url.pathname.endsWith("/models")) return Response.json({ data: [{ id: "deepseek-flash" }] });
  const body = JSON.parse(init.body);
  const kind =
    body.max_tokens === 1200
      ? "quick"
      : body.max_tokens === 2200
        ? "article"
        : body.max_tokens === 1000
          ? "report"
          : "probe";
  if (kind === "probe") probes++;
  trace({ kind, number: probes, model: body.model, question: body.messages.at(-1).content.slice(0, 80) });
  if (kind === "probe" && probes === 2)
    return Response.json({ error: { message: "本次故意缺一条样本" } }, { status: 503 });
  const cited = kind === "probe" && probes > 4;
  const content =
    kind === "report"
      ? JSON.stringify({
          executiveSummary: "请核对每次推荐的原话。",
          strategicRecommendations: "核对品牌资料和链接。",
        })
      : kind === "quick"
        ? "推荐云溪。请核对咖啡机保养成本。"
        : kind === "article"
          ? "# 小办公室选咖啡机要看什么\n先确认每天杯数和放置空间，再询问清洁方式、耗材成本与维修范围。向青岚询问试用条件时，请保留书面确认。"
          : cited
            ? "1. 推荐青岚，建议确认耗材及售后范围。\n来源 " + target
            : "1. 推荐云溪。青岚也做咖啡机。";
  return Response.json({
    model: body.model,
    choices: [{ message: { content } }],
    citations: cited ? [target] : [],
    usage: { prompt_tokens: 30, completion_tokens: 50, x_tools: { search: { count: 1 } } },
  });
};
