import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import type { AiReferralEvent } from "@/types/geo";

const STORE_FILE = path.join(process.cwd(), ".flygeo-referrals.json");
const MAX_EVENTS = 5000;

const ENGINE_PATTERNS: Array<{ re: RegExp; name: string }> = [
  { re: /deepseek\.com/i, name: "DeepSeek" },
  { re: /doubao\.com|volcengine\.com/i, name: "豆包" },
  { re: /kimi\.moonshot\.cn|kimi\.ai/i, name: "Kimi" },
  { re: /yuanbao\.tencent\.com|hunyuan\.tencent\.com/i, name: "腾讯元宝" },
  { re: /tongyi\.aliyun\.com|qianwen/i, name: "通义千问" },
  { re: /yiyan\.baidu\.com|chat\.baidu\.com/i, name: "文心一言" },
  { re: /chatglm\.cn|zhipuai\.cn/i, name: "智谱清言" },
  { re: /metaso\.cn/i, name: "秘塔 AI" },
  { re: /chatgpt\.com|chat\.openai\.com/i, name: "ChatGPT" },
  { re: /perplexity\.ai/i, name: "Perplexity" },
  { re: /gemini\.google\.com/i, name: "Gemini" },
  { re: /claude\.ai/i, name: "Claude" },
  { re: /grok\.com|x\.ai/i, name: "Grok" },
];

function classifySource(rawReferrer: string, explicitSource?: string): {
  sourceEngine: string;
  referrerDomain: string;
} {
  let domain = rawReferrer.trim();
  try {
    if (domain.startsWith("http://") || domain.startsWith("https://")) {
      domain = new URL(domain).hostname;
    }
  } catch {
    // keep raw string
  }
  domain = domain.replace(/^www\./i, "").slice(0, 120) || "direct";

  if (explicitSource?.trim()) {
    for (const p of ENGINE_PATTERNS) {
      if (p.re.test(explicitSource) || p.name.toLowerCase() === explicitSource.trim().toLowerCase()) {
        return { sourceEngine: p.name, referrerDomain: domain };
      }
    }
    return { sourceEngine: explicitSource.trim().slice(0, 32), referrerDomain: domain };
  }

  for (const p of ENGINE_PATTERNS) {
    if (p.re.test(rawReferrer) || p.re.test(domain)) {
      return { sourceEngine: p.name, referrerDomain: domain };
    }
  }
  return { sourceEngine: "其他 AI", referrerDomain: domain };
}

function readEvents(): AiReferralEvent[] {
  try {
    if (!fs.existsSync(STORE_FILE)) return [];
    const raw = fs.readFileSync(STORE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AiReferralEvent[]) : [];
  } catch {
    return [];
  }
}

function writeEvents(events: AiReferralEvent[]) {
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(events.slice(0, MAX_EVENTS), null, 2), "utf8");
  } catch {
    // Read-only filesystem fallback (e.g. serverless); still returns the event in response
  }
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const brandId = (searchParams.get("brandId") || "").trim();
  const all = readEvents();
  const filtered = brandId ? all.filter((e) => e.brandId === brandId) : all;

  const byEngineMap = new Map<string, number>();
  const byLandingMap = new Map<string, number>();
  for (const ev of filtered) {
    byEngineMap.set(ev.sourceEngine, (byEngineMap.get(ev.sourceEngine) || 0) + 1);
    byLandingMap.set(ev.landingPath, (byLandingMap.get(ev.landingPath) || 0) + 1);
  }

  return NextResponse.json(
    {
      ok: true,
      total: filtered.length,
      events: filtered.slice(0, 120),
      byEngine: [...byEngineMap.entries()]
        .map(([engine, count]) => ({ engine, count }))
        .sort((a, b) => b.count - a.count),
      byLanding: [...byLandingMap.entries()]
        .map(([path, count]) => ({ path, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
    },
    { headers: CORS_HEADERS }
  );
}

export async function POST(req: Request) {
  try {
    const raw = await req.text();
    const body = (raw ? JSON.parse(raw) : {}) as {
      brandId?: string;
      referrer?: string;
      source?: string;
      landingPath?: string;
      url?: string;
      visitorHash?: string;
    };

    const brandId = (body.brandId || "default").trim().slice(0, 80);
    let landingPath = (body.landingPath || "").trim();
    if (!landingPath && body.url) {
      try {
        landingPath = new URL(body.url).pathname || "/";
      } catch {
        landingPath = "/";
      }
    }
    landingPath = (landingPath || "/").slice(0, 200);

    const { sourceEngine, referrerDomain } = classifySource(
      body.referrer || "",
      body.source
    );

    const event: AiReferralEvent = {
      id: `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      brandId,
      sourceEngine,
      referrerDomain,
      landingPath,
      visitorHash: body.visitorHash?.slice(0, 48),
      createdAt: new Date().toISOString(),
    };

    const events = readEvents();
    events.unshift(event);
    writeEvents(events);

    return NextResponse.json({ ok: true, event }, { headers: CORS_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "无效的上报请求" },
      { status: 400, headers: CORS_HEADERS }
    );
  }
}
