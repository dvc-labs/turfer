// The network a visitor comes from, for the limits of step 4.3.
//
// On the server, Cloudflare passes every request to Apache, and Apache to the
// app. Cloudflare names the visitor in CF-Connecting-IP; Apache adds the
// address it saw to X-Forwarded-For. A visitor can send both headers too, so
// the app believes them only from the proxies in TRUSTED_PROXIES. From any
// other address a header is forged, and the address of the connection counts.
//
// The full address never leaves this file: it comes back shortened to its
// network, a /24 for IPv4 and a /48 for IPv6.
import type { IncomingHttpHeaders } from "node:http";
import { BlockList, isIP, isIPv4, isIPv6 } from "node:net";

// "172.18.0.1, 10.0.0.0/8, fd00::/8": addresses and networks, separated by
// commas. Empty trusts nobody.
export function parseProxyList(list: string): BlockList {
  const proxies = new BlockList();
  for (const entry of list.split(",").map((part) => part.trim()).filter(Boolean)) {
    const [address = "", prefix, ...rest] = entry.split("/");
    const family = isIP(address);
    if (family === 0 || rest.length > 0) {
      throw new Error("Not an address or a network");
    }
    const type = family === 4 ? "ipv4" : "ipv6";
    if (prefix === undefined) {
      proxies.addAddress(address, type);
      continue;
    }
    const bits = Number(prefix);
    if (!/^\d+$/.test(prefix) || bits > (family === 4 ? 32 : 128)) {
      throw new Error("Not a network");
    }
    proxies.addSubnet(address, bits, type);
  }
  return proxies;
}

function isTrusted(address: string, proxies: BlockList): boolean {
  return proxies.check(address, isIPv4(address) ? "ipv4" : "ipv6");
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.at(-1) : value;
}

function fromProxy(headers: IncomingHttpHeaders, proxies: BlockList): string | undefined {
  const cloudflare = single(headers["cf-connecting-ip"])?.trim();
  if (cloudflare && isIP(plain(cloudflare))) {
    return plain(cloudflare);
  }
  // Each proxy adds the address it saw to the end of X-Forwarded-For; what
  // stands before came from the visitor and may be forged. So walk from the
  // right, past every trusted proxy, and take the first address that is not
  // one. A proxy between Cloudflare and the app that added a server of
  // Cloudflare is skipped only if TRUSTED_PROXIES names that network.
  const chain = (single(headers["x-forwarded-for"]) ?? "")
    .split(",")
    .map((entry) => plain(entry.trim()))
    .reverse();
  for (const entry of chain) {
    if (isIP(entry) === 0) return undefined;
    if (!isTrusted(entry, proxies)) return entry;
  }
  return undefined;
}

// The eight groups of an IPv6 address, as numbers. An IPv4 address at the
// end, as in ::ffff:203.0.113.9, counts as the last two groups.
function groupsOf(address: string): number[] {
  const dotted = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  const group = (high = "0", low = "0") => ((Number(high) << 8) | Number(low)).toString(16);
  const text = dotted ? `${dotted[1] ?? ""}${group(dotted[2], dotted[3])}:${group(dotted[4], dotted[5])}` : address;
  const [head = "", tail] = text.split("::");
  const parts = (part: string) => (part === "" ? [] : part.split(":"));
  const left = parts(head);
  const right = tail === undefined ? [] : parts(tail);
  const zeros = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((group) => parseInt(group, 16));
}

// An IPv4 address that arrives in IPv6 form, such as ::ffff:203.0.113.9,
// 0:0:0:0:0:ffff:cb00:7109 or ::ffff:cb00:7109, is the IPv4 address
// 203.0.113.9. Every other address stays as it is.
function plain(address: string): string {
  if (!isIPv6(address)) return address;
  const groups = groupsOf(address);
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (!mapped) return address;
  const [high = 0, low = 0] = groups.slice(6);
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
}

export function shorten(address: string): string {
  const ip = plain(address);
  if (isIPv4(ip)) {
    return `${ip.split(".").slice(0, 3).join(".")}.0/24`;
  }
  return `${groupsOf(ip)
    .slice(0, 3)
    .map((group) => group.toString(16))
    .join(":")}::/48`;
}

export function clientNetwork(
  request: { peer: string | undefined; headers: IncomingHttpHeaders },
  proxies: BlockList,
): string | undefined {
  if (request.peer === undefined || isIP(plain(request.peer)) === 0) {
    return undefined;
  }
  const peer = plain(request.peer);
  const visitor = isTrusted(peer, proxies) ? (fromProxy(request.headers, proxies) ?? peer) : peer;
  return shorten(visitor);
}
