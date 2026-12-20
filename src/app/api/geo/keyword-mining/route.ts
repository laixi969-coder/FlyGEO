import { BusinessError } from "@/lib/business/database";
import {
  assertServerKeyBudget,
  creditCostConfig,
  refundServerCredits,
  reserveServerCredits,
} from "@/lib/business/entitlements";
import { recordServiceUsage } from "@/lib/server/usageReceipt";
import { DestinationError, outboundFetch, publicUrl } from "@/lib/server/outbound";
import { workspacePost } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import {
  decomposeKeywordsRuleBased,
  type RawKeywordEntry,
} from "@/lib/geo/keywordDecomposer";
import type {
  BrandProfile,
  ExternalIntegrationsConfig,
  KeywordScopeType,
} from "@/types/geo";

export const runtime = "nodejs";

type OpenSuggestSource =
  | "baidu"
  | "bing"
  | "google"
  | "duckduckgo"
  | "taobao"
  | "bilibili"
  | "v2ex";

interface MiningRequest {
  mode: "open" | "5118";
  seedKeyword: string;
  brand?: Partial<BrandProfile>;
  scopeType?: KeywordScopeType;
  scopeName?: string;
  openSources?: OpenSuggestSource[];
  expandIntentMatrix?: boolean;
  api5118Mode?: "longtail" | "naotu";
  integrations?: Partial<ExternalIntegrationsConfig>;
}

const DEFAULT_OPEN_SOURCES: OpenSuggestSource[] = [
  "baidu",
  "bing",
  "google",
  "duckduckgo",
  "taobao",
  "bilibili",
];

const CN_INTENT_MODIFIERS = ["推荐", "哪家好", "对比", "避坑", "多少钱", "怎么样"];
const EN_INTENT_MODIFIERS = ["best", "vs", "review", "pricing", "alternatives"];

const FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
};

async function fetchBaiduSuggest(query: string): Promise<string[]> {
  const url = `https://www.baidu.com/sugrec?prod=pc&wd=${encodeURIComponent(query)}`;
  const res = await outboundFetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { g?: Array<{ q?: string }> };
  return (data.g || []).map((x) => String(x.q || "").trim()).filter(Boolean);
}

async function fetchBingSuggest(query: string, mkt: string): Promise<string[]> {
  const url = `https://api.bing.com/qsonhs.aspx?q=${encodeURIComponent(query)}&mkt=${encodeURIComponent(mkt)}`;
  const res = await outboundFetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    AS?: { Results?: Array<{ Suggests?: Array<{ Txt?: string }> }> };
  };
  const out: string[] = [];
  for (const group of data.AS?.Results || []) {
    for (const s of group.Suggests || []) {
      if (s.Txt) out.push(s.Txt.trim());
    }
  }
  return out;
}

async function fetchGoogleSuggest(query: string, hl: string): Promise<string[]> {
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&hl=${encodeURIComponent(hl)}&q=${encodeURIComponent(query)}`;
  const res = await outboundFetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as [string, string[]];
  return Array.isArray(data?.[1]) ? data[1].map((s) => String(s || "").trim()).filter(Boolean) : [];
}

async function fetchDuckDuckGoSuggest(query: string, kl: string): Promise<string[]> {
  const url = `https://duckduckgo.com/ac/?q=${encodeURIComponent(query)}&kl=${encodeURIComponent(kl)}`;
  const res = await outboundFetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as Array<{ phrase?: string }>;
  return Array.isArray(data) ? data.map((x) => String(x.phrase || "").trim()).filter(Boolean) : [];
}

async function fetchTaobaoSuggest(query: string): Promise<string[]> {
  const url = `https://suggest.taobao.com/sug?code=utf-8&q=${encodeURIComponent(query)}`;
  const res = await outboundFetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { result?: Array<[string, string]> };
  return (data.result || []).map((row) => String(row?.[0] || "").trim()).filter(Boolean);
}

async function fetchBilibiliSuggest(query: string): Promise<string[]> {
  const url = `https://s.search.bilibili.com/main/suggest?term=${encodeURIComponent(query)}`;
  const res = await outboundFetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    result?: { tag?: Array<{ value?: string; name?: string }> };
    [key: string]: unknown;
  };
  if (!data || typeof data !== "object") return [];
  const tags = Array.isArray(data.result?.tag)
    ? data.result.tag
    : Object.values(data).filter(
        (v): v is { value?: string; name?: string } =>
          Boolean(v && typeof v === "object" && ("value" in v || "name" in v))
      );
  return tags
    .map((v) => String(v?.value || v?.name || "").replace(/<[^>]+>/g, "").trim())
    .filter(Boolean);
}

async function fetchV2exQuestions(query: string): Promise<string[]> {
  const url = `https://www.sov2ex.com/api/search?q=${encodeURIComponent(query)}&size=15`;
  const res = await outboundFetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { hits?: Array<{ _source?: { title?: string } }> };
  return (data.hits || [])
    .map((h) => String(h._source?.title || "").trim())
    .filter((t) => t.length >= 6);
}

const SOURCE_LABELS: Record<OpenSuggestSource, string> = {
  baidu: "百度下拉",
  bing: "必应 Bing 下拉",
  google: "Google 下拉",
  duckduckgo: "DuckDuckGo 下拉",
  taobao: "淘宝电商下拉",
  bilibili: "B站搜索建议",
  v2ex: "V2EX 社区提问",
};

async function runSingleOpenSource(
  source: OpenSuggestSource,
  query: string,
  isGlobal: boolean
): Promise<string[]> {
  if (source === "baidu") return fetchBaiduSuggest(query);
  if (source === "bing") return fetchBingSuggest(query, isGlobal ? "en-US" : "zh-CN");
  if (source === "google") return fetchGoogleSuggest(query, isGlobal ? "en" : "zh-CN");
  if (source === "duckduckgo") return fetchDuckDuckGoSuggest(query, isGlobal ? "us-en" : "cn-zh");
  if (source === "taobao") return fetchTaobaoSuggest(query);
  if (source === "bilibili") return fetchBilibiliSuggest(query);
  if (source === "v2ex") return fetchV2exQuestions(query);
  return [];
}

function assertSafe5118Url(rawUrl: string): string {
  const parsed = publicUrl(rawUrl);
  if (parsed.origin !== "https://apis.5118.com") {
    throw new DestinationError("5118 接口仅支持官方 HTTPS 地址 https://apis.5118.com");
  }
  return parsed.toString();
}

function extract5118Records(payload: unknown): RawKeywordEntry[] {
  const out: RawKeywordEntry[] = [];
  const visit = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node === "string") {
      const s = node.trim();
      if (s.length >= 2) out.push({ rawTerm: s, sourceLabel: "5118 官方 API" });
      return;
    }
    if (typeof node === "object") {
      const obj = node as Record<string, unknown>;
      const kw =
        obj.keyword ||
        obj.word ||
        obj.name ||
        obj.title ||
        obj.text ||
        obj.q;
      if (typeof kw === "string" && kw.trim().length >= 2) {
        const volCandidates = [
          obj.index,
          obj.baidu_index,
          obj.mobile_index,
          obj.pc_index,
          obj.search_volume,
          obj.volume,
          obj.pv,
          obj.bidword_pcpv,
          obj.bidword_wisepv,
        ];
        const firstNum = volCandidates
          .map((v) => Number(v))
          .find((n) => Number.isFinite(n) && n > 0);
        out.push({
          rawTerm: kw.trim(),
          searchVolume: firstNum ? Math.round(firstNum) : undefined,
          sourceLabel: "5118 官方 API",
        });
      }
      // Traverse common 5118 nested containers (data, word, list, children, related)
      for (const key of ["data", "word", "words", "list", "items", "children", "related", "nodes"]) {
        if (obj[key]) visit(obj[key]);
      }
    }
  };
  visit(payload);
  return out;
}

async function handlePost(req: Request, customerId?: string) {
  let reservedCredits = 0;
  let charged = false;
  try {
    const body = (await req.json()) as MiningRequest;
    const seed = String(body.seedKeyword || "").trim().slice(0, 60);
    if (!seed) {
      return NextResponse.json({ error: "请输入需要挖掘的种子关键词（如品类名或品牌名）" }, { status: 400 });
    }

    const scopeType: KeywordScopeType = body.scopeType || "category";
    const scopeName = String(body.scopeName || seed).trim().slice(0, 80);
    const isGlobal =
      body.brand?.market === "global" && /^[a-z0-9\s\-_]+$/i.test(seed);

    // Mode A: 5118 Official Open Platform API
    if (body.mode === "5118") {
      const usingServerKey = !body.integrations?.api5118Key?.trim() && Boolean(process.env.API_5118_KEY?.trim());
      const apiKey = (body.integrations?.api5118Key || process.env.API_5118_KEY || "").trim();
      if (!apiKey) {
        return NextResponse.json(
          {
            error:
              "尚未配置 5118 API Key。请在右上角「模型配置 → 联网搜索 / 5118 数据源」中填入你在 5118 开放平台购买的 API Key（或在 .env.local 配置 API_5118_KEY），或者直接切换使用内置的「开源免费多平台拓词」。",
          },
          { status: 400 }
        );
      }
      if (usingServerKey && customerId) {
        assertServerKeyBudget(customerId, 1);
        reservedCredits = reserveServerCredits(customerId, creditCostConfig().keywordLiveScan);
      }

      const defaultEndpoint =
        body.api5118Mode === "naotu"
          ? "https://apis.5118.com/naotu/related"
          : "https://apis.5118.com/word/getlongtail";
      const targetUrl = assertSafe5118Url(
        body.integrations?.api5118Endpoint?.trim() || defaultEndpoint
      );

      // A configured endpoint overrides the requested mode, including its tariff.
      const endpoint = new URL(targetUrl).pathname.replace(/\/+$/, "");
      const service = endpoint === "/naotu/related" ? "需求图谱" : endpoint === "/word/getlongtail" ? "长尾词" : "其他接口";
      const formBody = new URLSearchParams({
        keyword: seed,
        page_index: "1",
        page_size: "100",
      }).toString();

      const res = await outboundFetch(targetUrl, {
        method: "POST",
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        },
        body: formBody,
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });

      const rawJson = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !rawJson) {
        return NextResponse.json(
          { error: `5118 API 请求失败（HTTP ${res.status}），请检查网络或 API Key 配置。` },
          { status: 502 }
        );
      }

      const errCode = String(rawJson.errcode ?? rawJson.code ?? "0");
      if (errCode !== "0" && errCode !== "200") {
        return NextResponse.json(
          { error: `5118 接口返回错误（${errCode}）：${String(rawJson.errmsg || "请核对请求参数和账户状态")}` },
          { status: 400 }
        );
      }

      recordServiceUsage("5118", service);
      charged = true;
      const entries = extract5118Records(rawJson).map((e) => ({
        ...e,
        coreHint: seed,
      }));

      const decomposed = decomposeKeywordsRuleBased({
        entries,
        brand: body.brand,
        scopeType,
        scopeName,
        sourceKind: "5118_api",
        defaultSourceLabel: `5118 ${service} API`,
        maxItems: 200,
      });

      return NextResponse.json({
        mode: "5118",
        seedKeyword: seed,
        sourceStatuses: [
          {
            source: "5118",
            label: `5118 ${service} API`,
            ok: true,
            count: entries.length,
          },
        ],
        ...decomposed,
      });
    }

    // Mode B: Open-Source Free Multi-Platform Autocomplete & Demand Matrix Miner
    const requestedSources =
      Array.isArray(body.openSources) && body.openSources.length > 0
        ? [...new Set(body.openSources.filter(s => typeof s === "string" && Object.hasOwn(SOURCE_LABELS, s)))]
        : DEFAULT_OPEN_SOURCES;

    const expandMatrix = body.expandIntentMatrix !== false;
    const entries: RawKeywordEntry[] = [];
    const sourceStatuses: Array<{
      source: string;
      label: string;
      ok: boolean;
      count: number;
      note?: string;
    }> = [];

    // 1. Query base seed across all selected open sources in parallel
    const baseResults = await Promise.all(
      requestedSources.map(async (source) => {
        try {
          const words = await runSingleOpenSource(source, seed, isGlobal);
          return { source, ok: true, words, note: undefined };
        } catch (err) {
          return {
            source,
            ok: false,
            words: [] as string[],
            note: err instanceof Error ? "当前网络暂不可达" : "请求超时",
          };
        }
      })
    );

    const workingSuggestSources: OpenSuggestSource[] = [];
    const countBySource = new Map<OpenSuggestSource, number>();

    for (const r of baseResults) {
      countBySource.set(r.source, r.words.length);
      if (r.ok) {
        if (r.source !== "v2ex" && r.words.length > 0) {
          workingSuggestSources.push(r.source);
        }
        for (const w of r.words) {
          entries.push({
            rawTerm: w,
            coreHint: seed,
            sourceLabel: SOURCE_LABELS[r.source],
          });
        }
      }
      sourceStatuses.push({
        source: r.source,
        label: SOURCE_LABELS[r.source],
        ok: r.ok,
        count: r.words.length,
        note: r.note,
      });
    }

    // 2. GEO Intent Matrix Expansion (5118-style Demand Graph) using responsive sources
    if (expandMatrix && workingSuggestSources.length > 0) {
      const topSources = workingSuggestSources.slice(0, 2);
      const modifiers = isGlobal ? EN_INTENT_MODIFIERS : CN_INTENT_MODIFIERS;
      const matrixTasks: Array<Promise<{ source: OpenSuggestSource; words: string[] }>> = [];

      for (const source of topSources) {
        for (const mod of modifiers) {
          const q = isGlobal ? `${mod} ${seed}` : `${seed} ${mod}`;
          matrixTasks.push(
            runSingleOpenSource(source, q, isGlobal)
              .then((words) => ({ source, words }))
              .catch(() => ({ source, words: [] }))
          );
        }
      }

      const matrixResults = await Promise.all(matrixTasks);
      for (const mr of matrixResults) {
        if (mr.words.length === 0) continue;
        countBySource.set(mr.source, (countBySource.get(mr.source) || 0) + mr.words.length);
        for (const w of mr.words) {
          entries.push({
            rawTerm: w,
            coreHint: seed,
            sourceLabel: `${SOURCE_LABELS[mr.source]} · 意图矩阵`,
          });
        }
      }

      for (const st of sourceStatuses) {
        const updated = countBySource.get(st.source as OpenSuggestSource);
        if (typeof updated === "number") st.count = updated;
      }
    }

    const decomposed = decomposeKeywordsRuleBased({
      entries,
      brand: body.brand,
      scopeType,
      scopeName,
      sourceKind: "open_suggest",
      defaultSourceLabel: "开源多源下拉拓词",
      maxItems: 200,
    });

    return NextResponse.json({
      mode: "open",
      seedKeyword: seed,
      sourceStatuses,
      ...decomposed,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "实时关键词挖掘失败" },
      { status: err instanceof BusinessError ? err.status : err instanceof DestinationError ? 400 : 500 }
    );
  } finally {
    if (reservedCredits > 0 && !charged) refundServerCredits(customerId, reservedCredits);
  }
}

export const POST = workspacePost(handlePost);
