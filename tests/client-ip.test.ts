// The visitor's address, for the limits of step 4.3. Only a request that comes
// through the proxy on the host may name it in a header: Cloudflare sets
// CF-Connecting-IP, and Apache adds the address it saw to X-Forwarded-For.
// From anywhere else such a header is forged. The full address never leaves
// the function: it comes back shortened to its network.
import { describe, expect, it } from "vitest";
import { clientNetwork, parseProxyList, shorten } from "../apps/server/src/http/client-ip.ts";

// Documentation addresses only (RFC 5737 and RFC 3849).
const proxy = "172.18.0.1";
const trusted = parseProxyList(`${proxy}, 10.0.0.0/8, fd00::/8`);

describe("the visitor's network", () => {
  it("ignores a forged Cloudflare header from outside the proxy", () => {
    const request = {
      peer: "198.51.100.23",
      headers: { "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" },
    };

    expect(clientNetwork(request, trusted)).toBe("198.51.100.0/24");
  });

  it("takes the Cloudflare header from the proxy", () => {
    expect(clientNetwork({ peer: proxy, headers: { "cf-connecting-ip": "203.0.113.9" } }, trusted)).toBe(
      "203.0.113.0/24",
    );
  });

  it("takes the last address in X-Forwarded-For from the proxy: the one it added itself", () => {
    const headers = { "x-forwarded-for": "192.0.2.66, 203.0.113.9" };

    expect(clientNetwork({ peer: proxy, headers }, trusted)).toBe("203.0.113.0/24");
  });

  // When the last proxy added the address of the proxy before it, such as a
  // server of Cloudflare, the visitor is the first address from the right that
  // is no trusted proxy. What the visitor wrote further left never counts.
  it("walks X-Forwarded-For past every trusted proxy, from the right", () => {
    const chain = parseProxyList(`${proxy}, 198.51.100.0/24`);
    const headers = { "x-forwarded-for": "192.0.2.66, 203.0.113.9, 198.51.100.50" };

    expect(clientNetwork({ peer: proxy, headers }, chain)).toBe("203.0.113.0/24");
  });

  it("does not believe an address left of an untrusted one", () => {
    const chain = parseProxyList(`${proxy}, 198.51.100.0/24`);
    const headers = { "x-forwarded-for": "198.51.100.7, 203.0.113.9" };

    expect(clientNetwork({ peer: proxy, headers }, chain)).toBe("203.0.113.0/24");
  });

  it.each([`::ffff:${proxy}`, "::ffff:ac12:1", "0:0:0:0:0:ffff:ac12:0001"])(
    "also knows the proxy in an IPv6-mapped form such as %s",
    (peer) => {
      const headers = { "cf-connecting-ip": "::ffff:cb00:7109" };

      expect(clientNetwork({ peer, headers }, trusted)).toBe("203.0.113.0/24");
    },
  );

  it("falls back to the proxy's own address when its header is missing or not an address", () => {
    expect(clientNetwork({ peer: proxy, headers: {} }, trusted)).toBe("172.18.0.0/24");
    expect(clientNetwork({ peer: proxy, headers: { "cf-connecting-ip": "turfer.example" } }, trusted)).toBe(
      "172.18.0.0/24",
    );
  });

  it("trusts no header at all without a list of proxies", () => {
    const headers = { "cf-connecting-ip": "203.0.113.9" };

    expect(clientNetwork({ peer: proxy, headers }, parseProxyList(""))).toBe("172.18.0.0/24");
  });

  it("knows nothing without a peer address", () => {
    expect(clientNetwork({ peer: undefined, headers: { "cf-connecting-ip": "203.0.113.9" } }, trusted)).toBe(
      undefined,
    );
  });
});

describe("shortening an address", () => {
  it.each([
    ["203.0.113.9", "203.0.113.0/24"],
    ["::ffff:203.0.113.9", "203.0.113.0/24"],
    // The same IPv4 address in the other ways IPv6 can write it.
    ["::FFFF:203.0.113.9", "203.0.113.0/24"],
    ["0:0:0:0:0:ffff:203.0.113.9", "203.0.113.0/24"],
    ["::ffff:cb00:7109", "203.0.113.0/24"],
    ["0000:0000:0000:0000:0000:ffff:cb00:7109", "203.0.113.0/24"],
    ["2001:db8:85a3:8d3:1319:8a2e:370:7348", "2001:db8:85a3::/48"],
    ["2001:db8::1", "2001:db8:0::/48"],
    ["::1", "0:0:0::/48"],
  ])("turns %s into %s", (address, network) => {
    expect(shorten(address)).toBe(network);
  });
});

describe("the list of proxies", () => {
  it.each(["300.1.1.1", "10.0.0.0/33", "fd00::/129", "turfer.example", "10.0.0.0/8/8"])("refuses %s", (entry) => {
    expect(() => parseProxyList(entry)).toThrow();
  });
});
