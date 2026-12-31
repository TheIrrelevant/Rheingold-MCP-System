/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): public web sites on a loopback server. `site` answers by "host/path"; its net stands below the address check of createOpenPage, so names, checks, redirects, limits and node's own connection code run as they are, and nothing leaves this machine.
 * @depends: infra/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-04b)
 */
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { RequestOptions } from "node:https";
import { isIP, type AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { createOpenPage, type PageLimits, type PageNet } from "../infra/index.ts";

export const PUBLIC = "93.184.216.34";
export type Answer = (res: ServerResponse, req: IncomingMessage) => void;
export const html = (text: string, type = "text/html; charset=utf-8"): Answer => (res) => res.writeHead(200, { "Content-Type": type }).end(text);
export const redirect = (to: string, status = 302): Answer => (res) => res.writeHead(status, { Location: to }).end("moved");

export async function site(t: TestContext, pages: Record<string, Answer>, names: Record<string, string[]> = {}, limits: Partial<PageLimits> = {}) {
  /** "host/path" of every request that arrived, with its headers. */
  const got: Array<{ at: string; method?: string; headers: IncomingMessage["headers"] }> = [];
  /** What was asked of the network: names looked up, options of each connection, addresses it would have used. */
  const looked: string[] = [];
  const sent: RequestOptions[] = [];
  const used: unknown[] = [];
  const server = createServer((req, res) => {
    const at = `${req.headers.host?.split(":")[0]}${req.url}`;
    got.push({ at, method: req.method, headers: req.headers });
    const answer = pages[at];
    if (answer) answer(res, req);
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const net: PageNet = {
    lookup: async (host) => {
      looked.push(host);
      return (names[host] ?? [PUBLIC]).map((address) => ({ address, family: isIP(address) }));
    },
    request: (options) => {
      // Node connects to a literal address without a lookup; a test must not get that far.
      if (isIP(options.hostname ?? "")) throw new Error("a test would leave this machine");
      sent.push(options);
      const lookup: typeof options.lookup = (host, how, done) => options.lookup!(host, how, (error, address, family) => {
        used.push(address);
        if (how.all) done(error, [{ address: "127.0.0.1", family: 4 }]);
        else done(error, "127.0.0.1", family);
      });
      return request({ ...options, agent: false, port, lookup });
    }
  };
  return { open: createOpenPage(net, { ms: 5000, bytes: 100_000, redirects: 3, ...limits }), got, looked, sent, used };
}
