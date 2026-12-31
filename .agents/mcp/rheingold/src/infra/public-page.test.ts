/*
 * ---metadata---
 * type: test
 * @description: Cases of the OpenPage adapter (GAT-04 AC2): which addresses are public, what is sent, every hop checked, one deadline, the size limit, and what counts as a text page.
 * @depends: infra/public-page.ts, infra/public-address.ts, testkit/web-page.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-04b)
 */
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { Resolver } from "node:dns/promises";
import { test } from "node:test";
import { html, PUBLIC, redirect, site } from "../testkit/web-page.test.ts";
import { isPublicAddress } from "./public-address.ts";
import { createOpenPage, lookupPublic } from "./public-page.ts";

const said = (out: { text: string } | { problem: string }) => ("text" in out ? `text: ${out.text}` : out.problem);

test("AC2: only a global unicast address is public", () => {
  for (const address of [PUBLIC, "1.1.1.1", "9.255.255.255", "11.0.0.0", "100.63.255.255", "100.128.0.0", "172.15.255.255", "172.32.0.0", "192.167.1.1", "223.255.255.255", "2606:4700::1111", "2001:4860:4860::8888"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
  const closed = ["0.0.0.0", "10.0.0.1", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.9.9.9", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.0.0.1", "192.0.2.1", "192.168.1.1", "198.18.0.1", "198.19.255.255", "198.51.100.1",
    "203.0.113.1", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:93.184.216.34", "64:ff9b::7f00:1", "fc00::1", "fd12::1", "fe80::1", "fe80::1%en0", "2606:4700::1%en0", "ff02::1",
    "2001::1", "2001:db8::1", "2002:7f00:1::", "3fff::1", "", "localhost", "127.1"];
  for (const address of closed) assert.equal(isPublicAddress(address), false, address);
});

test("AC2: only the URL is sent, to the address that was checked", async (t) => {
  const v6 = "2606:4700::1111";
  const web = await site(t, { "a.example/x?q=1": html("<p>Hello</p>") }, { "a.example": [PUBLIC, v6] });
  assert.match(said(await web.open("https://a.example/x?q=1#part")), /^text: \s*Hello\s*$/);
  const [{ method, headers }] = web.got;
  assert.equal(method, "GET");
  assert.deepEqual(Object.keys(headers).sort(), ["accept", "accept-encoding", "connection", "host", "user-agent"]);
  assert.deepEqual([headers["accept-encoding"], headers["user-agent"]], ["identity", "Mozilla/5.0 (compatible; quote-check/1.0)"]);
  assert.deepEqual(web.looked, ["a.example"], "one lookup; the connection takes its answer");
  assert.deepEqual(web.used.flat().map((a) => (a as { address?: string }).address ?? a), [PUBLIC, v6]);
  const [{ hostname, port, rejectUnauthorized }] = web.sent;
  assert.deepEqual([hostname, port, rejectUnauthorized], ["a.example", 443, true]);
});

test("AC2 negative: another scheme, a password, a port or a private address is not opened", async (t) => {
  const web = await site(t, {}, { "mixed.example": [PUBLIC, "192.168.1.1"], "none.example": [], "local.example": ["::1"] });
  const cases: Array<[string, RegExp]> = [
    ["http://a.example/", /only https/], ["file:///etc/hosts", /only https/], ["https://", /malformed/], ["https://me:pw@a.example/", /user name or password/], ["https://me@a.example/", /user name or password/], ["https://a.example:8443/", /standard port/],
    ["https://mixed.example/", /public address/], ["https://none.example/", /public address/], ["https://local.example/", /public address/],
    ["https://127.0.0.1/", /public address/], ["https://0x7f.1/", /public address/], ["https://2130706433/", /public address/], ["https://[::1]/", /public address/], ["https://[::ffff:10.0.0.1]/", /public address/]
  ];
  for (const [url, why] of cases) assert.match(said(await web.open(url)), why, url);
  assert.deepEqual([web.sent.length, web.got.length], [0, 0]);
});

test("AC2: every redirect is checked like the first URL", async (t) => {
  const web = await site(t, {
    "a.example/1": redirect("/2", 301), "a.example/2": redirect("https://b.example/3", 308), "b.example/3": html("there"),
    "a.example/http": redirect("http://b.example/3"), "a.example/port": redirect("https://b.example:444/"), "a.example/user": redirect("https://x@b.example/3"),
    "a.example/in": redirect("https://127.0.0.1/"), "a.example/name": redirect("//in.example/"), "a.example/loop": redirect("/loop"), "a.example/bad": redirect("https://[/"),
    "a.example/bare": (res) => res.writeHead(302).end()
  }, { "in.example": ["169.254.169.254"] });
  assert.equal(said(await web.open("https://a.example/1")), "text: there");
  assert.deepEqual(web.looked, ["a.example", "a.example", "b.example"]);
  const cases: Array<[string, RegExp]> = [["http", /redirects to b\.example; only https/], ["port", /standard port/], ["user", /user name/], ["in", /127\.0\.0\.1 does not lead/], ["name", /in\.example does not lead/], ["bad", /malformed/], ["bare", /status 302/]];
  for (const [path, why] of cases) assert.match(said(await web.open(`https://a.example/${path}`)), why, path);
  const before = web.got.length;
  assert.match(said(await web.open("https://a.example/loop")), /more than 3 times/);
  assert.equal(web.got.length - before, 4);
  assert.equal(web.got.some((r) => r.at.startsWith("in.") || r.at.startsWith("127.")), false);
});

test("AC2 negative: one deadline covers names, redirects and a dripping body", { timeout: 10_000 }, async (t) => {
  let drops = 0;
  let closed: () => void = () => {};
  const cut = new Promise<void>((done) => (closed = done));
  const web = await site(t, {
    "a.example/silent": () => {},
    "a.example/drip": (res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      const timer = setInterval(() => res.write(`${drops++} `), 20);
      res.on("close", () => (clearInterval(timer), closed()));
    },
    "a.example/hop": (res) => void setTimeout(() => res.writeHead(302, { Location: "/hop" }).end(), 150)
  }, {}, { ms: 300, redirects: 50 });
  for (const path of ["silent", "drip", "hop"]) assert.match(said(await web.open(`https://a.example/${path}`)), /not read within 0\.3 s/, path);
  assert.ok(drops > 1 && web.got.length <= 5, `${drops} drops, ${web.got.length} requests`);
  await cut;
  // A name that is answered after the deadline opens no connection any more.
  let requests = 0;
  const late = new Promise<[{ address: string; family: number }]>((done) => setTimeout(done, 100, [{ address: PUBLIC, family: 4 }]));
  const deaf = createOpenPage({ lookup: () => late, request: () => { requests++; throw new Error("unexpected"); } }, { ms: 50, bytes: 10, redirects: 1 });
  assert.match(said(await deaf("https://a.example/")), /not read within/);
  await late;
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(requests, 0);
});

test("AC2 negative: a silent name server is left at the deadline (review 1 F5)", { timeout: 10_000 }, async (t) => {
  const silent = createSocket("udp4");
  await new Promise<void>((done) => silent.bind(0, "127.0.0.1", done));
  t.after(() => silent.close());
  const resolver = new Resolver({ timeout: 60_000, tries: 1 });
  resolver.setServers([`127.0.0.1:${silent.address().port}`]);
  let ended: unknown;
  const open = createOpenPage({ lookup: (host, signal) => lookupPublic(host, signal, resolver).catch((error) => { ended = error.code; throw error; }), request: () => assert.fail() }, { ms: 100, bytes: 10, redirects: 0 });
  assert.match(said(await open("https://a.example/")), /not read within/);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(ended, "ECANCELLED", "the question itself has ended");
});

test("AC2 negative: a result that is ready after the deadline is late (review 1 F4)", async (t) => {
  const web = await site(t, { "a.example/": html("x") }, {}, { ms: 200 });
  const real = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, "now", () => real() + ahead);
  const page = web.open("https://a.example/");
  ahead = 1000;
  assert.match(said(await page), /not read within/);
});

test("AC2 negative: an upgrade or a closed connection is an answer at once (review 1 F6)", async (t) => {
  const web = await site(t, {
    "a.example/101": (res) => void res.socket!.end("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n"),
    "a.example/gone": (res) => void res.socket!.end()
  });
  assert.match(said(await web.open("https://a.example/101")), /status 101/);
  assert.match(said(await web.open("https://a.example/gone")), /could not be opened \(ECONNRESET\)|without an answer/);
});

test("AC2 negative: a page too large, cut off, compressed or no text is not read", async (t) => {
  let closed: () => void = () => {};
  const stopped = new Promise<void>((done) => (closed = done));
  const web = await site(t, {
    "a.example/fits": html("x".repeat(1000), "text/plain"),
    "a.example/over": html("x".repeat(1001), "text/plain"),
    "a.example/endless": (res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      const timer = setInterval(() => res.write("x".repeat(500)), 5);
      res.on("close", () => (clearInterval(timer), closed()));
    },
    "a.example/cut": (res) => {
      res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "500" }).write("half");
      setTimeout(() => res.destroy(), 50);
    },
    "a.example/gzip": (res) => res.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": "gzip" }).end("x"),
    "a.example/pdf": html("%PDF", "application/pdf"),
    "a.example/xhtml": html("<p>x</p>", "application/xhtml+xml"),
    "a.example/untyped": (res) => res.writeHead(200).end("x"),
    "a.example/odd": html("x", "text/html; charset=nonsense"),
    "a.example/error": (res) => res.writeHead(500).end("x")
  }, {}, { bytes: 1000 });
  assert.equal(said(await web.open("https://a.example/fits")).length, 1006);
  const cases: Array<[string, RegExp]> = [["over", /larger than/], ["endless", /larger than/], ["cut", /could not be opened \(ECONNRESET\)/], ["gzip", /compressed/], ["pdf", /no text page \(application\/pdf\)/], ["xhtml", /no text page/], ["untyped", /no text page/], ["odd", /character set \(nonsense\)/], ["error", /status 500/]];
  for (const [path, why] of cases) assert.match(said(await web.open(`https://a.example/${path}`)), why, path);
  await stopped;
  const lost = createOpenPage({ lookup: () => Promise.reject(Object.assign(new Error("getaddrinfo 10.0.0.1"), { code: "ENOTFOUND" })), request: () => assert.fail() });
  assert.equal(said(await lost("https://a.example/")), "the page could not be opened (ENOTFOUND)");
});

test("AC2: the character set comes from the header, else from the page, else it is UTF-8", async (t) => {
  const bytes = (type: string, text: string, how: BufferEncoding) => (res: import("node:http").ServerResponse) => void res.writeHead(200, { "Content-Type": type }).end(Buffer.from(text, how));
  const web = await site(t, {
    "a.example/header": bytes('text/plain; charset="ISO-8859-1"', "caf\u00e9", "latin1"),
    "a.example/meta": bytes("text/html", '<meta charset="iso-8859-1">caf\u00e9', "latin1"),
    "a.example/none": bytes("text/html", "caf\u00e9", "utf8")
  });
  for (const path of ["header", "meta", "none"]) assert.match(said(await web.open(`https://a.example/${path}`)), /caf\u00e9$/, path);
});
