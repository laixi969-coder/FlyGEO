import { api } from "@/lib/business/client";
import { useGeoStore } from "@/store/useGeoStore";
import { savedLocally } from "@/store/workspaceStorage";
import { contentIdentity, publishers, type Publication, type PublisherHome } from "./publishers";

export async function readPublications(brand: string) {
  const home = await api<PublisherHome>("/api/geo/publishers", { action: "home", brand });
  for (const order of home.orders) await attachReceipt(brand, order);
  return home;
}

async function attachReceipt(brandId: string, order: Publication) {
  if (order.mode !== "live" || order.state !== "published" || !order.links.length) return;
  const state = useGeoStore.getState();
  if (state.mediaOrders.some((m) => m.brandId === brandId && m.submissionKey === order.id)) return;
  const a = state.articles.find(
    (item) => item.brandId === brandId && item.id === order.articleId && item.revision === order.revision,
  );
  let matches = false;
  if (a) {
    const bytes = new TextEncoder().encode(contentIdentity(a.title, a.content));
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    matches =
      Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("") === order.contentHash;
  }
  const current = useGeoStore.getState();
  const exact = matches && a && current.articles.includes(a) ? a : undefined;
  if (current.activeBrandId !== brandId) return;
  const created = current.addMediaOrder({
    brandId,
    submissionKey: order.id,
    externalOrderId: order.remoteId,
    channelId: order.provider,
    channelName: order.destination,
    platform: publishers[order.provider],
    gatewayId: "direct-" + order.provider + "-" + order.destination,
    gatewayName: publishers[order.provider],
    priceYuan: (order.chargedFen??order.fen) / 100,
    articleId: order.articleId,
    articleTitle: order.title,
    articleRevision: order.revision,
    articleSnapshot: exact && {
      title: exact.title,
      content: exact.content,
      editorialChecks: exact.editorialChecks,
      targetPrompt: exact.targetPrompt,
    },
    status: "published",
    publishedUrl: order.links[0],
    dispatchNote: order.note,
    providerReceipt: { recordedAt: new Date(order.updated).toISOString(), links: order.links },
  });
  if (exact && !exact.publishedUrl && created.submissionKey === order.id)
    current.updateArticle(exact.id, { publishedUrl: order.links[0] });
  await savedLocally();
}
