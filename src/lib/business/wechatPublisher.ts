import { outboundFetch } from "@/lib/server/outbound";
import { publicationLink } from "@/lib/geo/gatewayDispatcher";
import type { Publication, Cover } from "@/lib/geo/publishers";
import { BusinessError } from "./database";

type Account = { user: string; key: string };
const reasons: Record<number, string> = {
  40001: "请核对 AppSecret",
  40013: "请核对 AppID",
  40125: "请核对 AppSecret",
  40164: "请将 FlyGEO 服务端的出口 IP 加入公众号 IP 白名单",
  48001: "此账号缺少对应的接口权限",
  40007: "请重新选择有效的永久封面素材",
  45009: "接口调用已达限额，请稍后重试",
  45065: "请核对图文内容及发布权限",
};
class WechatRejected extends BusinessError {}
async function wx(path: string, payload: object, token?: string) {
  const url = new URL("https://api.weixin.qq.com/cgi-bin/" + path);
  if (token) url.searchParams.set("access_token", token);
  const res = await outboundFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json;charset=utf-8" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
    publishing: true,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || typeof data !== "object") throw new BusinessError("微信未返回有效响应", 502);
  if (data.errcode !== undefined && data.errcode !== 0) {
    if (!Number.isSafeInteger(data.errcode) || data.errcode <= 0)
      throw new BusinessError("微信服务繁忙，请核对处理结果", 502);
    throw new WechatRejected(
      "微信 " + data.errcode + " · " + (reasons[data.errcode] ?? "请检查公众号权限与素材"),
      422,
    );
  }
  return data;
}
export async function wechatToken(a: Account): Promise<string> {
  const data = await wx("stable_token", {
    grant_type: "client_credential",
    appid: a.user,
    secret: a.key,
    force_refresh: false,
  });
  if (typeof data.access_token !== "string" || !data.access_token) throw new BusinessError("公众号验证失败", 422);
  return data.access_token;
}
export async function wechatCovers(a: Account, page: unknown) {
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 10000)
    throw new BusinessError("素材页码无效");
  const data = await wx(
    "material/batchget_material",
    { type: "image", offset: (page - 1) * 20, count: 20 },
    await wechatToken(a),
  );
  if (!Array.isArray(data.item)) throw new BusinessError("微信未返回素材列表", 502);
  const items: Cover[] = [];
  for (const row of data.item) {
    if (typeof row?.media_id !== "string" || !row.media_id) continue;
    const link = publicationLink(row.url);
    const url = link ? new URL(link) : undefined;
    if (url) url.protocol = "https:";
    items.push({
      id: row.media_id,
      name: typeof row.name === "string" ? row.name : "封面图片",
      url: url && /(^|\.)qpic\.cn$/i.test(url.hostname) ? url.href : undefined,
    });
  }
  return { items, page, more: page * 20 < data.total_count };
}
export function checkWechat(title: string, html: string) {
  if (Array.from(title).length > 32 || Array.from(html).length >= 20000 || Buffer.byteLength(html) >= 1000000)
    throw new BusinessError("公众号标题限 32 字，正文排版后需少于 2 万字符和 1 MB，请在工坊修改", 422);
}
export async function sendWechat(
  token: string,
  o: Publication,
  html: string,
  cover: string,
): Promise<Publication> {
  let draft;
  try {
    draft = await wx(
      "draft/add",
      { articles: [{ article_type: "news", title: o.title, content: html, thumb_media_id: cover }] },
      token,
    );
  } catch (e) {
    if (e instanceof WechatRejected) return { ...o, state: "failed", note: e.message, updated: Date.now() };
    throw e;
  }
  if (typeof draft.media_id !== "string" || !draft.media_id) throw new BusinessError("微信未返回草稿编号", 502);
  const saved = { ...o, draftId: draft.media_id as string, updated: Date.now() };
  if (o.mode === "draft") return { ...saved, state: "draft", note: "已保存到公众号草稿箱" };
  try {
    const sent = await wx("freepublish/submit", { media_id: draft.media_id }, token);
    if (
      sent.errcode !== 0 ||
      !(typeof sent.publish_id === "string" || Number.isSafeInteger(sent.publish_id)) ||
      !sent.publish_id
    )
      throw new Error("missing publish id");
    return { ...saved, state: "submitted", remoteId: String(sent.publish_id), note: "微信已受理，等待发布结果" };
  } catch (e) {
    return {
      ...saved,
      state: e instanceof WechatRejected ? "failed" : "unknown",
      note: "草稿已保存。" + (e instanceof WechatRejected ? e.message : "发布状态待核对，请勿重复发送"),
    };
  }
}
export async function wechatReceipt(a: Account, o: Publication): Promise<Publication> {
  if (!o.remoteId || o.destination !== "公众号 " + a.user) throw new BusinessError("请接回原公众号查询", 409);
  const r = await wx("freepublish/get", { publish_id: o.remoteId }, await wechatToken(a));
  if (String(r.publish_id) !== o.remoteId || !Number.isInteger(r.publish_status))
    throw new BusinessError("微信任务号或状态异常", 502);
  const next = { ...o, updated: Date.now() };
  if (r.publish_status === 1) return next;
  if (r.publish_status >= 2 && r.publish_status <= 6)
    return {
      ...next,
      state: "failed",
      note: ["", "", "原创校验未通过", "发布失败", "微信审核未通过", "文章已删除", "文章已被平台封禁"][
        r.publish_status
      ],
    };
  const items = r.article_detail?.item;
  const link = Array.isArray(items) && items.length === 1 && publicationLink(items[0]?.article_url);
  if (r.publish_status !== 0 || !link || !/^https?:\/\/mp\.weixin\.qq\.com\/s(?:[/?]|$)/i.test(link))
    throw new BusinessError("微信未回传匹配的永久文章链接", 502);
  return { ...next, state: "published", links: [link], note: "微信已回传发布链接" };
}
