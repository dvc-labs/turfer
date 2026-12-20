// @vitest-environment happy-dom
// The page of the app at /app, as far as step 3.1 goes: sign in with Google,
// a clear answer when Google's account may not get in, and sign out. The
// server is played by a stand-in for fetch; e2e/app.spec.ts uses the real one.
import { createTranslator } from "@turfer/i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { showAppPage } from "../../apps/web/src/sign-in.ts";

const { t } = createTranslator("nl");

interface Call {
  url: string;
  method: string;
}

function server(answers: Record<string, () => Response>) {
  const calls: Call[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const address = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const request = new Request(new URL(address, "http://127.0.0.1"), init);
    const key = `${request.method} ${new URL(request.url).pathname}`;
    calls.push({ url: new URL(request.url).pathname, method: request.method });
    const answer = answers[key];
    return Promise.resolve(answer ? answer() : Response.json({ code: "not_found" }, { status: 404 }));
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

const signedOut = () => Response.json({ signed_in: false });
const signedInAnswer = () => Response.json({ signed_in: true });
// Where the server sends the browser; the page only checks that it is https.
const googleUrl = "https://provider.example/authorize?client_id=invented";

async function open(answers: Record<string, () => Response>, search = "") {
  const { fetch, calls } = server(answers);
  const navigate = vi.fn();
  const forget = vi.fn();
  await showAppPage(t, { fetch, navigate, search, forgetSearch: forget });
  return { calls, navigate, forget };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  document.body.replaceChildren();
});

describe("the page of the app, signed out", () => {
  it("offers to sign in with Google, as the one primary button", async () => {
    await open({ "GET /v1/session": signedOut });

    const buttons = [...document.querySelectorAll("main button")];
    expect(buttons.map((button) => [button.textContent, button.className])).toEqual([
      ["Aanmelden met Google", "button button--primary"],
    ]);
    expect(document.querySelector("h1")?.textContent).toBe("Turfer");
  });

  it("asks the server to start the sign-in and follows it to Google", async () => {
    const { calls, navigate } = await open({
      "GET /v1/session": signedOut,
      "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }),
    });

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(calls).toContainEqual({ url: "/v1/auth/sign-in/social", method: "POST" });
    expect(navigate).toHaveBeenCalledWith(googleUrl);
  });

  it("goes nowhere but https", async () => {
    const { navigate } = await open({
      "GET /v1/session": signedOut,
      "POST /v1/auth/sign-in/social": () => Response.json({ url: "javascript:alert(1)", redirect: true }),
    });

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(navigate).not.toHaveBeenCalled();
    expect(document.querySelector("[role=alert]")?.textContent).toBe("Aanmelden is niet gelukt. Probeer het opnieuw.");
  });

  it("says so plainly when the Google account may not get in, and forgets the code in the address", async () => {
    const { forget } = await open({ "GET /v1/session": signedOut }, "?error=account_not_allowed&error_description=x");

    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "Dit Google-account heeft geen toegang tot Turfer.",
    );
    expect(forget).toHaveBeenCalledOnce();
  });

  it("names any other failure on the way back as a sign-in that did not work", async () => {
    await open({ "GET /v1/session": signedOut }, "?error=state_mismatch");

    expect(document.querySelector("[role=alert]")?.textContent).toBe("Aanmelden is niet gelukt. Probeer het opnieuw.");
  });

  it("tells when Turfer cannot be reached", async () => {
    await open({ "GET /v1/session": () => Response.json({ code: "internal_error" }, { status: 500 }) });

    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "Turfer is nu niet bereikbaar. Probeer het later.",
    );
  });
});

describe("the page of the app, signed in", () => {
  it("says so and offers to sign out", async () => {
    await open({ "GET /v1/session": signedInAnswer });

    expect(document.querySelector("main")?.textContent).toContain("Je bent aangemeld.");
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(["Afmelden"]);
  });

  it("signs out, and then offers to sign in again", async () => {
    const { calls } = await open({
      "GET /v1/session": signedInAnswer,
      "POST /v1/auth/sign-out": () => Response.json({ success: true }),
    });

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(calls).toContainEqual({ url: "/v1/auth/sign-out", method: "POST" });
    expect(document.querySelector("[role=status]")?.textContent).toBe("Je bent afgemeld.");
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual([
      "Aanmelden met Google",
    ]);
  });
});
