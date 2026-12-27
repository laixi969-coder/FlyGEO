import { BusinessError } from "./database";
import { outboundFetch } from "@/lib/server/outbound";
import { publicationLink } from "@/lib/geo/gatewayDispatcher";
import type { Placement, Publication } from "@/lib/geo/publishers";

// https://meitijuzhen.com/docs/api • money crosses the API boundary in yuan.
const errors: Record<string, string> = {
  UNAUTHORIZED: "API Key 无效，请重新接入",
  DISABLED: "该发稿账号已停用",
  NEED_RECHARGE: "供应商要求先充值到账。未充值账号仅能累计查询部分媒体。",
  INSUFFICIENT_BALANCE: "媒体矩阵余额不足，本次未下单",
  DUP: "供应商已有同稿订单，请核对原单，未强制重投",
  PRICE_CHANGED: "供应商报价已变，请重新查询并确认",
  RATE_LIMIT: "供应商限流，请稍后查询",
};
export class RejectedOrder extends BusinessError {}
async function request(key: string, path: string, body?: unknown) {
  const res = await outboundFetch("https://meitijuzhen.com/api/v1" + path, {
    publishing: true,
    signal: AbortSignal.timeout(15000),
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (res.ok && data?.ok === true) return data;
  if (
    res.status >= 400 &&
    res.status < 500 &&
    data?.ok === false &&
    typeof data.code === "string" &&
    Object.hasOwn(errors, data.code)
  )
    throw new RejectedOrder(errors[data.code], 422);
  throw new BusinessError("未收到媒体矩阵的有效回执（HTTP " + res.status + "）", 502);
}

function fen(yuan: unknown) {
  if (
    typeof yuan === "number" &&
    Number.isSafeInteger(Math.round(yuan * 100)) &&
    yuan >= 0 &&
    Math.abs(yuan * 100 - Math.round(yuan * 100)) < 0.00001
  )
    return Math.round(yuan * 100);
  throw new BusinessError("金额格式有误，已停止交易", 502);
}
export async function balance(key: string) {
  return fen((await request(key, "/balance")).balance);
}
function target(row: Partial<Placement>) {
  if (
    !Number.isSafeInteger(row?.model_id) ||
    !row.model_id ||
    row.model_id < 1 ||
    row.model_id === 13 ||
    typeof row.rid !== "string" ||
    !row.rid.trim() ||
    row.rid.length > 128
  )
    throw new BusinessError("请选择图文媒体");
  return { model_id: row.model_id, rid: row.rid };
}
export async function searchMedia(key: string, query: Record<string, unknown>) {
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const page = Number(query.page ?? 1);
  if (q.length > 100 || !Number.isSafeInteger(page) || page < 1 || page > 10000)
    throw new BusinessError("请核对关键词与页码");
  const params = new URLSearchParams({ q, page: String(page), page_size: "20" });
  if (query.mediaType === "website") params.set("model_id", "1");
  if (query.geo !== false) params.set("geo", "1");
  if (query.max) {
    if (typeof query.max !== "string" || !/^\d{1,8}(\.\d{1,2})?$/.test(query.max) || Number(query.max) <= 0)
      throw new BusinessError("请填写有效的单篇预算");
    params.set("price_max", query.max);
  }
  const data = await request(key, "/media?" + params);
  if (!Array.isArray(data.items) || !Number.isSafeInteger(data.total))
    throw new BusinessError("媒体库响应异常", 502);
  const items: Placement[] = [];
  for (const row of data.items) {
    if (row?.model_id === 13 || !row?.price || typeof row.name !== "string" || !row.name.trim()) continue;
    items.push({
      ...target(row),
      name: row.name,
      fen: fen(row.price),
      sample: publicationLink(row.case_url),
      details: [row.type_name, row.pindao, row.quyu, row.link_type, row.speed, row.note]
        .filter((t) => typeof t === "string" && t.trim())
        .join(" · ")
        .slice(0, 500),
    });
  }
  return { items, page, more: page * 20 < data.total };
}

export async function quote(key: string, selection: Placement, checkSample = false) {
  const ref = target(selection);
  const { items } = await request(key, "/media/quote", { items: [ref] });
  const row = Array.isArray(items) && items.length === 1 && items[0];
  if (
    row?.available !== true ||
    row.model_id !== ref.model_id ||
    row.rid !== ref.rid ||
    typeof row.name !== "string" ||
    !row.name.trim() ||
    row.name !== selection.name ||
    !(selection.fen > 0) ||
    fen(row.price) !== selection.fen
  )
    throw new BusinessError("媒体或价格有变，请重新查询确认", 409);
  let sample = publicationLink(row.case_url);
  if (checkSample && !sample) {
    const list = await searchMedia(key, { q: row.name, geo: false });
    sample = list.items.find(
      (m) => m.rid === ref.rid && m.model_id === ref.model_id && m.name === row.name && m.fen === selection.fen,
    )?.sample;
  }
  return { ...ref, name: row.name as string, fen: selection.fen, sample };
}

export async function matrixOrder(
  key: string,
  o: Publication,
  send?: { slot: Placement; html: string },
): Promise<Publication> {
  const test = o.mode === "test";
  const { order: r } = send
    ? await request(key, "/orders", {
        order_id: o.id,
        ...target(send.slot),
        max_price: o.fen / 100,
        title: o.title,
        content_html: send.html,
        is_test: test,
      })
    : await request(key, "/orders/" + o.id);
  if (
    r?.order_id !== o.id ||
    r.is_test !== test ||
    (!test && r.test_note) ||
    !r.order_no ||
    typeof r.order_no !== "string" ||
    (o.remoteId && r.order_no !== o.remoteId) ||
    r.media_name !== o.destination ||
    fen(r.price) > o.fen ||
    (!test && !r.price)
  )
    throw new BusinessError("回执与订单不一致，请在供应商后台核对", 502);
  const next = { ...o, remoteId: r.order_no, fen: test ? o.fen : fen(r.price), updated: Date.now() };
  switch (r.status) {
    case "scheduled":
    case "ordered":
      return {
        ...next,
        state: "submitted",
        note: r.status === "scheduled" ? "已排期，等待提交" : "已交媒体，等待出稿",
      };
    case "published": {
      if (test) return { ...next, state: "tested", note: "测试通过，未向媒体发文、不扣款" };
      const links = new Set<string>();
      if (Array.isArray(r.links))
        for (const raw of r.links) {
          const url = publicationLink(raw);
          if (url) links.add(url);
        }
      if (!links.size) throw new BusinessError("供应商尚未回传可用链接", 502);
      return { ...next, state: "published", note: "媒体已回传发布链接", links: [...links] };
    }
    case "withdrawn":
    case "refunded":
    case "failed":
      return {
        ...next,
        state: r.status,
        note:
          ({ withdrawn: "已取消", refunded: "媒体退稿，已退款", failed: "下单失败" } as Record<string, string>)[
            r.status
          ] + (typeof r.reason === "string" && r.reason ? " · " + r.reason.slice(0, 180) : ""),
      };
    default:
      throw new BusinessError("未知的供应商状态", 502);
  }
}
