import { checkTrial, placementKey } from "./firstPlacement";
import { hostOf } from "../geo/firstPlacement";
import { stillPublished } from "@/lib/server/pressPage";
import { publicationLink } from "@/lib/geo/gatewayDispatcher";
import { outletImpact, type Impact } from "@/lib/geo/pressImpact";
import {
  unicornAccount,
  unicornBalance,
  unicornBrands,
  unicornCitations,
  unicornMedia,
  unicornQuote,
  unicornOrder,
} from "./unicornPress";
import { randomUUID } from "node:crypto";
import { ADMIN_WORKSPACE_ID } from "@/data/pricing";
import { atomic, BusinessError, customer, db, dbFilePath, digest, rows } from "./database";
import { encryptSecret, decryptSecret } from "./secrets";
import { balance, matrixOrder, quote, RejectedOrder, searchMedia } from "./mediaMatrix";
import { checkWechat, wechatReceipt, wechatCovers, wechatToken, sendWechat } from "./wechatPublisher";
import { publicUrl } from "@/lib/server/outbound";
import { dispatchToGateway, markdownToSimpleHtml } from "@/lib/geo/gatewayDispatcher";
import { publishIssue } from "@/lib/geo/publication";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import {
  contentIdentity,
  publishers,
  trackable,
  type Placement,
  type Publication,
  type Publisher,
  type PublisherAccount,
  type PublisherHome,
  type PublishPreview,
} from "@/lib/geo/publishers";
import type { DistributionGateway, GeoArticle } from "@/types/geo";

type Credentials = { provider: Publisher; key: string; user: string; site: string };
type Scope = [owner: string, brand: string];
type Input = Record<string, unknown>;
function text(value: unknown, limit = 160) {
  if (typeof value !== "string" || !value.trim() || value.length > limit || /[\u0000-\u001f]/.test(value))
    throw new BusinessError("请核对品牌、站点和账号信息");
  return value.trim();
}
function credentials(provider: Publisher, input: Input): Credentials {
  const key = text(input.key, 2048);
  if (provider === "unicorn") return unicornAccount(key, input.workspace);
  if (provider === "matrix") return { provider, key, site: "meitijuzhen.com", user: "" };
  if (provider === "wechat") {
    const user = text(input.user);
    if (!/^wx[a-z0-9]{12,30}$/i.test(user)) throw new BusinessError("请核对公众号 AppID");
    return { provider, key, user, site: "公众号 " + user };
  }
  const url = publicUrl(text(input.site, 512));
  if (url.protocol !== "https:" || url.search || url.hash || /\/(?:wp-json|ghost\/api)(?:\/|$)/.test(url.pathname))
    throw new BusinessError("请填写 HTTPS 站点根地址，去掉接口路径和参数");
  const site = url.href.replace(/\/+$/, "");
  if (provider === "ghost" && !/^[\w-]+:([a-f0-9]{2}){16,}$/i.test(key))
    throw new BusinessError("请填写 Ghost Admin API Key（id:secret）");
  const user = provider === "wordpress" ? text(input.user) : "";
  if (user.includes(":")) throw new BusinessError("请核对站点用户名");
  return { provider, key, user, site };
}
function saved(scope: Scope, p: Publisher) {
  const row = db()
    .prepare("SELECT secret,generation FROM publisher_accounts WHERE owner=? AND brand=? AND provider=?")
    .get(...scope, p);
  if (!row) throw new BusinessError("请先验证该品牌的发文账号", 409);
  const account: Credentials = JSON.parse(decryptSecret(String(row.secret), dbFilePath()));
  return { account, generation: String(row.generation) };
}
function cms(a: Credentials, draft = false): DistributionGateway {
  if (a.provider !== "wordpress" && a.provider !== "ghost") throw new BusinessError("渠道不匹配");
  return {
    id: a.provider,
    name: publishers[a.provider],
    preset: a.provider,
    scope: "media",
    enabled: true,
    authMode: a.user ? "basic" : "bearer",
    apiKey: a.user || a.key,
    apiSecret: a.user ? a.key : undefined,
    endpointUrl: a.site,
    publishStatus: draft ? "draft" : "publish",
    createdAt: new Date().toISOString(),
  };
}
async function verify(a: Credentials): Promise<PublisherAccount> {
  const result = { provider: a.provider, site: a.site };
  if (a.provider === "unicorn") return { ...result, balance: await unicornBalance(a) };
  if (a.provider === "matrix") return { ...result, balance: await balance(a.key) };
  if (a.provider === "wechat") {
    await wechatToken(a);
    return result;
  }
  const test = await dispatchToGateway({ gateway: cms(a), kind: "test" });
  if (!test.ok) throw new BusinessError("未通过站点验证，请检查站点地址、网络、账号和应用密钥", 422);
  return result;
}
function home(scope: Scope): PublisherHome {
  const accounts = db()
    .prepare("SELECT provider,site FROM publisher_accounts WHERE owner=? AND brand=?")
    .all(...scope)
    .map((r) => ({ provider: r.provider as Publisher, site: String(r.site) }));
  return {
    accounts,
    polling: process.env.FLYGEO_PUBLISHER_POLLING !== "0",
    orders: rows<Publication>(
      "SELECT receipt AS data FROM publisher_orders WHERE owner=? AND brand=? ORDER BY created DESC",
      ...scope,
    ),
  };
}
function orderById(scope: Scope, id: string) {
  const [order] = rows<Publication>(
    "SELECT receipt AS data FROM publisher_orders WHERE owner=? AND brand=? AND id=?",
    ...scope,
    id,
  );
  if (!order) throw new BusinessError("未找到该品牌的订单", 404);
  return order;
}
// Compare-and-swap prevents a delayed poll from overwriting a newer receipt.
function record(scope: Scope, before: Publication, after: Publication) {
  const retryable = ["failed", "refunded", "withdrawn"].includes(after.state);
  db()
    .prepare(
      "UPDATE publisher_orders SET receipt=?, next_poll=?,reservation=CASE WHEN ? THEN NULL ELSE reservation END WHERE owner=? AND brand=? AND id=? AND receipt=?",
    )
    .run(
      JSON.stringify(after),
      trackable(after) ? after.updated + 120000 : null,
      Number(retryable),
      ...scope,
      before.id,
      JSON.stringify(before),
    );
  return orderById(scope, before.id);
}
async function refreshReceipt(scope: Scope, account: Credentials, order: Publication) {
  const next =
    order.provider === "unicorn"
      ? await unicornOrder(account, order)
      : order.provider === "wechat"
        ? await wechatReceipt(account, order)
        : await matrixOrder(account.key, order);
  return record(scope, order, next);
}

// A background job can only read an existing external order. Never dispatch from this path.
export async function pollNextPublication(workspace: boolean, now = Date.now()) {
  const job = db()
    .prepare(
      `UPDATE publisher_orders SET next_poll=? WHERE id=(
    SELECT p.id FROM publisher_orders p JOIN publisher_accounts a ON
      a.owner=p.owner AND a.brand=p.brand AND a.provider=json_extract(p.receipt,'$.provider')
    WHERE p.next_poll<=? AND p.created>=? AND (p.owner='workspace')=?
    ORDER BY p.next_poll LIMIT 1
  ) RETURNING owner,brand,receipt`,
    )
    .get(now + 10 * 60000, now, now - 7 * 86400000, Number(workspace));
  if (!job) return false;
  const owner = String(job.owner),
    scope: Scope = [owner, String(job.brand)];
  const order: Publication = JSON.parse(String(job.receipt));
  if (
    !workspace &&
    owner !== "customer:" + ADMIN_WORKSPACE_ID &&
    customer(owner.slice("customer:".length))?.status !== "active"
  )
    return true;
  if (trackable(order)) await refreshReceipt(scope, saved(scope, order.provider).account, order);
  return true;
}

async function dispatch(a: Credentials, o: Publication, content: string, slot?: Placement): Promise<Publication> {
  if (a.provider === "unicorn") return unicornOrder(a, o, content);
  if (slot) return matrixOrder(a.key, o, { slot, html: markdownToSimpleHtml(content) });
  const res = await dispatchToGateway({
    gateway: cms(a, o.mode === "draft"),
    kind: "media",
    maxRetries: 0,
    mediaPayload: {
      title: o.title,
      content,
      brandName: "",
      platform: a.provider,
      channelId: a.provider,
      channelName: a.site,
    },
  });
  if (!res.ok) {
    if ([400, 401, 403, 404, 422].includes(res.httpStatus ?? 0))
      throw new RejectedOrder("站点拒绝发文，请核对写入权限或稿件要求");
    throw new Error("unconfirmed");
  }
  const links = res.publishedUrl ? [res.publishedUrl] : [];
  return {
    ...o,
    state: o.mode === "draft" ? "draft" : links.length ? "published" : "unknown",
    links,
    remoteId: res.externalOrderId,
    note: res.message,
    updated: Date.now(),
  };
}
function articleFor(brand: string, input: unknown) {
  const a = input as GeoArticle;
  if (
    a?.brandId !== brand ||
    typeof a?.content !== "string" ||
    a.content.length > 200000 ||
    typeof a.title !== "string" ||
    a.title.length > 300 ||
    !text(a.id)
  )
    throw new BusinessError("请选择当前品牌的有效稿件", 422);
  const issue = publishIssue(a);
  if (issue) throw new BusinessError(issue, 422);
  return a;
}

// Like editorial sign-off, the operator owns the local measurement history. Bind
// its summary to this quote and re-check the case URL from the vendor itself.
async function requireImpact(raw: unknown, article: GeoArticle, slot: Placement, now: number, brandName: unknown) {
  const x = raw as Impact;
  const reject = () => {
    throw new BusinessError("未匹配到该媒体的同题复投证据，未下单", 422);
  };
  if (
    x?.brandId !== article.brandId ||
    typeof article.targetPrompt !== "string" ||
    !article.targetPrompt.trim() ||
    typeof x.engine !== "string" ||
    !x.engine.trim() ||
    typeof x.articleId !== "string" ||
    !x.articleId ||
    !publicationLink(x.url) ||
    !outletImpact([x], article.targetPrompt, slot.name, slot.sample) ||
    !Array.isArray(x.rounds) ||
    x.rounds.length !== 3
  )
    reject();
  const [before, prior, recent] = x.rounds;
  if (
    x.rounds.some(
      (r) =>
        !r ||
        typeof r.id !== "string" ||
        !r.id ||
        ![r.n, r.at, r.recommended, r.cited].every(Number.isSafeInteger) ||
        r.n < 3 ||
        r.n !== before.n ||
        r.cited < 0 ||
        r.cited > r.recommended ||
        r.recommended > r.n,
    ) ||
    new Set(x.rounds.map((r) => r.id)).size !== 3 ||
    before.cited ||
    before.at <= 0 ||
    before.at >= prior.at ||
    recent.at - prior.at < 86400000 ||
    recent.at > now ||
    now - recent.at > 30 * 86400000 ||
    [prior, recent].some((r) => !r.cited || r.recommended <= before.recommended)
  )
    reject();
  if (!(await stillPublished(x.url, text(x.title, 300), text(brandName, 200))))
    throw new BusinessError("历史原文已失效、限制索引或未匹配标题和品牌，已暂停付费复投", 422);
}

export async function publisherAction(owner: string, input: Input, recheck: () => void) {
  const brand = text(input?.brand);
  if (brand === DEMO_BRAND_ID) throw new BusinessError("请切换到自己的品牌再接入发文账号", 403);
  const scope: Scope = [owner, brand];
  const { action } = input;
  if (action === "home") return home(scope);
  const provider = input.provider as Publisher;
  if (typeof provider !== "string" || !Object.hasOwn(publishers, provider))
    throw new BusinessError("请选择有效的发布渠道");
  if (action === "connect") {
    const a = credentials(provider, input);
    const info = await verify(a);
    recheck();
    db()
      .prepare(
        "INSERT INTO publisher_accounts(owner,brand,provider,site,secret,generation) VALUES(?,?,?,?,?,?) ON CONFLICT(owner,brand,provider) DO UPDATE SET site=excluded.site,secret=excluded.secret,generation=excluded.generation",
      )
      .run(...scope, provider, a.site, encryptSecret(JSON.stringify(a), dbFilePath()), randomUUID());
    return info;
  }
  if (action === "forget") {
    db()
      .prepare("DELETE FROM publisher_accounts WHERE owner=? AND brand=? AND provider=?")
      .run(...scope, provider);
    return { ok: true };
  }
  const { account: a, generation } = saved(scope, provider);
  const matrix = provider === "matrix";
  const unicorn = provider === "unicorn",
    paid = unicorn || matrix;
  if (action === "verify") return verify(a);
  if (action === "citations" && unicorn) return unicornCitations(a, input.remoteBrand);
  if (action === "brands" && unicorn) return unicornBrands(a);
  if (action === "search" && unicorn) return unicornMedia(a, input);
  if (action === "search" && matrix) return searchMedia(a.key, input);
  if (action === "covers" && provider === "wechat") return wechatCovers(a, input.page);
  if (action === "refresh" && (paid || provider === "wechat")) {
    const o = orderById(scope, text(input.id));
    if (o.provider !== provider) throw new BusinessError("发文账号不匹配", 409);
    if (!trackable(o)) return o;
    return refreshReceipt(scope, a, o);
  }
  if (action !== "prepare" && action !== "submit") throw new BusinessError("操作无效");
  const { mode } = input;
  if (mode !== "live" && !(matrix && mode === "test") && !(!paid && mode === "draft"))
    throw new BusinessError("发文方式无效");
  const article = mode === "test" ? undefined : articleFor(brand, input.article);
  const title = article?.title ?? "FlyGEO 接口测试稿";
  const content = article?.content ?? "仅用于验证测试单和回执，不提交媒体。";
  const html = markdownToSimpleHtml(content);
  const cover = provider === "wechat" ? text(input.cover, 512) : undefined;
  if (cover) checkWechat(title, html);
  const contentHash = digest(contentIdentity(title, content));
  if (unicorn && Array.from(title).length > 50) throw new BusinessError("独角兽标题最多 50 字，请修改原稿");
  const remote = unicorn ? await unicornQuote(a, input.slot as Placement, input.remoteBrand) : undefined;
  const slot = matrix
    ? await quote(a.key, input.slot as Placement, mode === "live" && !!(input.impact || input.trial))
    : remote?.slot;
  const impact = paid && mode === "live" ? input.impact : undefined;
  if (input.trial && (!paid || mode !== "live" || impact)) throw new BusinessError("首投与复投不能混用", 422);
  const trial = input.trial ? await checkTrial(owner, article!, slot!, input.trial) : undefined;
  if (!trial && paid && mode === "live" && (action === "submit" || impact))
    await requireImpact(impact, article!, slot!, Date.now(), input.brandName);
  const destination = slot?.name ?? a.site;
  const fen = slot?.fen ?? 0;
  const fingerprint = digest(
    JSON.stringify([
      scope,
      provider,
      generation,
      mode,
      article?.id,
      article?.revision,
      contentHash,
      slot,
      remote?.brand,
      impact,
      trial,
      input.trial,
      impact ? input.brandName : undefined,
      cover,
      html,
    ]),
  );
  const reservation = digest(
    JSON.stringify([scope, provider, mode, unicorn ? "unicorn" : a.site, slot?.model_id, slot?.rid, contentHash]),
  );
  const token = cover ? await wechatToken(a) : undefined;
  const current = token ? undefined : await verify(a);
  const now = Date.now();
  const o: Publication = {
    id: "FG" + randomUUID().replaceAll("-", ""),
    provider,
    mode,
    destination,
    resourceId: remote?.slot.rid,
    resourceType: remote ? (remote.slot.model_id === 1 ? "website" : "wemedia") : undefined,
    remoteBrand: remote?.brand.id,
    fen,
    title,
    articleId: article?.id,
    revision: article?.revision,
    contentHash,
    trial,
    placementKey:
      trial?.key ??
      (impact && slot?.sample
        ? placementKey(owner, brand, article!.targetPrompt, hostOf(slot.sample))
        : undefined),
    state: "sending",
    note: "已锁定提交，等待回执",
    created: now,
    updated: now,
    links: [],
  };
  recheck();
  atomic(() => {
    if (saved(scope, provider).generation !== generation)
      throw new BusinessError("发文账号已变更，请重新预览", 409);
    if (db().prepare("SELECT 1 FROM publisher_orders WHERE reservation=?").get(reservation))
      throw new BusinessError("该稿已在此渠道提交，请查原单，未重复提交", 409);
    if (
      trial &&
      db()
        .prepare(
          "SELECT 1 FROM publisher_orders WHERE owner=? AND brand=? AND reservation IS NOT NULL AND json_extract(receipt,'$.placementKey')=?",
        )
        .get(...scope, trial.key)
    )
      throw new BusinessError("本题在该媒体已有首投，请查原单或复测后再投", 409);
    if (action === "submit") {
      if (
        (trial && input.acceptTrial !== true) ||
        (unicorn && input.acceptSettlement !== true) ||
        input.confirm !== mode ||
        input.maxFen !== fen ||
        !db()
          .prepare("DELETE FROM publisher_quotes WHERE ticket=? AND fingerprint=? AND expires>?")
          .run(text(input.ticket), fingerprint, now).changes
      )
        throw new BusinessError("确认已失效或稿件有变，请重新预览", 409);
      if (mode === "live" && paid && (current?.balance ?? 0) < fen)
        throw new BusinessError("供应商余额不足，未下单", 422);
      db()
        .prepare(
          "INSERT INTO publisher_orders(id,owner,brand,created,receipt,reservation,next_poll) VALUES(?,?,?,?,?,?,?)",
        )
        .run(o.id, ...scope, now, JSON.stringify(o), reservation, matrix ? now + 120000 : null);
    }
  });
  if (action === "prepare") {
    const ticket = randomUUID(),
      expires = now + 5 * 60000;
    db().prepare("DELETE FROM publisher_quotes WHERE expires<=?").run(now);
    db().prepare("INSERT INTO publisher_quotes VALUES(?,?,?)").run(ticket, fingerprint, expires);
    return {
      ticket,
      expires,
      order: o,
      remoteName: remote?.brand.name,
      html,
      balance: current?.balance,
    } satisfies PublishPreview;
  }
  let result: Publication;
  try {
    result = cover && token ? await sendWechat(token, o, html, cover) : await dispatch(a, o, content, slot);
  } catch (error) {
    const rejected = error instanceof RejectedOrder;
    result = {
      ...o,
      state: rejected ? "failed" : "unknown",
      updated: Date.now(),
      note: rejected ? error.message : "尚未确认是否受理，请核对原单，系统不会自动重发",
    };
  }
  return record(scope, o, result);
}
