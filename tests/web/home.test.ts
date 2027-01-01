// @vitest-environment happy-dom
// The home page at /, for anyone (one step less to sign in, Beslissingen
// 2026-12-31): the name and one line, the same page for everyone, and in the
// header the way into the app that fits whoever is there, once GET
// /v1/session, which names no account, says so. It says once that this tab
// just signed out.
import { createTranslator } from "@turfer/i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import { showHome } from "../../apps/web/src/home.ts";
import { createSession } from "../../apps/web/src/sign-in.ts";

const { t } = createTranslator("nl");

beforeEach(() => {
  document.body.replaceChildren();
  sessionStorage.clear();
  localStorage.clear();
});

function home(signedIn: boolean) {
  const asked: string[] = [];
  const fetch: typeof globalThis.fetch = (input) => {
    const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://127.0.0.1").pathname;
    asked.push(path);
    if (path === "/v1/session") return Promise.resolve(Response.json({ signed_in: signedIn }));
    if (path === "/v1/me") return Promise.resolve(Response.json({ locale: "nl", theme: "system", share_dashboard: false, version: 1 }));
    return Promise.resolve(Response.json({ code: "not_found" }, { status: 404 }));
  };
  const session = createSession(t, { fetch, account: createClient(fetch), navigate: vi.fn(), path: () => "/", search: () => "", setSearch: vi.fn(), storage: () => sessionStorage, signingIn: vi.fn(), leave: vi.fn(), languages: () => ["nl-BE"] });
  return { shown: showHome(t, session), asked };
}

const wayIn = () => document.querySelector<HTMLAnchorElement>("header .account-link");

describe("the home page", () => {
  it("shows the name and its line, the same for everyone, with the place of the way in kept until it knows", async () => {
    const { shown } = home(false);

    expect(document.title).toBe("Turfer · binnenkort");
    expect(document.querySelector("h1")?.textContent).toBe("Turfer");
    expect(document.querySelector("main .page-content")?.textContent).toBe("Je ritten turven, op één plek.");
    expect(wayIn()?.classList.contains("account-link--kept")).toBe(true);
    await shown;
    expect(document.querySelector("h1")?.textContent).toBe("Turfer");
  });

  it("offers a visitor the link to sign in, at /app", async () => {
    const { shown, asked } = home(false);
    await shown;

    expect(wayIn()?.textContent).toBe("Aanmelden");
    expect(wayIn()?.getAttribute("href")).toBe("/app");
    expect(asked).toEqual(["/v1/session"]);
  });

  // No stop at /app: the link goes to the rides themselves.
  it("offers a signed-in Turfer the way to the rides, and sign-out", async () => {
    const { shown } = home(true);
    await shown;

    expect(wayIn()?.textContent).toBe("Mijn ritten");
    expect(wayIn()?.getAttribute("href")).toBe("/app/rides");
    expect([...document.querySelectorAll("header .menu__panel button")].map((button) => button.textContent)).toEqual(["Afmelden"]);
  });

  it("says once that this tab just signed out, and keeps saying it once the way in is known", async () => {
    sessionStorage.setItem("turfer.signed-out", "1");
    const { shown } = home(false);
    expect(document.querySelector(".toast")?.textContent).toContain("Je bent afgemeld.");
    await shown;

    expect(document.querySelector(".toast")?.textContent).toContain("Je bent afgemeld.");
    expect(sessionStorage.getItem("turfer.signed-out")).toBeNull();
  });
});
