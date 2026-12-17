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
import { BlockList, isIP, isIPv4 } from "node:net";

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

// ::ffff:203.0.113.9 is the IPv4 address 203.0.113.9.
function plain(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  return mapped?.[1] ?? address;
}

function isTrusted(address: string, proxies: BlockList): boolean {
  return proxies.check(address, isIPv4(address) ? "ipv4" : "ipv6");
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.at(-1) : value;
}

function fromProxy(headers: IncomingHttpHeaders): string | undefined {
  const cloudflare = single(headers["cf-connecting-ip"])?.trim();
  // The last address in X-Forwarded-For is the one the proxy added itself;
  // the ones before it came from the visitor.
  const forwarded = single(headers["x-forwarded-for"])?.split(",").at(-1)?.trim();
  return [cloudflare, forwarded].map((value) => (value ? plain(value) : value)).find((value) => value && isIP(value));
}

// The eight groups of an IPv6 address, as numbers.
function groupsOf(address: string): number[] {
  const [head = "", tail] = address.split("::");
  const parts = (text: string) => (text === "" ? [] : text.split(":"));
  const left = parts(head);
  const right = tail === undefined ? [] : parts(tail);
  const zeros = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((group) => parseInt(group, 16));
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
  const visitor = isTrusted(peer, proxies) ? (fromProxy(request.headers) ?? peer) : peer;
  return shorten(visitor);
}
