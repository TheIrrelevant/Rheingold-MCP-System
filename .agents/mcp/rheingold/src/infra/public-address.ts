/*
 * ---metadata---
 * type: app-source
 * @description: Tells a public internet address from every other one (loopback, private, CGNAT, link-local, multicast, documentation, transition ranges), so a page is never fetched from this machine or its network (GAT-04 AC2).
 * @layer: infra
 * @depends: node:net
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-04b)
 */
import { BlockList, isIP } from "node:net";

/** IANA special-purpose IPv4 ranges. */
const V4: ReadonlyArray<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]
];
/** Inside 2000::/3: protocol assignments with Teredo, documentation, 6to4 (it carries an IPv4 address). */
const V6: ReadonlyArray<[string, number]> = [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]];

const special = new BlockList();
for (const [net, bits] of V4) special.addSubnet(net, bits, "ipv4");
for (const [net, bits] of V6) special.addSubnet(net, bits, "ipv6");
/** The only range IPv6 gives out as global unicast; loopback, mapped, NAT64, local and multicast addresses lie outside it. */
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !special.check(address, "ipv4");
  // A zone ("%en0") belongs to a link of this machine.
  return family === 6 && !address.includes("%") && global6.check(address, "ipv6") && !special.check(address, "ipv6");
}
