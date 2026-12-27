import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lookup, Resolver } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch as transport } from "undici";
import { readBodyBytes } from "./boundedBody";
import { defaultOllamaUrl } from "@/data/engines";

export class DestinationError extends Error {}

function isPublicIp(address: string) {
  if (!isIP(address) || address === "168.63.129.16") return false;
  const ip = ipaddr.parse(address);
  return ip.range() === "unicast" && (ip.kind() === "ipv4" || (ip.toByteArray()[0] & 0xe0) === 0x20);
}

function httpUrl(input: string | URL) {
  let url: URL;
  try { url = new URL(input); } catch { throw new DestinationError("接口地址无效"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new DestinationError("请输入不含账号密码的 HTTP 或 HTTPS 地址");
  }
  return url;
}

export function publicUrl(input: string | URL) {
  const url = httpUrl(input);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host) ? !isPublicIp(host) : !host.includes(".") || /\.(localhost|local|internal|home\.arpa)$/.test(host)) {
    throw new DestinationError("此接口仅支持公网地址");
  }
  return url;
}

// The socket connects to these exact records. There is no second, unchecked DNS lookup.
export function publicLookup(resolve: (host: string) => Promise<LookupAddress[]> =
  host => lookup(host, { all: true, verbatim: true })): LookupFunction {
  return (host, options, callback) => {
    resolve(host).then(records => {
      if (!records.length || records.some(record => !isPublicIp(record.address))) {
        throw new DestinationError("目标域名解析至非公网地址");
      }
      const family = options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : options.family;
      const matching = family ? records.filter(record => record.family === family) : records;
      if (!matching.length) throw new DestinationError("目标域名没有可用的地址");
      if (options.all) callback(null, matching);
      else callback(null, matching[0].address, matching[0].family);
    }).catch(error => callback(error, ""));
  };
}

const publicAgent = new Agent({ connect: { lookup: publicLookup() } });
// macOS network extensions sometimes give every host a synthetic benchmark IP.
// Only that case may use the active adapter's scoped DNS. publicLookup still
// validates every answer and pins the socket. Never connect to the synthetic IP.
export function syntheticPublisherRecords(records: LookupAddress[]) {
  const v4 = new Set(records.filter(r => r.family === 4 && /^198\.1[89]\./.test(r.address)).map(r => r.address));
  // A macOS network extension can return an IPv4-translated AAAA companion
  // (::ffff:0:0:0/96). Require its embedded address to match the synthetic A.
  return v4.size > 0 && records.every(({ address, family }) => {
    if (family === 4) return v4.has(address);
    if (isIP(address) !== 6) return false;
    const bytes = ipaddr.parse(address).toByteArray();
    return bytes.slice(0, 12).join(":") === "0:0:0:0:0:0:0:0:255:255:0:0" && v4.has(bytes.slice(12).join("."));
  });
}
async function publisherAddresses(host: string) {
  const records = await lookup(host, { all: true, verbatim: true });
  if (process.platform !== "darwin" || !syntheticPublisherRecords(records)) return records;
  const { stdout } = await promisify(execFile)("/usr/sbin/scutil", ["--dns"], { timeout: 1500 });
  const network = stdout.split(/resolver #\d+/).find(section => /\(en\d+\)/.test(section));
  const servers = Array.from(network?.matchAll(/nameserver\[\d+\]\s*:\s*([\d.]+)/g) ?? [], m => m[1]);
  if (!servers.length) return records;
  const resolver = new Resolver({ timeout: 2500, tries: 1 });
  resolver.setServers(servers);
  return (await resolver.resolve4(host)).map(address => ({ address, family: 4 }));
}
const publishingAgent = new Agent({ connect: { lookup: publicLookup(publisherAddresses) } });
const ollamaAgent = new Agent();
function ollamaBase() { return httpUrl(process.env.OLLAMA_BASE_URL?.trim() || defaultOllamaUrl); }

export function modelBaseUrl(engine: { id: string; baseUrl: string }) {
  const url = httpUrl(engine.baseUrl);
  // The standard UI preset follows the operator's Ollama address, including its path prefix.
  if (engine.id === "ollama" && ["http://localhost:11434", "http://[::1]:11434"].includes(url.origin)
      && !process.env.OLLAMA_BASE_URL?.trim()) url.hostname = "127.0.0.1";
  return engine.id === "ollama" && url.href.replace(/\/$/, "") === defaultOllamaUrl ? ollamaBase() : url;
}

function configuredOllamaEndpoint(url: URL, method: string) {
  const base = ollamaBase();
  if (url.origin !== base.origin || url.search || url.hash) return false;
  const basePath = base.pathname.replace(/\/+$/, "");
  if (basePath && !/\/(v1|api)$/.test(basePath)) {
    return (method === "GET" && url.pathname === basePath + "/models") ||
      (method === "POST" && url.pathname === basePath + "/chat/completions");
  }
  const root = basePath.replace(/\/(?:v1|api)$/, "");
  return (method === "GET" && [root + "/api/tags", root + "/v1/models"].includes(url.pathname)) ||
    (method === "POST" && url.pathname === root + "/v1/chat/completions");
}

type Options = {
  method?: string;
  headers?: Headers | Record<string, string>;
  body?: string | import("undici").FormData;
  signal: AbortSignal;
  redirect?: "error" | "manual";
  ollama?: boolean;
  publishing?: boolean;
  auditPage?: boolean;
};

export async function outboundFetch(input: string | URL, options: Options): Promise<Response> {
  const url = httpUrl(input);
  const { method = "GET", signal, body, auditPage } = options;
  const localModel = options.ollama && configuredOllamaEndpoint(url, method);
  if (!localModel) {
    publicUrl(url);
    if (!auditPage && url.protocol !== "https:") throw new DestinationError("公网集成地址需要使用 HTTPS");
  }
  const headers = new Headers(options.headers);
  for (const key of headers.keys()) {
    if (/^(?:host|connection|upgrade|transfer-encoding|content-length|expect|forwarded|x-real-ip|via|te|trailer|keep-alive)$|^(?:proxy-|x-forwarded-|:)/i.test(key)) {
      throw new DestinationError("自定义请求头不能更改目的地或传输方式");
    }
  }
  let response;
  try {
    response = await transport(url, { method, headers: Object.fromEntries(headers), body, signal,
      redirect: options.redirect || "error", dispatcher: localModel ? ollamaAgent : options.publishing ? publishingAgent : publicAgent });
  } catch (error) {
    if (error instanceof Error && error.cause instanceof DestinationError) throw error.cause;
    throw error;
  }
  const receivedHeaders = Object.fromEntries(response.headers);
  if (!response.body || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: receivedHeaders });
  }
  // Count decoded bytes as they arrive, including responses without Content-Length.
  const bytes = await readBodyBytes(response, auditPage ? 512 * 1024 : 8 * 1024 * 1024, auditPage);
  delete receivedHeaders["content-encoding"];
  receivedHeaders["content-length"] = String(bytes.length);
  return new Response(bytes, { status: response.status, headers: receivedHeaders });
}
