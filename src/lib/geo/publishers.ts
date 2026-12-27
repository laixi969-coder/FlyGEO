import type { GeoArticle } from "@/types/geo";

export const publishers = {
  matrix: "媒体矩阵",
  wechat: "微信公众号",
  wordpress: "WordPress",
  ghost: "Ghost",
} as const;
export type Publisher = keyof typeof publishers;
export type PublishMode = "test" | "draft" | "live";
export type Placement = { model_id: number; rid: string; name: string; fen: number; details?: string };
export type Cover = { id: string; name: string; url?: string };
export type PublisherAccount = { provider: Publisher; site: string; balance?: number };
export type Publication = {
  id: string;
  provider: Publisher;
  mode: PublishMode;
  destination: string;
  fen: number;
  title: string;
  articleId?: string;
  revision?: number;
  contentHash: string;
  state:
    "sending" | "submitted" | "unknown" | "published" | "draft" | "tested" | "failed" | "refunded" | "withdrawn";
  note: string;
  links: string[];
  remoteId?: string;
  draftId?: string;
  created: number;
  updated: number;
};
export type PublisherHome = { polling: boolean; accounts: PublisherAccount[]; orders: Publication[] };
export type PublishPreview = {
  ticket: string;
  expires: number;
  order: Publication;
  html: string;
  balance?: number;
};
export const money = (fen: number) => "¥" + (fen / 100).toFixed(2);
export function submissionArticle(a: GeoArticle) {
  const { id, brandId, title, content, revision, claimEvidence, editorialChecks, forbiddenHits } = a;
  return {
    id,
    brandId,
    title,
    content,
    revision,
    claimEvidence: claimEvidence?.filter((c) => c.revision === revision),
    editorialChecks,
    forbiddenHits,
  };
}
export function trackable(o: Publication) {
  if (o.provider === "wechat") return o.state === "submitted" && !!o.remoteId;
  return o.provider === "matrix" && ["sending", "unknown", "submitted"].includes(o.state);
}
export function contentIdentity(title: string, content: string) {
  return JSON.stringify([title, content]);
}
