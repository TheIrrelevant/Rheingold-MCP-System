/*
 * ---metadata---
 * type: app-source
 * @description: OpenPage adapter over node:https (ADR 0022 D4, GAT-04 AC2). Sends a GET with the URL and nothing about the user, connects only to the public address it checked, follows redirects itself with the same checks, and stops at one deadline for everything and at a size limit. PageNet is the seam for tests; it lies below the checks.
 * @layer: infra
 * @depends: node:dns/promises, node:http, node:https, node:net, kernel/public-page.ts, infra/page-text.ts, infra/public-address.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: names looked up with a cancel, late results refused, upgrade and close answered, no XHTML (GAT-04b review 1)
 */
import type { LookupAddress } from "node:dns";
import { Resolver } from "node:dns/promises";
import type { ClientRequest, IncomingMessage } from "node:http";
import { Agent, request, type RequestOptions } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { OpenPage } from "../kernel/index.ts";
import { pageText } from "./page-text.ts";
import { isPublicAddress } from "./public-address.ts";

export interface PageNet {
  /** Every address of a host name; stops with the signal. */
  lookup(host: string, signal: AbortSignal): Promise<readonly LookupAddress[]>;
  /** Opens the connection the options describe; their `lookup` answers with the checked addresses only. */
  request(options: RequestOptions): ClientRequest;
}
export interface PageLimits {
  /** For the whole page: names, redirects and body. */
  ms: number;
  bytes: number;
  redirects: number;
}

/** Asks the name servers itself: the lookup of the system cannot be stopped and would hold a thread after the deadline. */
export async function lookupPublic(host: string, signal: AbortSignal, resolver = new Resolver()): Promise<readonly LookupAddress[]> {
  const stop = () => resolver.cancel();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    if (v4.status === "rejected" && v6.status === "rejected") throw v4.reason;
    const of = (found: PromiseSettledResult<string[]>, family: number) => (found.status === "fulfilled" ? found.value.map((address) => ({ address, family })) : []);
    return [...of(v4, 4), ...of(v6, 6)];
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

const NET: PageNet = { lookup: lookupPublic, request: (options) => request(options) };
const LIMITS: PageLimits = { ms: 10_000, bytes: 5_000_000, redirects: 5 };
/** Names no user, workspace or machine. */
const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; quote-check/1.0)", Accept: "text/html,text/*;q=0.9", "Accept-Encoding": "identity" };
const REDIRECTS = [301, 302, 303, 307, 308];

type Read = Awaited<ReturnType<OpenPage>>;
/** A reason for the reader of the report. */
class Unread extends Error {}
const refuse = (reason: string): never => {
  throw new Unread(reason);
};

function pageUrl(text: string, base?: URL): URL {
  if (!URL.canParse(text, base?.href)) return refuse(base ? "the page redirects to a malformed URL" : "the URL is malformed");
  const url = new URL(text, base?.href);
  const which = base ? `the page redirects to ${url.host || url.protocol}; ` : "";
  if (url.protocol !== "https:") refuse(`${which}only https pages are opened`);
  if (url.username || url.password) refuse(`${which}a URL with a user name or password is not opened`);
  if (url.port) refuse(`${which}only the standard port is opened`);
  return url;
}

/** The addresses the connection may use. One that is not public spoils the name: a public page has none. */
async function publicAddresses(net: PageNet, host: string, signal: AbortSignal): Promise<readonly LookupAddress[]> {
  const family = isIP(host);
  // A literal address never reaches the lookup of the connection, so it is checked here like a found one.
  const found = family ? [{ address: host, family }] : await net.lookup(host, signal);
  return found.length && found.every((a) => isPublicAddress(a.address)) ? found : refuse(`${host} does not lead to a public address`);
}

async function get(net: PageNet, url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await publicAddresses(net, hostname, signal);
  signal.throwIfAborted();
  // The name is not looked up a second time: another answer could name another address.
  const pinned: LookupFunction = (_host, options, done) => (options.all ? done(null, [...addresses]) : done(null, addresses[0].address, addresses[0].family));
  const agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
  return new Promise((done, failed) => {
    net.request({ method: "GET", hostname, port: 443, path: url.pathname + url.search, headers: HEADERS, agent, lookup: pinned, rejectUnauthorized: true, signal })
      .on("response", done).on("error", failed)
      // Without a listener node drops the socket of a 101 and reports neither answer nor error.
      .on("upgrade", (_answer, socket) => (socket.destroy(), failed(new Unread("the page answered with status 101"))))
      .on("close", () => failed(new Unread("the page closed the connection without an answer"))).end();
  });
}

async function body(answer: IncomingMessage, most: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of answer as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > most) refuse(`the page is larger than ${most / 1_000_000} MB`);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function textOf(answer: IncomingMessage, most: number): Promise<string> {
  const { "content-type": kind = "", "content-encoding": packed = "identity" } = answer.headers;
  const type = kind.split(";")[0].trim().toLowerCase();
  const html = type === "text/html";
  if (!html && !type.startsWith("text/")) refuse(`the page is no text page (${type || "no type"})`);
  if (packed.trim().toLowerCase() !== "identity") refuse("the page comes compressed although it was asked for plain");
  const bytes = await body(answer, most);
  const named = /charset\s*=\s*["']?([\w-]+)/i.exec(kind) ?? (html ? /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(bytes.toString("latin1", 0, 1024)) : null);
  let decoder = new TextDecoder();
  try {
    if (named) decoder = new TextDecoder(named[1]);
  } catch {
    refuse(`the page has an unknown character set (${named?.[1]})`);
  }
  const text = decoder.decode(bytes);
  return html ? pageText(text) : text;
}

async function read(typed: string, net: PageNet, limits: PageLimits, signal: AbortSignal): Promise<string> {
  let url = pageUrl(typed);
  for (let hops = 0; hops <= limits.redirects; hops++) {
    const answer = await get(net, url, signal);
    // An answer that is dropped below may still report its closed connection.
    answer.on("error", () => {});
    try {
      const status = answer.statusCode ?? 0;
      if (status === 200) return await textOf(answer, limits.bytes);
      const next = REDIRECTS.includes(status) ? answer.headers.location : undefined;
      if (!next) refuse(`the page answered with status ${status}`);
      url = pageUrl(next as string, url);
    } finally {
      answer.destroy();
    }
  }
  return refuse(`the page redirects more than ${limits.redirects} times`);
}

export function createOpenPage(net: PageNet = NET, limits: PageLimits = LIMITS): OpenPage {
  return async (url) => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<{ problem: string }>((done) => {
      timer = setTimeout(() => {
        done({ problem: `the page was not read within ${limits.ms / 1000} s` });
        stop.abort();
      }, limits.ms);
    });
    const end = performance.now() + limits.ms;
    const page = read(url, net, limits, stop.signal).then<Read, Read>(
      // Reading a large page holds the timer back; its result is late all the same.
      (text) => (performance.now() < end ? { text } : late),
      // Only the code of a system error: its message can name addresses of this network.
      (error: unknown) => ({ problem: error instanceof Unread ? error.message : `the page could not be opened (${(error as { code?: unknown } | null)?.code ?? "unknown error"})` })
    );
    return Promise.race([page, late]).finally(() => clearTimeout(timer));
  };
}
