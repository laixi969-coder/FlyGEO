import { BusinessError, dbFilePath, digest } from "./database";
import { encryptSecret, decryptSecret, isEncryptedSecret } from "./secrets";
import { articlePage, publicText } from "../server/pressPage";
import { signalAge, hostOf, type TrialEvidence } from "../geo/firstPlacement";
import { DOMESTIC_PLATFORMS } from "../geo/consumerEvidence";
import type { SourceCard } from "../geo/pressReferences";
import type { GeoArticle } from "@/types/geo";
import type { Placement } from "../geo/publishers";

// Scoped receipt for observed source hosts only. No raw model or customer text,
// chat URLs, cookies, or campaign content go to the publisher.
const scopeOf = (owner: string, brand: string, prompt: string) =>
  digest(JSON.stringify([owner, brand, prompt.normalize("NFKC").replace(/\s/g, "").toLowerCase()]));
export function placementKey(owner: string, brand: string, prompt: string, host: string) {
  return digest(JSON.stringify([scopeOf(owner, brand, prompt), host]));
}

export function sealSources(
  owner: string,
  brand: string,
  prompt: string,
  platform: string | undefined,
  at: string,
  cards: SourceCard[],
) {
  if (!brand || !prompt || !cards.length || !DOMESTIC_PLATFORMS.some((x) => x.id === platform)) return;
  const hosts = [...new Set(cards.map((x) => x.host))];
  return encryptSecret(
    JSON.stringify({ purpose: "first-press-v1", scope: scopeOf(owner, brand, prompt), platform, at, hosts }),
    dbFilePath(),
  );
}

export async function checkTrial(owner: string, article: GeoArticle, slot: Placement, raw: unknown) {
  const t = raw as TrialEvidence;
  const host = hostOf(slot.sample);
  const reject = () =>
    new BusinessError("首投需当前品牌近 30 天的同题实测及相同域名的供应商案例，请重新匹配", 422);
  if (
    !host ||
    !slot.sample ||
    article.publishedUrl ||
    typeof article.targetPrompt !== "string" ||
    !article.targetPrompt.trim() ||
    t?.host !== host ||
    typeof t.seal !== "string" ||
    t.seal.length > 50000 ||
    !isEncryptedSecret(t.seal)
  )
    throw reject();
  const scope = scopeOf(owner, article.brandId, article.targetPrompt);
  let receipt;
  try {
    receipt = JSON.parse(decryptSecret(t.seal, dbFilePath()) || "null");
  } catch {
    throw reject();
  }
  const age = Date.now() - Date.parse(receipt?.at);
  if (
    receipt?.purpose !== "first-press-v1" ||
    receipt.scope !== scope ||
    !Array.isArray(receipt.hosts) ||
    !receipt.hosts.includes(host) ||
    receipt.platform !== t.platform ||
    !Number.isFinite(age) ||
    age < 0 ||
    age > signalAge
  )
    throw reject();
  const sample = new URL(slot.sample);
  if (sample.port || sample.search || sample.hash || !articlePage(await publicText(slot.sample).catch(() => "")))
    throw new BusinessError("该媒体案例无法读取或限制索引，已暂停首投", 422);
  return {
    key: placementKey(owner, article.brandId, article.targetPrompt, host),
    host,
    platform: t.platform,
    at: receipt.at as string,
  };
}
