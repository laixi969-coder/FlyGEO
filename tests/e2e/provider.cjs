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
const orders = new Map();
const placement = {model_id:1,rid:"m0012abc",name:"模拟行业期刊",case_url:"https://press.example/history",price:16.35,available:true};
transport.fetch = async (url, init) => {
  if(url.href===placement.case_url){
    if(Object.keys(init.headers).length) throw Error("credentials leaked");
    const text="<title>咖啡机选购记要</title>"+("<p>青山咖啡"+"记录清洁方式。".repeat(20)+"</p>").repeat(2);
    return new Response(text,{headers:{"content-type":"text/html"}});
  }
  if (url.hostname === "meitijuzhen.com") {
    if (init.headers.authorization !== "Bearer fixture-media-key") throw Error("Wrong publisher key");
    const ok = data=>Response.json({ok:true,...data});
    if(url.pathname.endsWith("/balance")) return ok({balance:100});
    if(url.pathname.endsWith("/media")) return ok({items:[placement],total:1});
    if(url.pathname.endsWith("/media/quote")) return ok({items:[placement]});
    if(url.pathname.endsWith("/orders")) {
      const {order_id,is_test,max_price,title}=JSON.parse(init.body);
      trace({kind:"matrix",is_test,max_price,title});
      const order={order_id,order_no:"MOCK-"+(is_test?"TEST":"LIVE"),media_name:placement.name,
        price:placement.price,status:"ordered",is_test,links:[]};
      orders.set(order_id,order);
      return ok({order});
    }
    const order=orders.get(url.pathname.split("/").pop());
    if(order) return ok({order:{...order,status:"published",
      links:[order.is_test?"https://example.com/meitijuzhen-test/MOCK":"https://press.example/a-123"]}});
    throw Error("Unexpected publishing endpoint");
  }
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
