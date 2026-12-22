// @vitest-environment happy-dom
// The session every screen under /app opens through: sign in with Google, a
// clear answer when Google's account may not get in, the screen for someone
// who is signed in, and sign out. The server is played by a stand-in for
// fetch; e2e/app.spec.ts uses the real one.
import { createTranslator } from "@turfer/i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderPage } from "../../apps/web/src/components/page.ts";
import { text } from "../../apps/web/src/components/text.ts";
import { type Session, createSession } from "../../apps/web/src/sign-in.ts";

const { t } = createTranslator("nl");

interface Call {
  url: string;
  method: string;
}

function server(answers: Record<string, (body: unknown) => Response>) {
  const calls: Call[] = [];
  // What each write sent, as JSON.
  const sent: { key: string; body: unknown }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const address = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const request = new Request(new URL(address, "http://127.0.0.1"), init);
    const key = `${request.method} ${new URL(request.url).pathname}`;
    calls.push({ url: new URL(request.url).pathname, method: request.method });
    const text = await request.text();
    const body: unknown = text === "" ? undefined : JSON.parse(text);
    if (body !== undefined) sent.push({ key, body });
    const answer = answers[key];
    return answer ? answer(body) : Response.json({ code: "not_found" }, { status: 404 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls, sent };
}

const signedOut = () => Response.json({ signed_in: false });
const signedInAnswer = () => Response.json({ signed_in: true });
// Where the server sends the browser; the page only checks that it is https.
const googleUrl = "https://provider.example/authorize?client_id=invented";

// A screen of the app, as the rides are: it fills the page with what the
// session hands it.
const show = (session: Session) =>
  session.open((frame) => renderPage(t, { title: { text: "Een scherm" }, content: [text("Het scherm van wie aangemeld is.")], ...frame }));

async function open(answers: Record<string, (body: unknown) => Response>, search = "") {
  const { fetch, calls, sent } = server(answers);
  const navigate = vi.fn();
  const forget = vi.fn();
  const session = createSession(t, { fetch, navigate, search, forgetSearch: forget });
  await show(session);
  return { calls, sent, navigate, forget, session };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  delete document.documentElement.dataset["theme"];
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

  // One system for messages: the failure is a message at the bottom that
  // stays until it is closed. The page keeps its place, and the button works
  // again for a second try.
  it("keeps the page as it was when sign-in fails, with the button ready again", async () => {
    await open({
      "GET /v1/session": signedOut,
      "POST /v1/auth/sign-in/social": () => Response.json({ code: "unavailable" }, { status: 503 }),
    });
    const start = document.querySelector<HTMLButtonElement>("main button");
    start?.click();
    await settle();

    expect(document.querySelector("[role=alert]")?.className).toBe("toast toast--error toast--stays toast--shown");
    expect(document.querySelector("main")?.textContent).toContain("Meld je aan om je ritten te turven.");
    expect(document.querySelector("main button")).toBe(start);
    expect(start?.disabled).toBe(false);

    document.querySelector<HTMLButtonElement>(".toast .button--close")?.click();
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("says so plainly when the Google account may not get in, and forgets the code in the address", async () => {
    const { forget } = await open({ "GET /v1/session": signedOut }, "?error=account_not_allowed&error_description=x");

    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "Dit Google-account heeft geen toegang tot Turfer.",
    );
    // The page itself still explains what to do and offers the button.
    expect(document.querySelector("main")?.textContent).toContain("Meld je aan om je ritten te turven.");
    expect(document.querySelectorAll("main button")).toHaveLength(1);
    expect(forget).toHaveBeenCalledOnce();
  });

  it("names any other failure on the way back as a sign-in that did not work", async () => {
    await open({ "GET /v1/session": signedOut }, "?error=state_mismatch");

    expect(document.querySelector("[role=alert]")?.textContent).toBe("Aanmelden is niet gelukt. Probeer het opnieuw.");
  });

  // Not something that just happened but what this screen is: it stands in
  // the page, where it stays, and there is nothing to sign in with.
  it("tells when Turfer cannot be reached", async () => {
    await open({ "GET /v1/session": () => Response.json({ code: "internal_error" }, { status: 500 }) });

    expect(document.querySelector("main .page-content")?.textContent).toBe("Turfer is nu niet bereikbaar. Probeer het later.");
    expect(document.querySelectorAll("main button")).toHaveLength(0);
    expect(document.querySelector(".toast")).toBeNull();
  });
});

describe("the page of the app, signed in", () => {
  const headerButtons = () => [...document.querySelectorAll<HTMLButtonElement>("header button")];

  // Sign out has its fixed place in the header, so the one main action of a
  // screen stays free for the screen itself.
  it("shows the screen and offers to sign out, in the header", async () => {
    await open({ "GET /v1/session": signedInAnswer });

    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
    expect(headerButtons().map((button) => button.textContent)).toEqual(["Afmelden"]);
    expect(document.querySelectorAll("main button")).toHaveLength(0);
  });

  it("signs out, and then offers to sign in again", async () => {
    const { calls } = await open({
      "GET /v1/session": signedInAnswer,
      "POST /v1/auth/sign-out": () => Response.json({ success: true }),
    });

    headerButtons()[0]?.click();
    await settle();

    expect(calls).toContainEqual({ url: "/v1/auth/sign-out", method: "POST" });
    expect(document.querySelector("[role=status]")?.textContent).toBe("Je bent afgemeld.");
    expect(headerButtons()).toHaveLength(0);
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual([
      "Aanmelden met Google",
    ]);
  });

  // Going from screen to screen asks the server once who is there.
  it("asks only once who is signed in, and again after signing out", async () => {
    const { calls, session } = await open({
      "GET /v1/session": signedInAnswer,
      "POST /v1/auth/sign-out": () => Response.json({ success: true }),
    });
    const asked = () => calls.filter((call) => call.url === "/v1/session").length;

    await show(session);
    expect(asked()).toBe(1);
    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");

    headerButtons()[0]?.click();
    await settle();
    await show(session);
    expect(asked()).toBe(2);
  });

  // Another tab signed out, or the session ran out: the API then refuses,
  // and the screen that hears it says so here.
  it("offers to sign in again once a screen reports that the session is gone", async () => {
    const { calls, session } = await open({ "GET /v1/session": signedInAnswer });
    const asked = () => calls.filter((call) => call.url === "/v1/session").length;

    session.expired();

    expect(headerButtons()).toHaveLength(0);
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(["Aanmelden met Google"]);
    await show(session);
    expect(asked()).toBe(2);
  });

  it("says so when signing out did not work, and offers it again", async () => {
    await open({
      "GET /v1/session": signedInAnswer,
      "POST /v1/auth/sign-out": () => Response.json({ code: "unavailable" }, { status: 503 }),
    });

    headerButtons()[0]?.click();
    await settle();

    expect(document.querySelector("[role=alert]")?.textContent).toBe("Turfer is nu niet bereikbaar. Probeer het later.");
    expect(headerButtons().map((button) => [button.textContent, button.disabled])).toEqual([["Afmelden", false]]);
  });
});

// The account's settings, as GET /v1/me gives them.
const account = (theme: string, version = 3) => () => Response.json({ locale: "nl", theme, share_dashboard: false, version });
const checkedTheme = () => document.querySelector<HTMLInputElement>("header input[name=theme]:checked")?.value;

describe("the theme of a signed-in Turfer", () => {
  it("comes from the account, so that it is the same on every device", async () => {
    localStorage.setItem("turfer.theme", "light");
    await open({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("dark") });

    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(localStorage.getItem("turfer.theme")).toBe("dark");
    expect(checkedTheme()).toBe("dark");
  });

  it("follows the system again when the account says so, whatever this browser chose before", async () => {
    localStorage.setItem("turfer.theme", "dark");
    await open({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("system") });

    expect(localStorage.getItem("turfer.theme")).toBeNull();
    expect(checkedTheme()).toBe("system");
  });

  it("is kept in the account when chosen, with the version it builds on", async () => {
    const { sent } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark", 3),
      "PUT /v1/me": (body) => Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    document.querySelector<HTMLInputElement>("header input[value=system]")?.click();
    await settle();

    expect(document.documentElement.dataset["theme"]).toBeDefined();
    expect(sent).toEqual([
      { key: "PUT /v1/me", body: { theme: "light", base_version: 3 } },
      { key: "PUT /v1/me", body: { theme: "system", base_version: 4 } },
    ]);
  });

  // Another device changed the theme after this page loaded. The choice made
  // here is newer still: it goes to the account on the account's version,
  // and the choices after it build on the version that gives back.
  it("takes the account's newer version after a conflict, and keeps the choice there", async () => {
    let reads = 0;
    const { sent } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": () => account(reads++ === 0 ? "dark" : "system", reads === 1 ? 3 : 5)(),
      "PUT /v1/me": (body) => {
        const { theme, base_version } = body as { theme: string; base_version: number };
        return base_version === 3
          ? Response.json({ code: "version_conflict" }, { status: 409 })
          : Response.json({ locale: "nl", theme, share_dashboard: false, version: base_version + 1 });
      },
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    document.querySelector<HTMLInputElement>("header input[value=dark]")?.click();
    await settle();

    expect(sent).toEqual([
      { key: "PUT /v1/me", body: { theme: "light", base_version: 3 } },
      { key: "PUT /v1/me", body: { theme: "light", base_version: 5 } },
      { key: "PUT /v1/me", body: { theme: "dark", base_version: 6 } },
    ]);
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(document.querySelector("[role=status]")).toBeNull();
  });

  it("stays as chosen in this browser when the account cannot keep it, and says so", async () => {
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => Response.json({ code: "version_conflict" }, { status: 409 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(localStorage.getItem("turfer.theme")).toBe("light");
    expect(document.querySelector("[role=status]")?.textContent).toBe("Je thema is niet in je account bewaard.");
  });

  it("is only the browser's for someone who is not signed in", async () => {
    const { calls } = await open({ "GET /v1/session": signedOut });

    document.querySelector<HTMLInputElement>("header input[value=dark]")?.click();
    await settle();

    expect(localStorage.getItem("turfer.theme")).toBe("dark");
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["GET /v1/session"]);
  });

  it("keeps the browser's theme when the account cannot be read", async () => {
    localStorage.setItem("turfer.theme", "light");
    await open({ "GET /v1/session": signedInAnswer, "GET /v1/me": () => Response.json({ code: "internal_error" }, { status: 500 }) });

    expect(localStorage.getItem("turfer.theme")).toBe("light");
    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
  });
});
