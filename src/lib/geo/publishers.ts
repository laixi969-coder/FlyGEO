import type { GeoArticle } from "@/types/geo";

export const publishers = {
  matrix: "媒体矩阵",
  unicorn: "独角兽 GEO",
  wechat: "微信公众号",
  wordpress: "WordPress",
  ghost: "Ghost",
} as const;
export type Publisher = keyof typeof publishers;
export type PublishMode = "test" | "draft" | "live";
export type Placement = {
  model_id: number;
  rid: string;
  name: string;
  fen: number;
  details?: string;
  sample?: string;
};
export type CitationLead = { url: string; platform: string; keyword: string; count: number };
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
  resourceId?: string;
  resourceType?: "website" | "wemedia";
  remoteBrand?: string;
  chargedFen?: number;
  placementKey?:string;
  trial?: { key: string; host: string; platform: import("@/types/geo").DomesticPlatformId; at: string };
  created: number;
  updated: number;
};
export type PublisherHome = { polling: boolean; accounts: PublisherAccount[]; orders: Publication[] };
export type PublishPreview = {
  ticket: string;
  expires: number;
  order: Publication;
  remoteName?: string;
  html: string;
  balance?: number;
};
export const money = (fen: number) => "¥" + (fen / 100).toFixed(2);
export function submissionArticle(a: GeoArticle) {
  const { id, brandId, title, content, revision, claimEvidence, editorialChecks, forbiddenHits } = a;
  return {
    id,
    targetPrompt: a.targetPrompt,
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
  if (o.provider === "wechat" || o.provider === "unicorn") return o.state === "submitted" && !!o.remoteId;
  return o.provider === "matrix" && ["sending", "unknown", "submitted"].includes(o.state);
}
export function contentIdentity(title: string, content: string) {
  return JSON.stringify([title, content]);
}
