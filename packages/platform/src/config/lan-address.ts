// The LAN play listener's addresses (ADR-0029 §4, ADR-0039 §1): it binds a private address only, never a wildcard,
// loopback, link-local, IPv4-mapped or public one; phones reach it at a public `host:port` the gateway compares with
// `Host`. Uses Node's `net.BlockList` for subnet membership (no hand-written address arithmetic).
import { BlockList, isIP } from "node:net";

/** RFC 1918 IPv4 ranges and IPv6 unique local addresses (RFC 4193). */
const PRIVATE = new BlockList();
PRIVATE.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE.addSubnet("fc00::", 7, "ipv6");

/** `::ffff:a.b.c.d`: BlockList matches these against IPv4 rules, so they are refused on their own first. */
const IPV4_MAPPED = new BlockList();
IPV4_MAPPED.addSubnet("::ffff:0:0", 96, "ipv6");

/** Why `address` cannot be the LAN listener's bind address, or null when it can. */
export function lanBindProblem(address: string): string | null {
  const family = isIP(address);
  if (family === 0) return "must be an IP address (a private LAN address of this machine)";
  if (family === 6 && IPV4_MAPPED.check(address, "ipv6")) return "must not be an IPv4-mapped IPv6 address";
  if (!PRIVATE.check(address, family === 6 ? "ipv6" : "ipv4"))
    return "must be a private address (10/8, 172.16/12, 192.168/16 or fc00::/7); wildcard, loopback, link-local and public addresses are refused";
  return null;
}

/** `host:port` or `[ipv6]:port`. */
const PUBLIC_HOST = /^(?:\[([0-9A-Fa-f:.]+)\]|([A-Za-z0-9.-]+)):([0-9]{1,5})$/;

/** Why `value` cannot be the public `host:port` phones open, or null when it can. */
export function publicHostProblem(value: string): string | null {
  const match = PUBLIC_HOST.exec(value);
  if (match === null) return "must be host:port (an IPv6 host in brackets)";
  if (match[1] !== undefined && isIP(match[1]) !== 6) return "has an invalid IPv6 host";
  const port = Number(match[3]);
  if (port < 1 || port > 65_535) return "has a port outside 1–65535";
  return null;
}

/** Whether a request's `Host` names the public host (host names compare without case, ADR-0029 §4). */
export function isPublicHost(host: string, publicHost: string): boolean {
  return host.toLowerCase() === publicHost.toLowerCase();
}
