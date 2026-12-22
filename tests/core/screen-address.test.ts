// One rule says what the address of a screen is: /app, then lower-case
// English words with hyphens. The router shows a screen only at such an
// address, and sign-in sends a browser back only to one. Anything else, from
// anyone, becomes /app, so no link can lead a visitor who signs in to
// another site.
import { describe, expect, it } from "vitest";
import { appBase, isScreenAddress, longestScreenAddress, returnAddress } from "@turfer/core";

const screens = ["/app", "/app/rides", "/app/rides/new", "/app/rides/edit", "/app/line-colours", "/app/a/b/c-d-e", "/app/2026"];

// Each of these would lead somewhere else, or says more than a path.
const refused = [
  ["another site without a scheme", "//elsewhere.example"],
  ["another site without a scheme, under a path like the app's", "//elsewhere.example/app"],
  ["another site", "https://elsewhere.example/app"],
  ["another site in lower case", "http://elsewhere.example"],
  ["a script", "javascript:alert(1)"],
  ["the home page", "/"],
  ["nothing", ""],
  ["the API", "/v1/session"],
  ["a path next to /app", "/apple"],
  ["a path that only starts like /app", "/app-elsewhere"],
  ["a path without its slash", "app/rides"],
  ["a way up out of /app", "/app/../v1/session"],
  ["a way up, encoded", "/app/%2e%2e/v1"],
  ["a single dot", "/app/./rides"],
  ["an empty word", "/app//rides"],
  ["a slash at the end", "/app/rides/"],
  ["a backslash, which a browser reads as a slash", "/\\elsewhere.example"],
  ["a backslash further on", "/app\\rides"],
  ["a query", "/app/rides?next=//elsewhere.example"],
  ["a query alone", "/app?"],
  ["a place on the page", "/app/rides#top"],
  ["a capital", "/App/rides"],
  ["a capital further on", "/app/Rides"],
  ["an underscore", "/app/my_rides"],
  ["two hyphens", "/app/my--rides"],
  ["a hyphen at the end", "/app/rides-"],
  ["a space", "/app/my rides"],
  ["a space in front", " /app"],
  ["a line break at the end", "/app/rides\n"],
  ["a line break in front", "\n/app/rides"],
  ["a tab, which a browser drops", "/\t/elsewhere.example"],
  ["an at sign", "/app@elsewhere.example"],
  ["a letter that only looks like one", "/app/rıdes"],
  ["an address that is too long", `/app/${"a".repeat(longestScreenAddress)}`],
] as const;

describe("the address of a screen", () => {
  it.each(screens)("is %s", (address) => {
    expect(isScreenAddress(address)).toBe(true);
  });

  it.each(refused)("is not %s", (_name, address) => {
    expect(isScreenAddress(address)).toBe(false);
  });

  it("is at most as long as the longest one allowed", () => {
    const longest = `/app/${"a".repeat(longestScreenAddress - 5)}`;

    expect(longest).toHaveLength(longestScreenAddress);
    expect(isScreenAddress(longest)).toBe(true);
    expect(isScreenAddress(`${longest}a`)).toBe(false);
  });
});

describe("the address to come back to after signing in", () => {
  it.each(screens)("is the screen that was opened: %s", (address) => {
    expect(returnAddress({ return_to: address })).toBe(address);
  });

  it.each(refused)("is /app instead of %s", (_name, address) => {
    expect(returnAddress({ return_to: address })).toBe(appBase);
  });

  // What a page of Turfer never sends, but anyone can.
  it.each([
    ["nothing at all", undefined],
    ["null", null],
    ["a text", "/app/rides"],
    ["a list", ["/app/rides"]],
    ["an empty request", {}],
    ["a number", { return_to: 5 }],
    ["a list as the address", { return_to: ["/app/rides"] }],
    ["an object as the address", { return_to: { toString: () => "/app/rides" } }],
    ["the library's own name for it", { callbackURL: "/app/rides" }],
  ])("is /app for %s", (_name, body) => {
    expect(returnAddress(body)).toBe(appBase);
  });

  it("is /app", () => {
    expect(appBase).toBe("/app");
  });
});
