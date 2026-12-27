import { FormData } from "undici";
import { articleDocx } from "@/lib/geo/pressFiles";
import { publicationLink } from "@/lib/geo/gatewayDispatcher";
import type { CitationLead, Placement, Publication } from "@/lib/geo/publishers";
import { outboundFetch } from "@/lib/server/outbound";
import { BusinessError } from "./database";
import { RejectedOrder } from "./mediaMatrix";

// https://geo-docs.yueyuezi.com/intergration/api-doc (媒体发稿 API)
// The supplier accepts no idempotency key and re-prices when it receives the DOCX.
// Only a confirmed, durably reserved order may POST. Never retry a write.
type Account = { key: string; user: string };
const base = "https://geo.yueyuezi.com/open-api/v1";
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export function unicornAccount(key: string, workspace: unknown) {
  const user = typeof workspace === "string" ? workspace.trim() : "";
  if (user && !/^[a-z0-9]{8}$/i.test(user) && !uuid.test(user))
    throw new BusinessError("工作区 ID 应为 8 位或 UUID，也可留空");
  return { key, user, provider: "unicorn" as const, site: "geo.yueyuezi.com" + (user ? " · " + user : "") };
}
async function api(a: Account, path: string, body?: FormData) {
  const headers: Record<string, string> = { "X-API-Key": a.key };
  if (a.user) headers["X-Active-Workspace"] = a.user;
  const res = await outboundFetch(base + path, {
    publishing: true,
    headers,
    body,
    method: body ? "POST" : "GET",
    signal: AbortSignal.timeout(18000),
  });
  const json = await res.json().catch(() => null);
  if (res.ok && json?.data && typeof json.data === "object") return json.data;
  if (res.status === 402 && json?.error?.code === "insufficient_balance")
    throw new RejectedOrder("独角兽余额不足，未扣款", 422);
  if (!body && (res.status === 401 || res.status === 403))
    throw new BusinessError("请核对独角兽 API Key、工作区和权限", 422);
  throw new BusinessError("未收到独角兽的有效回执（HTTP " + res.status + "）", 502);
}
export async function unicornBalance(a: Account) {
  const { balance_cents: n } = await api(a, "/account/balance");
  if (!Number.isSafeInteger(n) || n < 0) throw new BusinessError("余额格式有误", 502);
  return Number(n);
}
export async function unicornBrands(a: Account): Promise<{ id: string; name: string }[]> {
  const data = await api(a, "/brands");
  if (!Array.isArray(data)) throw new BusinessError("品牌列表无效", 502);
  return data
    .filter(
      (b) =>
        b?.is_active === true &&
        typeof b.id === "string" &&
        uuid.test(b.id) &&
        typeof b.name === "string" &&
        b.name.trim(),
    )
    .map(({ id, name }) => ({ id, name }));
}
async function activeBrand(a: Account, brandId: unknown) {
  const brand = (await unicornBrands(a)).find((b) => b.id === brandId);
  if (!brand) throw new BusinessError("请选择当前独角兽工作区中的启用品牌", 409);
  return brand;
}

// Third-party counts are leads only. They never enter workspace probes or payment eligibility.
export async function unicornCitations(a: Account, brandId: unknown): Promise<CitationLead[]> {
  const brand = await activeBrand(a, brandId);
  const rows = await api(a, "/brands/" + brand.id + "/citations?days=30");
  if (!Array.isArray(rows)) throw new BusinessError("引用来源格式有误", 502);
  const leads = new Map<string, CitationLead>();
  for (const r of rows) {
    const url = publicationLink(r?.source_url);
    if (
      !url ||
      !Number.isSafeInteger(r.cite_count) ||
      r.cite_count < 1 ||
      typeof r.keyword !== "string" ||
      !r.keyword.trim() ||
      typeof r.platform !== "string" ||
      !r.platform.trim()
    )
      continue;
    const key = JSON.stringify([url, r.platform, r.keyword]);
    if ((leads.get(key)?.count ?? 0) < r.cite_count)
      leads.set(key, { url, platform: r.platform, keyword: r.keyword, count: r.cite_count });
  }
  return [...leads.values()].sort((x, y) => y.count - x.count);
}
export async function unicornMedia(a: Account, input: Record<string, unknown>) {
  const q = typeof input.q === "string" ? input.q.trim() : "";
  const page = Number(input.page ?? 1);
  const kind = input.mediaType === "wemedia" ? "wemedia" : "website";
  if (q.length > 140 || !Number.isSafeInteger(page) || page < 1 || page > 10000)
    throw new BusinessError("请核对关键词与页码");
  const params = new URLSearchParams({
    media_type: kind,
    page_no: String(page),
    page_size: "20",
    sort: "price_asc",
  });
  if (q) params.set("title", q);
  if (input.max) {
    if (typeof input.max !== "string" || !/^\d{1,8}(\.\d{1,2})?$/.test(input.max) || Number(input.max) <= 0)
      throw new BusinessError("请核对单篇预算");
    params.set("price_max", input.max);
  }
  const data = await api(a, "/press/media?" + params);
  if (!Array.isArray(data.resources) || !Number.isSafeInteger(data.total) || data.page_no !== page)
    throw new BusinessError("媒体库响应异常", 502);
  const items: Placement[] = [];
  for (const r of data.resources) {
    if (
      r?.media_type !== kind ||
      typeof r.id !== "string" ||
      !r.id.trim() ||
      typeof r.name !== "string" ||
      !r.name.trim() ||
      !Number.isSafeInteger(r.unit_price_cents) ||
      r.unit_price_cents <= 0
    )
      continue;
    items.push({
      rid: r.id,
      name: r.name,
      model_id: kind === "website" ? 1 : 2,
      fen: r.unit_price_cents,
      sample: publicationLink(r.case_link),
      details: [r.industry, r.region, r.link_type, r.publish_time, r.remarks]
        .filter((s) => typeof s === "string" && s.trim())
        .join(" · ")
        .slice(0, 500),
    });
  }
  return { page, more: data.total > page * 20, items };
}
export async function unicornQuote(a: Account, slot: Placement, brandId: unknown) {
  if (typeof slot?.name !== "string" || !slot.name.trim() || ![1, 2].includes(slot.model_id))
    throw new BusinessError("请选择有效媒体");
  const brand = await activeBrand(a, brandId);
  const mediaType = slot.model_id === 1 ? "website" : "wemedia";
  const { items } = await unicornMedia(a, { q: slot.name, mediaType });
  const target = items.find((m) => m.rid === slot.rid && m.name === slot.name && m.fen === slot.fen);
  if (!target) throw new BusinessError("未确认同一媒体的最新报价，请重新查询", 409);
  const { rid, name, fen, model_id, sample } = target;
  return { brand, slot: { rid, name, fen, model_id, sample } };
}
export async function unicornOrder(a: Account, o: Publication, content?: string): Promise<Publication> {
  let form: FormData | undefined;
  if (content !== undefined) {
    form = new FormData();
    const file = new Blob([new Uint8Array(articleDocx({ title: o.title, content }))], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    form.append("file", file, "article.docx");
    form.append(
      "resources",
      JSON.stringify([{ id: o.resourceId, name: o.destination, media_type: o.resourceType }]),
    );
    form.append("title", o.title);
    form.append("brand_id", o.remoteBrand!);
  } else if (!o.remoteId) throw new BusinessError("缺少供应商订单号", 409);
  const r = await api(a, form ? "/press/orders" : "/press/orders/" + encodeURIComponent(o.remoteId!), form);
  const item =
    Array.isArray(r.publishing_items) && r.publishing_items.length === 1 ? r.publishing_items[0] : undefined;
  if (
    typeof r.order_no !== "string" ||
    !/^UPRS[\w-]{1,60}$/.test(r.order_no) ||
    (o.remoteId && r.order_no !== o.remoteId) ||
    r.currency !== "CNY" ||
    r.title !== o.title ||
    item?.resource_id !== o.resourceId ||
    item.media_name !== o.destination ||
    item.media_type !== o.resourceType ||
    !Number.isSafeInteger(r.amount_cents) ||
    r.amount_cents < 0 ||
    r.amount_cents !== item.price_cents
  )
    throw new BusinessError("独角兽回执与订单不匹配，请查原单", 502);
  const next = { ...o, remoteId: r.order_no as string, chargedFen: Number(r.amount_cents), updated: Date.now() };
  const diff = next.chargedFen !== o.fen ? "成交价与预览不同，请核对流水。" : "";
  if (item.publish_status === "refunded" || r.order_status === "refunded")
    return { ...next, state: "refunded", note: diff + "已退款" };
  if (item.publish_status === "rejected")
    return { ...next, state: "failed", note: diff + "媒体已退稿，退款以流水为准" };
  if (r.order_status === "paid" && item.publish_status === "published") {
    const link = publicationLink(item.published_url);
    if (link) return { ...next, state: "published", note: diff + "媒体已回传链接", links: [link] };
  }
  return { ...next, state: "submitted", note: diff + "已受理，等待有效发布链接" };
}
