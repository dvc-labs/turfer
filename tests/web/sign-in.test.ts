// @vitest-environment happy-dom
// The session every screen under /app opens through: sign in with Google, a
// clear answer when Google's account may not get in, the screen for someone
// who is signed in, and sign out. After signing in the browser comes back to
// the address it opened, and after signing out it goes to the home page,
// which says so once. The server is played by a stand-in for fetch;
// e2e/app.spec.ts uses the real one.
import { buildHeader } from "@turfer/core";
import { createTranslator } from "@turfer/i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import { watchBuild } from "../../apps/web/src/build.ts";
import { renderPage } from "../../apps/web/src/components/page.ts";
import { text } from "../../apps/web/src/components/text.ts";
import { showToast } from "../../apps/web/src/components/toast.ts";
import { type Session, browserDeps, createSession, onFirstScreen, showSignedOutMessage } from "../../apps/web/src/sign-in.ts";

const { t } = createTranslator("nl");

interface Call {
  url: string;
  method: string;
}

function server(answers: Record<string, (body: unknown) => Response | Promise<Response>>) {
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
// The account's settings, as GET /v1/me gives them.
const account = (theme: string, version = 3) => () => Response.json({ locale: "nl", theme, share_dashboard: false, version });
const checkedTheme = () => document.querySelector<HTMLInputElement>("header input[name=theme]:checked")?.value;
// The buttons of sign-in: Google, beside it the one that opens registering,
// and under them, hidden until then, registering with Google.
const signInButtons = ["Aanmelden met Google", "Nog geen account?", "Registreren met Google"];
// Where the server sends the browser; the page only checks that it is https.
const googleUrl = "https://provider.example/authorize?client_id=invented";

// A screen of the app, as the rides are: it fills the page with what the
// session hands it.
const show = (session: Session, still: () => boolean = () => true) =>
  session.open(still, (frame) => {
    renderPage(t, { title: { text: "Een scherm" }, content: [text("Het scherm van wie aangemeld is.")], ...frame });
  });

// The address on show, and what the tab remembers. A browser may refuse its
// storage, as some do for a site in a frame or with strict settings.
interface At {
  path?: string;
  search?: string;
  storage?: () => Storage;
  // As when another tab signs in: from then on the fetch for the data of
  // the account answers here, and nothing leaves (other-tabs.ts).
  otherTab?: { signedIn: boolean };
}
const refusingStorage = (): Storage => {
  throw new DOMException("The operation is insecure.", "SecurityError");
};

// The build of the page, as its head names it. An answer that names another
// one comes from a newer Turfer (build.ts).
const ownBuild = "0190c8a0-0000-4000-8000-0000000000aa";
const newerBuild = "0190c8a0-0000-4000-8000-0000000000ff";

async function open(
  answers: Record<string, (body: unknown) => Response | Promise<Response>>,
  { path = "/app/rides", search = "", storage = () => sessionStorage, otherTab = { signedIn: false } }: At = {},
) {
  const { fetch, calls, sent } = server(answers);
  // What the session asked with its own fetch: who is signed in, and signing
  // in and out. Never the data of the account.
  const ownCalls: string[] = [];
  const ownFetch: typeof globalThis.fetch = (input, init) => {
    ownCalls.push(new URL(input instanceof Request ? input.url : input instanceof URL ? input.href : input, "http://127.0.0.1").pathname);
    return fetch(input, init);
  };
  const guarded: typeof globalThis.fetch = (input, init) =>
    otherTab.signedIn ? Promise.resolve(Response.json({ code: "unauthenticated" }, { status: 401 })) : fetch(input, init);
  // The client of the app, as main.ts makes it: its fetch goes through the
  // guard of the other tabs and notes the build that answers. The session
  // reads and keeps the account through it.
  const build = watchBuild({ own: () => ownBuild });
  const client = createClient(build.checked(guarded), build.outdated);
  const navigate = vi.fn();
  const address = { path, search };
  // Every query the page put in the address.
  const queries: string[] = [];
  // What the other tabs were told, among the requests in their order.
  const signingIn = vi.fn(() => void calls.push({ url: "the other tabs", method: "TOLD" }));
  // The router, told that the screen on show is left.
  const leave = vi.fn();
  const session = createSession(t, {
    fetch: ownFetch,
    account: client,
    navigate,
    signingIn,
    leave,
    path: () => address.path,
    search: () => address.search,
    setSearch: (query) => {
      queries.push(query);
      address.search = query;
    },
    storage,
  });
  await show(session);
  // The account may answer after the screen is drawn: it does not wait.
  await settle();
  return { calls, ownCalls, sent, navigate, address, queries, session, leave, client, build };
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// What the tab remembers, by the names the page uses.
const returnKey = "turfer.return";
const signedOutKey = "turfer.signed-out";
const rideId = "0190c8a0-0000-7000-8000-000000000101";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  delete document.documentElement.dataset["theme"];
});

describe("the page of the app, signed out", () => {
  // Signing in is the main action of the screen: the header offers no link
  // to it as well (wish (b) of 2026-12-30), and keeps only its place, so it
  // stands as on every other screen, also where it wraps on a narrow phone.
  it("offers no other way in in the header, and keeps only its place", async () => {
    await open({ "GET /v1/session": signedOut });

    expect(document.querySelector("header .account-link:not(.account-link--kept)")).toBeNull();
    expect(document.querySelector("header .account-link--kept")?.getAttribute("aria-hidden")).toBe("true");
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
  });

  // The button says what to do: no line above the switch, so that the page
  // fits a phone turned sideways (e2e/layout.spec.ts).
  it("offers to sign in with Google, as the one primary button, under the switch alone", async () => {
    await open({ "GET /v1/session": signedOut });

    expect([...(document.querySelector(".page-content")?.children ?? [])].map((child) => child.className)).toEqual(["toggle"]);

    const buttons = [...document.querySelectorAll("main button")];
    expect(buttons.map((button) => [button.textContent, button.className])).toEqual([
      ["Aanmelden met Google", "button button--primary"],
      ["Nog geen account?", "button button--text disclosure-button"],
      ["Registreren met Google", "button button--secondary"],
    ]);
    expect(document.querySelector("h1")?.textContent).toBe("Turfer");
  });

  // Finding M1 of the D2 review of step 3.8b: whoever signs in chooses how
  // long the session lasts. Off, the choice that is made when nobody looks:
  // at most a day. The server holds both limits (apps/server/src/auth/sessions.ts);
  // the hint names only the longest, on one line also on an iPhone SE (wish
  // (a) of 2026-12-30).
  it("offers to stay signed in, off until it is switched on, and says how long it lasts at most", async () => {
    await open({ "GET /v1/session": signedOut });

    const stay = document.querySelector<HTMLInputElement>("main input[type=checkbox]");
    const hint = document.getElementById(stay?.getAttribute("aria-describedby") ?? "");
    expect(stay?.getAttribute("role")).toBe("switch");
    expect(stay?.checked).toBe(false);
    expect(document.querySelector(`label[for="${stay?.id ?? ""}"]`)?.textContent).toBe("Aangemeld blijven");
    expect(hint?.textContent).toBe(t("signIn.stayHint"));
    expect(hint?.textContent).toBe("Hoogstens 30 dagen.");
  });

  it.each([
    ["on", true],
    ["off", false],
  ])("sends the switch as it stands, %s", async (_, on) => {
    const { sent } = await open({
      "GET /v1/session": signedOut,
      "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }),
    });
    const stay = document.querySelector<HTMLInputElement>("main input[type=checkbox]");
    if (on) stay?.click();

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(sent).toEqual([{ key: "POST /v1/auth/sign-in/social", body: { return_to: "/app/rides", stay_signed_in: on } }]);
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

  // All tabs of a browser share the session: whoever signs in here is who
  // they all are. They hear it before the server is asked, so before the
  // session can change (other-tabs.ts).
  it("tells the other tabs that it signs in, before it asks the server", async () => {
    const { calls } = await open({
      "GET /v1/session": signedOut,
      "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }),
    });
    expect(calls.map((call) => call.method)).not.toContain("TOLD");

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    const order = calls.map((call) => `${call.method} ${call.url}`);
    expect(order.filter((call) => call.startsWith("TOLD"))).toHaveLength(1);
    expect(order.indexOf("TOLD the other tabs")).toBeLessThan(order.indexOf("POST /v1/auth/sign-in/social"));
  });

  // Step 3.5a: the browser comes back to the screen it opened. The page
  // names the path; the server decides whether it is one of a screen.
  it.each(["/app", "/app/rides", "/app/rides/new"])("names %s as the address to come back to", async (path) => {
    const { sent } = await open(
      { "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) },
      { path },
    );

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(sent).toEqual([{ key: "POST /v1/auth/sign-in/social", body: { return_to: path, stay_signed_in: false } }]);
    expect(sessionStorage.getItem(returnKey)).toBeNull();
  });

  // The server takes a path and no query. The query of the address, such as
  // the ride to change, stays in this tab until the browser is back.
  it("names the path only, and keeps the query in this tab", async () => {
    const { sent, navigate } = await open(
      { "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) },
      { path: "/app/rides/edit", search: `?id=${rideId}` },
    );

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(sent).toEqual([{ key: "POST /v1/auth/sign-in/social", body: { return_to: "/app/rides/edit", stay_signed_in: false } }]);
    expect(sessionStorage.getItem(returnKey)).toBe(`/app/rides/edit?id=${rideId}`);
    expect(navigate).toHaveBeenCalledWith(googleUrl);
  });

  it("names the address once a screen reports that the session is gone, too", async () => {
    const { sent, session } = await open(
      { "GET /v1/session": signedInAnswer, "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) },
      { path: "/app/rides/edit", search: `?id=${rideId}` },
    );
    session.expired();

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(sent).toEqual([{ key: "POST /v1/auth/sign-in/social", body: { return_to: "/app/rides/edit", stay_signed_in: false } }]);
    expect(sessionStorage.getItem(returnKey)).toBe(`/app/rides/edit?id=${rideId}`);
  });

  it("signs in all the same when the browser refuses to remember anything", async () => {
    const { sent, navigate } = await open(
      { "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) },
      { path: "/app/rides/edit", search: `?id=${rideId}`, storage: refusingStorage },
    );

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(sent).toEqual([{ key: "POST /v1/auth/sign-in/social", body: { return_to: "/app/rides/edit", stay_signed_in: false } }]);
    expect(navigate).toHaveBeenCalledWith(googleUrl);
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("goes nowhere but https", async () => {
    const { navigate } = await open({
      "GET /v1/session": signedOut,
      "POST /v1/auth/sign-in/social": () => Response.json({ url: "javascript:alert(1)", redirect: true }),
    });

    document.querySelector<HTMLButtonElement>("main button")?.click();
    await settle();

    expect(navigate).not.toHaveBeenCalled();
    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Aanmelden is niet gelukt. Probeer het opnieuw.");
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

    expect(document.querySelector(".toast[role=alert]")?.className).toBe("toast toast--error toast--stays toast--shown");
    expect(document.querySelector("main")?.textContent).toContain("Aangemeld blijven");
    expect(document.querySelector("main button")).toBe(start);
    expect(start?.disabled).toBe(false);

    document.querySelector<HTMLButtonElement>(".toast .button--close")?.click();
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("says so plainly when the Google account may not get in, and forgets the code in the address", async () => {
    const { address } = await open({ "GET /v1/session": signedOut }, { search: "?error=account_not_allowed&error_description=x" });

    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe(
      "Dit Google-account heeft geen toegang tot Turfer.",
    );
    // The page itself still offers the switch and the button.
    expect(document.querySelector("main")?.textContent).toContain("Aangemeld blijven");
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
    expect(address.search).toBe("");
  });

  it("names any other failure on the way back as a sign-in that did not work", async () => {
    await open({ "GET /v1/session": signedOut }, { search: "?error=state_mismatch" });

    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Aanmelden is niet gelukt. Probeer het opnieuw.");
  });

  it("says so once: not again on the next screen", async () => {
    const { session } = await open({ "GET /v1/session": signedOut }, { search: "?error=account_not_allowed" });
    document.querySelector<HTMLButtonElement>(".toast .button--close")?.click();

    await show(session);

    expect(document.querySelector(".toast")).toBeNull();
  });

  // The refusal is still to be told once Turfer answers again.
  it("keeps the refusal for the sign-in screen while Turfer cannot be reached", async () => {
    let reachable = false;
    const { session } = await open(
      { "GET /v1/session": () => (reachable ? signedOut() : Response.json({ code: "internal_error" }, { status: 500 })) },
      { search: "?error=account_not_allowed" },
    );
    expect(document.querySelector(".toast")).toBeNull();
    reachable = true;

    await show(session);

    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Dit Google-account heeft geen toegang tot Turfer.");
  });

  it("takes only the code of sign-in out of the address, and leaves the rest of the query", async () => {
    const { address } = await open(
      { "GET /v1/session": signedOut },
      { path: "/app/rides/edit", search: `?id=${rideId}&error=state_mismatch&error_description=x` },
    );

    expect(address.search).toBe(`?id=${rideId}`);
    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Aanmelden is niet gelukt. Probeer het opnieuw.");
  });

  it("leaves an address without a code as it is", async () => {
    const { address, queries } = await open({ "GET /v1/session": signedOut }, { path: "/app/rides/new", search: `?return=${rideId}` });

    expect(address.search).toBe(`?return=${rideId}`);
    expect(queries).toEqual([]);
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

// The server sends the browser back to a path. The query that the address
// had before, the page puts back itself: once, and only at the same path, so
// it can never lead anywhere but the screen that is already on show.
// Beslissingen 2026-12-31: whoever has no account yet registers with Google
// on sign-in, under the sign-in itself and folded, with the two yes of step
// 4.1: 13 years or older, and the terms. The server makes a new account only
// with both, which travel in the encrypted state of the start
// (apps/server/src/auth/auth.ts); a plain sign-in never carries them, so that
// signing in never makes an account (tests/database/sign-in.test.ts).
describe("registering with Google, on sign-in", () => {
  const started = () => Response.json({ url: googleUrl, redirect: true });
  const part = () => document.querySelector<HTMLFormElement>("main .page-below form");
  const opener = () => document.querySelector<HTMLButtonElement>("main .page-action .disclosure-button");
  const boxes = () => [...(part()?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])];
  const register = () => part()?.querySelector<HTMLButtonElement>("button[type=submit]");
  // As someone does it: open the part first.
  const opened = () => {
    opener()?.click();
    return boxes();
  };

  // Beside the sign-in, so that the page still fits a phone turned
  // sideways (e2e/layout.spec.ts): a line of its own did not.
  it("stands beside the sign-in, closed, and opens a part under it with two boxes to tick, empty, and its own button", async () => {
    await open({ "GET /v1/session": signedOut });

    expect([...document.querySelectorAll(".page-action .button-row > *")].map((each) => each.textContent)).toEqual(["Aanmelden met Google", "Nog geen account?"]);
    expect(opener()?.getAttribute("aria-expanded")).toBe("false");
    expect(opener()?.getAttribute("aria-controls")).toBe(part()?.id);
    expect(part()?.hidden).toBe(true);

    expect(opened().map((box) => [document.querySelector(`label[for="${box.id}"]`)?.textContent, box.checked, box.getAttribute("role")])).toEqual([
      ["Ik ben 13 jaar of ouder.", false, null],
      ["Ik ga akkoord met de gebruiksvoorwaarden.", false, null],
    ]);
    expect(part()?.hidden).toBe(false);
    expect(part()?.getAttribute("aria-label")).toBe("Registreren met Google");
    expect(register()?.textContent).toBe("Registreren met Google");
    expect(register()?.className).toBe("button button--secondary");
  });

  it.each([
    ["on", true],
    ["off", false],
  ])("starts the sign-in with both yes and the switch, %s, and follows it to Google", async (_, on) => {
    const { sent, navigate } = await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": started });
    if (on) document.querySelector<HTMLInputElement>("main .toggle input")?.click();
    for (const box of opened()) box.click();

    register()?.click();
    await settle();

    expect(sent).toEqual([
      { key: "POST /v1/auth/sign-in/social", body: { return_to: "/app/rides", stay_signed_in: on, accepted_terms: true, at_least_13: true } },
    ]);
    expect(navigate).toHaveBeenCalledWith(googleUrl);
  });

  it("tells the other tabs that it signs in, before it asks the server", async () => {
    const { calls } = await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": started });
    expect(calls.map((call) => call.method)).not.toContain("TOLD");
    for (const box of opened()) box.click();

    register()?.click();
    await settle();

    // Both, once each, before the order counts: without the first, its
    // index would be -1 and come first all the same (CodeRabbit on
    // turfer#114).
    const order = calls.map((call) => `${call.method} ${call.url}`);
    expect(order.filter((call) => call.startsWith("TOLD"))).toHaveLength(1);
    expect(order.filter((call) => call === "POST /v1/auth/sign-in/social")).toHaveLength(1);
    expect(order.indexOf("TOLD the other tabs")).toBeLessThan(order.indexOf("POST /v1/auth/sign-in/social"));
  });

  // Both starts go to Google with a state cookie of the same name: a second
  // one while the first is on its way would lay its cookie over the first
  // one's, and the browser would follow whichever answer came last, perhaps
  // without the yes just given (CodeRabbit on turfer#114). One at a time.
  it.each([
    ["sign-in, then registering", ["main", "register"]],
    ["registering, then sign-in", ["register", "main"]],
  ])("starts one at a time: %s sends once", async (_, order) => {
    let answer: (response: Response) => void = () => undefined;
    const { sent, navigate } = await open({
      "GET /v1/session": signedOut,
      "POST /v1/auth/sign-in/social": () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    for (const box of opened()) box.click();
    const main = document.querySelector<HTMLButtonElement>("main .page-action .button--primary");

    for (const which of order) (which === "main" ? main : register())?.click();
    await settle();

    expect(sent).toHaveLength(1);
    expect([main?.disabled, register()?.disabled]).toEqual([true, true]);
    answer(started());
    await settle();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  // After a start the browser goes to Google; Back may bring the page back
  // as it was, with both buttons off.
  it("has both buttons ready again when the browser brings the page back with Back", async () => {
    const { navigate } = await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": started });
    for (const box of opened()) box.click();
    const main = document.querySelector<HTMLButtonElement>("main .page-action .button--primary");
    register()?.click();
    await settle();
    expect(navigate).toHaveBeenCalledWith(googleUrl);
    expect([main?.disabled, register()?.disabled]).toEqual([true, true]);

    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));

    expect([main?.disabled, register()?.disabled]).toEqual([false, false]);
    expect([main?.hasAttribute("aria-busy"), register()?.hasAttribute("aria-busy")]).toEqual([false, false]);
  });

  it("has both buttons ready again when a start fails", async () => {
    await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": () => Response.json({ code: "unavailable" }, { status: 503 }) });
    for (const box of opened()) box.click();
    const main = document.querySelector<HTMLButtonElement>("main .page-action .button--primary");

    register()?.click();
    await settle();

    expect([main?.disabled, register()?.disabled]).toEqual([false, false]);
    expect([main?.hasAttribute("aria-busy"), register()?.hasAttribute("aria-busy")]).toEqual([false, false]);
  });

  // The yes is given on purpose: never with the plain sign-in, also when the
  // boxes are ticked.
  it("never sends the yes with the plain sign-in", async () => {
    const { sent } = await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": started });
    for (const box of opened()) box.click();

    document.querySelector<HTMLButtonElement>("main .page-action button")?.click();
    await settle();

    expect(sent).toEqual([{ key: "POST /v1/auth/sign-in/social", body: { return_to: "/app/rides", stay_signed_in: false } }]);
  });

  it.each([
    ["neither", [false, false]],
    ["only the terms", [false, true]],
    ["only the age", [true, false]],
  ])("sends nothing with %s ticked, says which is missing, and puts the keyboard there", async (_, ticked) => {
    const { sent } = await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": started });
    opened().forEach((box, index) => {
      if (ticked[index]) box.click();
    });

    register()?.click();
    await settle();

    expect(sent).toEqual([]);
    expect(boxes().map((box) => box.getAttribute("aria-invalid"))).toEqual(ticked.map((yes) => (yes ? null : "true")));
    expect(part()?.querySelector("[role=alert]")?.textContent).toBe("Vink allebei aan om te registreren.");
    expect(document.activeElement).toBe(boxes()[ticked.indexOf(false)]);
  });

  it("forgets what was missing once it is ticked, and then sends", async () => {
    const { sent } = await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": started });
    opener()?.click();
    register()?.click();
    for (const box of boxes()) box.click();

    expect(boxes().map((box) => box.getAttribute("aria-invalid"))).toEqual([null, null]);
    register()?.click();
    await settle();

    expect(sent).toHaveLength(1);
    expect(part()?.querySelector("[role=alert]")?.textContent).toBe("");
  });

  it("keeps the page as it was when the start fails, with its button ready again", async () => {
    await open({ "GET /v1/session": signedOut, "POST /v1/auth/sign-in/social": () => Response.json({ code: "unavailable" }, { status: 503 }) });
    for (const box of opened()) box.click();
    const button = register();

    button?.click();
    await settle();

    expect(document.querySelector("[role=alert].toast")?.textContent).toBe("Aanmelden is niet gelukt. Probeer het opnieuw.");
    expect(button?.disabled).toBe(false);
    expect(boxes().map((box) => box.checked)).toEqual([true, true]);
  });

  // Back from Google without both yes, for an account that does not exist
  // yet: the server makes nothing and says terms_not_accepted. The page
  // says so plainly and opens the part to register.
  it("says that the account still needs both yes, opens the part to register, and forgets the code in the address", async () => {
    const { address } = await open({ "GET /v1/session": signedOut }, { search: "?error=terms_not_accepted" });

    expect(document.querySelector("[role=alert].toast")?.textContent).toBe(
      "Je hebt nog geen account bij Turfer. Vink onder ‘Nog geen account?’ allebei aan en registreer met Google.",
    );
    expect(opener()?.getAttribute("aria-expanded")).toBe("true");
    expect(part()?.hidden).toBe(false);
    expect(address.search).toBe("");
  });

  it("stays folded after any other failure on the way back", async () => {
    await open({ "GET /v1/session": signedOut }, { search: "?error=account_not_allowed" });

    expect(opener()?.getAttribute("aria-expanded")).toBe("false");
    expect(part()?.hidden).toBe(true);
  });
});

describe("the query of the address, back from signing in", () => {
  const kept = `/app/rides/edit?id=${rideId}`;

  it("is put back at the same address", async () => {
    sessionStorage.setItem(returnKey, kept);

    const { address } = await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides/edit" });

    expect(address.search).toBe(`?id=${rideId}`);
    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
  });

  it("is put back once: the next visit to the address has none", async () => {
    sessionStorage.setItem(returnKey, kept);
    await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides/edit" });

    expect(sessionStorage.getItem(returnKey)).toBeNull();
    const { address, queries } = await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides/edit" });
    expect(address.search).toBe("");
    expect(queries).toEqual([]);
  });

  it("is put back after a refusal as well, in place of the code", async () => {
    sessionStorage.setItem(returnKey, kept);

    const { address } = await open(
      { "GET /v1/session": signedOut },
      { path: "/app/rides/edit", search: "?error=account_not_allowed&error_description=account_not_allowed" },
    );

    expect(address.search).toBe(`?id=${rideId}`);
    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Dit Google-account heeft geen toegang tot Turfer.");
  });

  it("is forgotten at any other address", async () => {
    sessionStorage.setItem(returnKey, kept);

    const { address, queries } = await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides" });

    expect(address.search).toBe("");
    expect(queries).toEqual([]);
    expect(sessionStorage.getItem(returnKey)).toBeNull();
  });

  it("gives way to the query the address has", async () => {
    sessionStorage.setItem(returnKey, kept);
    const other = "0190c8a0-0000-7000-8000-000000000102";

    const { address } = await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides/edit", search: `?id=${other}` });

    expect(address.search).toBe(`?id=${other}`);
    expect(sessionStorage.getItem(returnKey)).toBeNull();
  });

  // Whatever stands in the storage of the tab, the page only ever sets a
  // query on the address it is at.
  it.each([
    ["another site", "//elsewhere.example/app/rides/edit?id=1"],
    ["another site, in full", "https://elsewhere.example/app/rides/edit?id=1"],
    ["a script", "javascript:alert(1)//app/rides/edit?id=1"],
    ["no query", "/app/rides/edit"],
    ["an empty query", "/app/rides/edit?"],
    ["nothing", ""],
  ])("puts nothing back for %s", async (_name, stored) => {
    sessionStorage.setItem(returnKey, stored);

    const { address, queries } = await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides/edit" });

    expect(address.search).toBe("");
    expect(queries).toEqual([]);
    expect(sessionStorage.getItem(returnKey)).toBeNull();
  });

  it("is written as a query, whatever was kept", async () => {
    sessionStorage.setItem(returnKey, "/app/rides/edit?id=1#//elsewhere.example");

    const { queries } = await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides/edit" });

    expect(queries).toEqual(["?id=1%23%2F%2Felsewhere.example"]);
  });

  it("stays away without a word when the browser refuses to remember anything", async () => {
    const { address } = await open({ "GET /v1/session": signedInAnswer }, { path: "/app/rides/edit", storage: refusingStorage });

    expect(address.search).toBe("");
    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
    expect(document.querySelector(".toast")).toBeNull();
  });
});

describe("the page of the app, signed in", () => {
  // The buttons in the menu of the header: sign out.
  const headerButtons = () => [...document.querySelectorAll<HTMLButtonElement>("header .menu__panel button")];

  // Sign out has its fixed place in the menu of the header, so the one main
  // action of a screen stays free for the screen itself.
  it("shows the screen and offers to sign out, in the menu of the header", async () => {
    await open({ "GET /v1/session": signedInAnswer });

    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
    expect(headerButtons().map((button) => button.textContent)).toEqual(["Afmelden"]);
    expect(document.querySelectorAll("main button")).toHaveLength(0);
  });

  // One step less to sign in (Beslissingen 2026-12-31): the way to the rides
  // stands in the header of every screen, without a name.
  it("offers the way to the rides in the header, beside the menu", async () => {
    await open({ "GET /v1/session": signedInAnswer });
    const wayIn = document.querySelector<HTMLAnchorElement>("header .account-link");

    expect(wayIn?.textContent).toBe("Mijn ritten");
    expect(wayIn?.getAttribute("href")).toBe("/app/rides");
    expect(wayIn?.querySelector(".line-icon--person")).not.toBeNull();
  });

  // Step 3.5a: signing out ends on the home page, which says so. The page
  // only leaves a note for it in this tab: nothing goes in the address.
  it("signs out, and leaves for the home page with a note that it did", async () => {
    const { calls, navigate } = await open({
      "GET /v1/session": signedInAnswer,
      "POST /v1/auth/sign-out": () => Response.json({ success: true }),
    });

    headerButtons()[0]?.click();
    await settle();

    expect(calls).toContainEqual({ url: "/v1/auth/sign-out", method: "POST" });
    expect(navigate.mock.calls).toEqual([["/"]]);
    expect(sessionStorage.getItem(signedOutKey)).not.toBeNull();
    // The message is for the home page. Until the browser is there, sign out
    // stays busy, so that nobody asks twice.
    expect(document.querySelector(".toast")).toBeNull();
    expect(headerButtons().map((button) => [button.textContent, button.disabled])).toEqual([["Afmelden", true]]);
  });

  it("leaves for the home page all the same when the browser refuses to remember anything", async () => {
    const { navigate } = await open(
      { "GET /v1/session": signedInAnswer, "POST /v1/auth/sign-out": () => Response.json({ success: true }) },
      { storage: refusingStorage },
    );

    headerButtons()[0]?.click();
    await settle();

    expect(navigate.mock.calls).toEqual([["/"]]);
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("forgets the query it kept for signing in", async () => {
    await open({ "GET /v1/session": signedInAnswer, "POST /v1/auth/sign-out": () => Response.json({ success: true }) });
    sessionStorage.setItem(returnKey, `/app/rides/edit?id=${rideId}`);

    headerButtons()[0]?.click();
    await settle();

    expect(sessionStorage.getItem(returnKey)).toBeNull();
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
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
    await show(session);
    expect(asked()).toBe(2);
  });

  // Sign-in takes the place of the screen at the same address, so no other
  // screen comes: the router hears that the screen on show is left, and what
  // that screen still awaits, such as a wipe on its way, says and draws
  // nothing over sign-in (api/client.md, part 6).
  it("tells the router that the screen is left once the session is gone", async () => {
    const { session, leave } = await open({ "GET /v1/session": signedInAnswer });
    expect(leave).not.toHaveBeenCalled();

    session.expired();

    expect(leave).toHaveBeenCalledOnce();
  });

  // A message that offered to undo something belongs to the screen of
  // someone who was signed in: the sign-in screen does not keep it.
  it("takes away the message of the screen when the session is gone", async () => {
    const { session } = await open({ "GET /v1/session": signedInAnswer });
    showToast({ text: "Rit gewist.", action: { label: "Ongedaan maken", onClick: () => undefined }, close: "Sluiten" });

    session.expired();

    expect(document.querySelector(".toast")).toBeNull();
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
  });

  it("says so when signing out did not work, and offers it again", async () => {
    const { navigate } = await open({
      "GET /v1/session": signedInAnswer,
      "POST /v1/auth/sign-out": () => Response.json({ code: "unavailable" }, { status: 503 }),
    });

    headerButtons()[0]?.click();
    await settle();

    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Turfer is nu niet bereikbaar. Probeer het later.");
    expect(headerButtons().map((button) => [button.textContent, button.disabled])).toEqual([["Afmelden", false]]);
    // Still signed in, so still on this screen, and the home page has nothing to say.
    expect(navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(signedOutKey)).toBeNull();
  });
});

// The question who is signed in may be answered after the visitor went to
// another screen. Whatever the answer, it draws nothing over that screen.
describe("a session question answered late", () => {
  const later = () => Promise.withResolvers<void>();

  it.each([
    ["fails", () => Response.json({ code: "internal_error" }, { status: 500 })],
    ["has nobody signed in", signedOut],
    ["has someone signed in", signedInAnswer],
  ])("draws nothing over another screen when it %s", async (_name, answer) => {
    const { fetch } = server({ "GET /v1/session": answer, "GET /v1/me": () => Response.json({ locale: "nl", theme: "system", share_dashboard: false, version: 1 }) });
    const gate = later();
    const slow: typeof globalThis.fetch = async (input, init) => {
      await gate.promise;
      return fetch(input, init);
    };
    const session = createSession(t, { fetch: slow, account: createClient(slow), navigate: vi.fn(), path: () => "/app/rides", search: () => "", setSearch: vi.fn(), storage: () => sessionStorage, signingIn: vi.fn(), leave: vi.fn() });
    let onShow = true;
    const screen = vi.fn();

    const opening = session.open(() => onShow, screen);
    // The visitor went on, and another screen fills the page.
    onShow = false;
    renderPage(t, { title: { text: "Een ander scherm" } });
    gate.resolve();
    await opening;

    expect(document.querySelector("h1")?.textContent).toBe("Een ander scherm");
    expect(document.querySelector("main button")).toBeNull();
    expect(document.querySelector(".toast[role=alert]")).toBeNull();
    expect(screen).not.toHaveBeenCalled();
  });

  // After the session, the account is asked for its theme, while the screen
  // already loads what it shows: that answer may come after the visitor went
  // on. It then changes the theme, and draws nothing.
  it("only changes the theme when the account answers late", async () => {
    const { fetch } = server({ "GET /v1/session": signedInAnswer, "GET /v1/me": () => Response.json({ locale: "nl", theme: "dark", share_dashboard: false, version: 1 }) });
    const gate = later();
    const slow: typeof globalThis.fetch = async (input, init) => {
      if (typeof input === "string" && input.endsWith("/v1/me")) await gate.promise;
      return fetch(input, init);
    };
    const session = createSession(t, { fetch: slow, account: createClient(slow), navigate: vi.fn(), path: () => "/app/rides", search: () => "", setSearch: vi.fn(), storage: () => sessionStorage, signingIn: vi.fn(), leave: vi.fn() });
    let onShow = true;
    const screen = vi.fn();

    await session.open(() => onShow, screen);
    onShow = false;
    renderPage(t, { title: { text: "Een ander scherm" } });
    gate.resolve();
    await settle();

    expect(screen).toHaveBeenCalledOnce();
    expect(document.querySelector("h1")?.textContent).toBe("Een ander scherm");
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(document.querySelector<HTMLInputElement>("header input[name=theme]:checked")?.value).toBe("dark");
  });
});

// Signed in, a screen needs three answers before it shows what it is about:
// who is signed in, the account, and its own data. The visitor sees a page
// that waits instead of an empty one, and the screen does not wait for the
// account, so that it can ask for its data at the same time.
describe("the way into a screen", () => {
  const later = () => Promise.withResolvers<void>();

  function gated(answers: Record<string, (body: unknown) => Response>, path: string) {
    const { fetch, calls, sent } = server(answers);
    const gate = later();
    const slow: typeof globalThis.fetch = async (input, init) => {
      if (typeof input === "string" && input.endsWith(path)) await gate.promise;
      return fetch(input, init);
    };
    const session = createSession(t, { fetch: slow, account: createClient(slow), navigate: vi.fn(), path: () => "/app/rides", search: () => "", setSearch: vi.fn(), storage: () => sessionStorage, signingIn: vi.fn(), leave: vi.fn() });
    return { session, gate, calls, sent };
  }

  it("shows a page that waits while it asks who is signed in", async () => {
    const { session, gate } = gated({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("system") }, "/v1/session");

    const opening = show(session);

    expect(document.querySelector("main [role=status]")?.textContent).toBe("Laden…");
    expect(document.querySelector("h1")).toBeNull();
    // Nobody is known to be signed in yet: nothing to sign out of, and the
    // place of the way into the app is kept, unseen.
    expect(document.querySelectorAll("header .menu__panel button")).toHaveLength(0);
    expect(document.querySelector("header .account-link")?.classList.contains("account-link--kept")).toBe(true);
    gate.resolve();
    await opening;
    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
    expect(document.querySelector("header .account-link")?.textContent).toBe("Mijn ritten");
  });

  it("waits for nothing once it knows who is signed in", async () => {
    const { session } = gated({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("system") }, "/never");
    await show(session);
    document.body.replaceChildren();

    const again = show(session);

    expect(document.querySelector("[role=status]")).toBeNull();
    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
    await again;
  });

  it("draws the screen without waiting for the account, and takes its theme when it comes", async () => {
    localStorage.setItem("turfer.theme", "light");
    const { session, gate } = gated({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("dark") }, "/v1/me");

    await show(session);

    expect(document.querySelector("main")?.textContent).toContain("Het scherm van wie aangemeld is.");
    expect(checkedTheme()).toBe("light");
    gate.resolve();
    await settle();
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(checkedTheme()).toBe("dark");
  });

  // The page that waits already offers the theme. A theme picked there,
  // before anyone is known to be signed in, is newer than the account's as
  // well: it stays, and goes to the account once it is known who is there.
  it("keeps a theme chosen on the page that waits, and keeps it in the account", async () => {
    const { session, gate, sent } = gated(
      {
        "GET /v1/session": signedInAnswer,
        "GET /v1/me": account("dark", 3),
        "PUT /v1/me": (body) => Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
      },
      "/v1/session",
    );
    const opening = show(session);

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    gate.resolve();
    await opening;
    await settle();
    await settle();

    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(checkedTheme()).toBe("light");
    expect(sent).toEqual([{ key: "PUT /v1/me", body: { theme: "light", base_version: 3 } }]);
  });

  // Nobody is signed in: the choice is this browser's, as on sign-in itself.
  it("keeps a theme chosen on the page that waits in this browser when nobody is signed in", async () => {
    const { session, gate, calls } = gated({ "GET /v1/session": signedOut }, "/v1/session");
    const opening = show(session);

    document.querySelector<HTMLInputElement>("header input[value=dark]")?.click();
    gate.resolve();
    await opening;
    await settle();

    expect(localStorage.getItem("turfer.theme")).toBe("dark");
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["GET /v1/session"]);
  });

  // The session ran out while the account was still answering, as after
  // signing out in another tab: sign-in takes the place of the screen. The
  // late answer of the account then belongs to nobody, and changes nothing.
  it("lets an account that answers after the session ran out change nothing", async () => {
    localStorage.setItem("turfer.theme", "light");
    const { session, gate, sent } = gated(
      {
        "GET /v1/session": signedInAnswer,
        "GET /v1/me": account("dark", 3),
        "PUT /v1/me": () => Response.json({ locale: "nl", theme: "oled", share_dashboard: false, version: 4 }),
      },
      "/v1/me",
    );
    await show(session);

    session.expired();
    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    gate.resolve();
    await settle();
    await settle();

    expect(document.documentElement.dataset["theme"]).toBe("oled");
    expect(checkedTheme()).toBe("oled");
    expect(localStorage.getItem("turfer.theme")).toBe("oled");
    expect(sent).toEqual([]);
  });

  it("lets an account that answers after the session ran out change nothing, also when no theme was chosen", async () => {
    localStorage.setItem("turfer.theme", "light");
    const { session, gate } = gated({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("dark", 3) }, "/v1/me");
    await show(session);

    session.expired();
    gate.resolve();
    await settle();

    expect(localStorage.getItem("turfer.theme")).toBe("light");
    expect(checkedTheme()).toBe("light");
  });

  // A screen may draw a page of its own before the account answers, such as
  // not-found for a ride that is gone. Its theme choice knows nothing of the
  // session, but a theme picked there is newer than the account's all the
  // same: on whichever screen it was picked, the late answer gives way.
  it("keeps a theme chosen on any screen while the account was still answering", async () => {
    localStorage.setItem("turfer.theme", "light");
    const { session, gate } = gated({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("dark", 3) }, "/v1/me");
    await show(session);

    renderPage(t, { title: { text: "Niet gevonden" }, centred: true });
    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    gate.resolve();
    await settle();

    expect(document.documentElement.dataset["theme"]).toBe("oled");
    expect(localStorage.getItem("turfer.theme")).toBe("oled");
    expect(checkedTheme()).toBe("oled");
  });

  // A theme picked before the account answered is newer than the account's:
  // it stays, and goes to the account on the version that the account gives.
  it("keeps a theme chosen while the account was still answering, and keeps it in the account", async () => {
    const { session, gate, sent } = gated(
      {
        "GET /v1/session": signedInAnswer,
        "GET /v1/me": account("dark", 3),
        "PUT /v1/me": (body) => Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
      },
      "/v1/me",
    );
    await show(session);

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    gate.resolve();
    await settle();
    await settle();

    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(checkedTheme()).toBe("light");
    expect(sent).toEqual([{ key: "PUT /v1/me", body: { theme: "light", base_version: 3 } }]);
  });
});

// After signing out the browser is on the home page, which says so once.
// Cloudflare keeps that page, so the note is in the tab, never in the address.
// A page for anyone, as the home page and not-found (one step less to sign
// in, Beslissingen 2026-12-31, and A3 of the menu review of 3.9a): it asks
// who is there with GET /v1/session, which names no account, and never shows
// sign-in. The header then offers the way into the app that fits.
describe("a page for anyone", () => {
  const wayIn = () => document.querySelector<HTMLAnchorElement>("header .account-link");
  const menuButtons = () => [...document.querySelectorAll<HTMLButtonElement>("header .menu__panel button")].map((button) => button.textContent);

  function anyone(answers: Record<string, (body: unknown) => Response | Promise<Response>>, path = "/") {
    const { fetch, calls, sent } = server(answers);
    const gate = Promise.withResolvers<void>();
    // Who is there answers once the test lets it.
    const slow: typeof globalThis.fetch = async (input, init) => {
      if (typeof input === "string" && input.endsWith("/v1/session")) await gate.promise;
      return fetch(input, init);
    };
    const navigate = vi.fn();
    const leave = vi.fn();
    const session = createSession(t, { fetch: slow, account: createClient(fetch), navigate, path: () => path, search: () => "", setSearch: vi.fn(), storage: () => sessionStorage, signingIn: vi.fn(), leave });
    let drawn = 0;
    const page = (still: () => boolean = () => true) =>
      session.forAnyone(still, (frame) => {
        drawn += 1;
        renderPage(t, { title: { text: "Turfer", display: true }, centred: true, ...frame });
      });
    return { session, gate, calls, sent, navigate, leave, page, drawn: () => drawn };
  }

  it("is drawn at once with the place of the way in kept, and offers a visitor the link to sign in", async () => {
    const { gate, calls, page } = anyone({ "GET /v1/session": signedOut });
    const shown = page();

    expect(document.querySelector("h1")?.textContent).toBe("Turfer");
    expect(wayIn()?.classList.contains("account-link--kept")).toBe(true);
    gate.resolve();
    await shown;

    expect(wayIn()?.classList.contains("account-link--kept")).toBe(false);
    expect(wayIn()?.textContent).toBe("Aanmelden");
    expect(wayIn()?.getAttribute("href")).toBe("/app");
    expect(menuButtons()).toEqual([]);
    // Never sign-in itself, and nothing of an account.
    expect(document.querySelector("main button")).toBeNull();
    expect(calls).toEqual([{ url: "/v1/session", method: "GET" }]);
  });

  it("offers a signed-in Turfer the way to the rides, sign-out and the theme of the account", async () => {
    const { gate, calls, page } = anyone({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("dark") });
    const shown = page();
    gate.resolve();
    await shown;
    await settle();

    expect(wayIn()?.textContent).toBe("Mijn ritten");
    expect(wayIn()?.getAttribute("href")).toBe("/app/rides");
    expect(menuButtons()).toEqual(["Afmelden"]);
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(calls).toEqual([
      { url: "/v1/session", method: "GET" },
      { url: "/v1/me", method: "GET" },
    ]);
  });

  it("offers the link to sign in when Turfer cannot be reached, whose screen says so", async () => {
    const { gate, page } = anyone({ "GET /v1/session": () => Response.json({ code: "internal_error" }, { status: 500 }) });
    const shown = page();
    gate.resolve();
    await shown;

    expect(wayIn()?.classList.contains("account-link--kept")).toBe(false);
    expect(wayIn()?.textContent).toBe("Aanmelden");
    expect(document.querySelector(".toast")).toBeNull();
  });

  // The menu opened while the page asked stays open, with the keyboard on
  // the same choice, once the page is drawn with the answer (CodeRabbit on
  // #108).
  it("keeps the menu open, with the keyboard in it, once it knows who is there", async () => {
    const { gate, page } = anyone({ "GET /v1/session": signedOut });
    const shown = page();
    document.querySelector<HTMLButtonElement>("header .menu__opener")?.click();
    document.querySelector<HTMLInputElement>("header input[value=light]")?.focus();
    gate.resolve();
    await shown;

    expect(wayIn()?.classList.contains("account-link--kept")).toBe(false);
    expect(document.querySelector("header .menu__opener")?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(document.querySelector("header input[value=light]"));
  });

  it("draws nothing more once it is left before the answer comes", async () => {
    let shown = true;
    const { gate, page, drawn } = anyone({ "GET /v1/session": signedOut });
    const opening = page(() => shown);
    shown = false;
    gate.resolve();
    await opening;

    expect(drawn()).toBe(1);
    expect(wayIn()?.classList.contains("account-link--kept")).toBe(true);
  });

  it("asks nothing once it is known who is there", async () => {
    const { gate, calls, page, drawn } = anyone({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("system") });
    gate.resolve();
    await page();
    const before = drawn();
    await page();

    expect(calls.filter((call) => call.url === "/v1/session")).toHaveLength(1);
    // The second page is drawn once, at once, with what is known.
    expect(drawn()).toBe(before + 1);
    expect(wayIn()?.textContent).toBe("Mijn ritten");
  });

  it("keeps a theme chosen while it asks in the account of a signed-in Turfer, and in this browser for anyone else", async () => {
    const signedIn = anyone({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark", 3),
      "PUT /v1/me": (body) => Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
    });
    const opening = signedIn.page();
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    signedIn.gate.resolve();
    await opening;
    await settle();
    await settle();
    expect(signedIn.sent).toEqual([{ key: "PUT /v1/me", body: { theme: "light", base_version: 3 } }]);
    expect(checkedTheme()).toBe("light");

    localStorage.clear();
    const visitor = anyone({ "GET /v1/session": signedOut });
    const visiting = visitor.page();
    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    visitor.gate.resolve();
    await visiting;
    await settle();
    expect(visitor.sent).toEqual([]);
    expect(localStorage.getItem("turfer.theme")).toBe("oled");
  });

  // The home page has no screen to sign in on: once the session turns out
  // to be gone, as when keeping a theme hears it, sign-in is at the app.
  it("goes to the app to sign in again once the session is gone, outside the app", async () => {
    const { gate, session, navigate, leave, page } = anyone({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("system") });
    gate.resolve();
    await page();

    session.expired();

    expect(leave).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls).toEqual([["/app"]]);
    expect(document.querySelector("main button")).toBeNull();
  });

  // Not-found under /app is a screen address: sign-in takes its place there.
  it("shows sign-in in place once the session is gone at an address of the app", async () => {
    const { gate, session, navigate, page } = anyone({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("system") }, "/app/does-not-exist");
    gate.resolve();
    await page();

    session.expired();

    expect(navigate).not.toHaveBeenCalled();
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
  });
});

describe("the message on the home page after signing out", () => {
  const messages = () => [...document.querySelectorAll("[role=status]")].map((message) => message.textContent);

  it("says that you are signed out, as good news that goes away by itself", () => {
    sessionStorage.setItem(signedOutKey, "1");

    showSignedOutMessage(t);

    expect(messages()).toEqual(["Je bent afgemeld."]);
    expect(document.querySelector(".toast")?.className).toBe("toast toast--shown");
  });

  it("says it once: not again after a reload", () => {
    sessionStorage.setItem(signedOutKey, "1");
    showSignedOutMessage(t);
    document.body.replaceChildren();

    showSignedOutMessage(t);

    expect(sessionStorage.getItem(signedOutKey)).toBeNull();
    expect(messages()).toEqual([]);
  });

  it("says nothing to a visitor who did not sign out", () => {
    showSignedOutMessage(t);

    expect(document.querySelector(".toast")).toBeNull();
  });

  it("says nothing, and breaks nothing, when the browser refuses to remember anything", () => {
    expect(() => {
      showSignedOutMessage(t, refusingStorage);
    }).not.toThrow();
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("follows the note that signing out left", async () => {
    await open({ "GET /v1/session": signedInAnswer, "POST /v1/auth/sign-out": () => Response.json({ success: true }) });
    document.querySelector<HTMLButtonElement>("header .menu__panel button")?.click();
    await settle();
    document.body.replaceChildren();

    showSignedOutMessage(t);

    expect(messages()).toEqual(["Je bent afgemeld."]);
  });
});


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

  // One change at a time, so that each builds on the one before: a choice
  // made while another is on its way goes once that one has its answer, on
  // the version it gave back. Sent at once, it would build on the version
  // the first one already used, and the account would refuse it.
  it("sends a choice made while another is on its way only once that one has its answer, on the version it gave back", async () => {
    const answers: ((response: Response) => void)[] = [];
    const { sent } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark", 3),
      "PUT /v1/me": () => new Promise<Response>((resolve) => answers.push(resolve)),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    document.querySelector<HTMLInputElement>("header input[value=system]")?.click();
    await settle();
    await settle();
    expect(sent).toEqual([{ key: "PUT /v1/me", body: { theme: "light", base_version: 3 } }]);

    answers[0]?.(Response.json({ locale: "nl", theme: "light", share_dashboard: false, version: 4 }));
    await settle();
    await settle();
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

  // After a conflict the account was read again: its version is known from
  // then on, also when the write that follows gets no answer. The next
  // choice builds on it, and meets no conflict of its own (review of
  // CodeRabbit on turfer#103).
  it("keeps the version it read after a conflict, also when the write after it gets no answer", async () => {
    let reads = 0;
    let afterConflict = 0;
    const { sent } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": () => account("dark", reads++ === 0 ? 3 : 5)(),
      "PUT /v1/me": (body) => {
        const { theme, base_version } = body as { theme: string; base_version: number };
        if (base_version === 3) return Response.json({ code: "version_conflict" }, { status: 409 });
        if (afterConflict++ === 0) return Promise.reject(new TypeError("Failed to fetch"));
        return Response.json({ locale: "nl", theme, share_dashboard: false, version: 6 });
      },
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();
    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");

    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    await settle();
    await settle();

    expect(sent).toEqual([
      { key: "PUT /v1/me", body: { theme: "light", base_version: 3 } },
      { key: "PUT /v1/me", body: { theme: "light", base_version: 5 } },
      { key: "PUT /v1/me", body: { theme: "oled", base_version: 5 } },
    ]);
    expect(document.querySelector(".toast")).toBeNull();
  });

  // api/client.md, part 7: without an answer, or with an error of the
  // server, the account may have kept the choice all the same. That is "not
  // sure", never "not kept", which only a clear refusal earns.
  it.each([
    ["no answer at all", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an error of the server", () => Response.json({ code: "internal_error" }, { status: 502 })],
  ])("says it is not sure whether the account kept the choice after %s", async (_name, put) => {
    await open({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("dark"), "PUT /v1/me": put });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");
    expect(localStorage.getItem("turfer.theme")).toBe("light");
  });

  // After a conflict and a read of the newer version, the second write may
  // get no answer either: then the account may have kept it after all.
  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an error of the server", () => Response.json({ code: "internal_error" }, { status: 502 })],
  ])("says it is not sure when the write after a conflict gets %s", async (_name, second) => {
    let puts = 0;
    let reads = 0;
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": () => account("dark", reads++ === 0 ? 3 : 5)(),
      "PUT /v1/me": () => (puts++ === 0 ? Response.json({ code: "version_conflict" }, { status: 409 }) : second()),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");
  });

  // A read after a conflict that the server refuses, other than as nobody
  // signed in, leaves the conflict as the answer: not kept, and the session
  // goes on. Nothing was written: an error, as for every refusal and every
  // conflict (Beslissingen 2026-12-27, choice 4), no longer a warning.
  it.each([503, 429])("says the choice was not kept when the read after a conflict answers %i", async (status) => {
    let reads = 0;
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": () => (reads++ === 0 ? account("dark")() : Response.json({ code: "unavailable" }, { status })),
      "PUT /v1/me": () => Response.json({ code: "version_conflict" }, { status: 409 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Je thema is niet in je account bewaard.");
    expect(document.querySelector("[role=status]")).toBeNull();
    expect(document.querySelector("[role=alert] .button:not(.button--close)")).toBeNull();
  });

  // What an answer means comes from its code, in the one table of outcome.ts
  // (choice 3), never from its HTTP status. A page that is not one of
  // Turfer, such as a proxy that refuses with a page of its own, says
  // nothing about the write: the account may have kept it. Until 3.9b every
  // status under 500 was "not kept".
  it.each([403, 429])("says it is not sure whether the account kept the choice when a page that is not Turfer's answers %i", async (status) => {
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => new Response("<!doctype html><title>Refused</title>", { status, headers: { "content-type": "text/html" } }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");
    expect(document.querySelector(".toast[role=alert]")).toBeNull();
  });

  // A refusal of Turfer itself wrote nothing: not kept, as an error. The
  // same choice stays refused, so nothing offers it again; the theme can be
  // picked again in the header.
  it.each(["origin_not_allowed", "validation_failed"])("says plainly, as an error, that the choice was not kept when Turfer refuses it with %s", async (code) => {
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => Response.json({ code }, { status: code === "origin_not_allowed" ? 403 : 400 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Je thema is niet in je account bewaard.");
    expect(document.querySelector("[role=alert] .button:not(.button--close)")).toBeNull();
    expect(localStorage.getItem("turfer.theme")).toBe("light");
  });

  // A newer Turfer answered, with settings this page cannot read: the
  // account kept the choice. The page says once that Turfer was updated
  // (main.ts); the theme says nothing of its own, and an earlier message of
  // its own goes, as after a choice that is kept (Beslissingen 2026-12-29).
  it("says nothing of its own when a newer Turfer keeps the choice, and closes its own earlier message", async () => {
    let puts = 0;
    const { build } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () =>
        puts++ === 0
          ? Response.json({ code: "internal_error" }, { status: 502 })
          : Response.json({ theme: "oled", shape: "of a newer build" }, { headers: { [buildHeader]: newerBuild } }),
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();
    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");

    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    await settle();
    await settle();

    expect(build.outdated()).toBe(true);
    expect(document.querySelector(".toast")).toBeNull();
    expect(localStorage.getItem("turfer.theme")).toBe("oled");
  });

  // A message about the theme that a later choice makes untrue goes: once a
  // later choice is kept, the earlier "not sure" or "not kept" closes. A
  // message of anything else stays.
  it("closes its own earlier message once a later choice is kept, and never another one", async () => {
    let puts = 0;
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": (body) =>
        puts++ === 0
          ? Response.json({ code: "internal_error" }, { status: 502 })
          : Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();
    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");

    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    await settle();
    await settle();
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("leaves the message of something else alone when a later choice is kept", async () => {
    let puts = 0;
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": (body) =>
        puts++ === 0
          ? Response.json({ code: "internal_error" }, { status: 502 })
          : Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });

    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    await settle();
    await settle();
    expect(document.querySelector(".toast[role=alert]")?.textContent).toContain("Dat lukte niet.");
  });

  // An undo that failed offers it once more: that message is the only way
  // back to what the wipe took, so a message about the theme that comes
  // later waits for its turn, and shows once that one is gone.
  it("lets a later message about the choice wait while an undo that failed is on show, and shows it after", async () => {
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const again = vi.fn();
    showToast({ kind: "error", text: "Ongedaan maken lukte niet.", action: { label: "Opnieuw proberen", onClick: again }, close: "Sluiten" });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();
    expect([...document.querySelectorAll(".toast")].map((toast) => toast.textContent)).toEqual([expect.stringContaining("Ongedaan maken lukte niet.")]);

    document.querySelector<HTMLButtonElement>(".toast .button--close")?.click();
    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");
  });

  // A later message about the choice takes the place of one that waited,
  // also when it shows at once; a choice kept after that leaves none.
  it("leaves no older message about the choice behind once a later one showed and a choice after it is kept", async () => {
    let puts = 0;
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": (body) =>
        puts++ < 2
          ? Response.json({ code: "internal_error" }, { status: 502 })
          : Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
    });
    showToast({ kind: "error", text: "Ongedaan maken lukte niet.", action: { label: "Opnieuw proberen", onClick: () => undefined }, close: "Sluiten" });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();
    showToast({ kind: "success", text: "Rit bewaard", close: "Sluiten" });

    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();
    await settle();
    await settle();
    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");

    document.querySelector<HTMLInputElement>("header input[value=dark]")?.click();
    await settle();
    await settle();
    expect(document.querySelector(".toast")).toBeNull();
  });

  // The message waits only while the same signed-in session is on show:
  // once sign-in took its place, it never comes.
  it("drops a message about the choice that waited once sign-in took the place of the screen", async () => {
    const { session } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => Response.json({ code: "internal_error" }, { status: 502 }),
    });
    showToast({ kind: "error", text: "Ongedaan maken lukte niet.", action: { label: "Opnieuw proberen", onClick: () => undefined }, close: "Sluiten" });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    session.expired();
    expect(document.querySelector(".toast")).toBeNull();
  });

  // After a conflict nothing was written. When the read of the account's
  // newer version then fails, the choice was certainly not kept: an error
  // (choice 4), no longer a warning.
  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a body it cannot read", () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })],
  ])("says the choice was not kept when the read after a conflict gets %s", async (_name, reread) => {
    let reads = 0;
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": () => (reads++ === 0 ? account("dark")() : reread()),
      "PUT /v1/me": () => Response.json({ code: "version_conflict" }, { status: 409 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Je thema is niet in je account bewaard.");
    expect(document.querySelector("[role=status]")).toBeNull();
  });

  // The theme stands in the header of every screen of the session: an answer
  // that comes after going to another screen of the same session says so
  // there.
  it("says the choice may not be kept on another screen of the same session when the answer comes there", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { session } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();

    await session.open(() => true, (frame) => {
      renderPage(t, { title: { text: "Een ander scherm" }, content: [text("Nog een scherm van wie aangemeld is.")], ...frame });
    });
    await settle();
    answer(Response.json({ code: "internal_error" }, { status: 502 }));
    await settle();
    await settle();

    expect(document.querySelector("h1")?.textContent).toBe("Een ander scherm");
    expect(document.querySelector("[role=status]")?.textContent).toBe("Het is niet zeker of je thema in je account bewaard is.");
  });

  // The screen of the pick may be gone by the time the answer comes, and
  // sign-in stands: no message about it is laid over sign-in.
  it("lays no message about the choice over sign-in when the screen is gone before the answer", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { session } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();

    session.expired();
    answer(Response.json({ code: "internal_error" }, { status: 502 }));
    await settle();
    await settle();

    expect(document.querySelector(".toast")).toBeNull();
  });

  // The guard of the other tabs holds for reading the account too. A tab
  // that loads after another tab signed in takes that sign-in as its own
  // (other-tabs.ts) and may read. One where another tab signs in after it
  // loaded, before it read the account, asks nothing of the account; nor
  // does the read after a conflict once another tab signed in.
  it("asks nothing of the account when another tab signed in after this page loaded, before it read the account", async () => {
    const { calls } = await open({ "GET /v1/session": signedInAnswer, "GET /v1/me": account("dark") }, { otherTab: { signedIn: true } });

    expect(calls.filter((call) => call.url === "/v1/me")).toEqual([]);
  });

  it("reads nothing of the account after a conflict once another tab signed in", async () => {
    const otherTab = { signedIn: false };
    const { calls } = await open(
      {
        "GET /v1/session": signedInAnswer,
        "GET /v1/me": account("dark"),
        "PUT /v1/me": () => {
          otherTab.signedIn = true;
          return Response.json({ code: "version_conflict" }, { status: 409 });
        },
      },
      { otherTab },
    );

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(calls.filter((call) => call.url === "/v1/me" && call.method === "GET")).toHaveLength(1);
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
    expect(document.querySelector(".toast[role=alert]")?.textContent).toBe("Je thema is niet in je account bewaard.");
    expect(document.querySelector("[role=status]")).toBeNull();
  });

  // A session ends at its limit (a day without Stay signed in), so a theme
  // chosen after that is often the first to hear of it. The screen stays,
  // so that what is typed in a form can still be copied: a message that
  // stays says so and offers to sign in again, and the next screen shows
  // sign-in (api/client.md, part 6: never "not saved" for unauthenticated).
  it("keeps the screen when the session ended before the choice could be kept, and offers to sign in again", async () => {
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => Response.json({ code: "unauthenticated" }, { status: 401 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector("h1")?.textContent).toBe("Een scherm");
    const message = document.querySelector(".toast[role=alert]");
    expect(message?.textContent).toContain("Je sessie is afgelopen. Meld je opnieuw aan en kies je thema dan nog eens.");
    expect(localStorage.getItem("turfer.theme")).toBe("light");

    [...(message?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "Opnieuw aanmelden")?.click();
    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
  });

  it("shows sign-in on the next screen once the session ended", async () => {
    let signedInNow = true;
    const { session } = await open({
      "GET /v1/session": () => Response.json({ signed_in: signedInNow }),
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => {
        signedInNow = false;
        return Response.json({ code: "unauthenticated" }, { status: 401 });
      },
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    await show(session);
    await settle();

    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
  });

  // Every pick after that stays in this browser: one message, not one per
  // pick, and no other request that can only fail.
  it("says it once, and sends no more picks to an account it cannot reach", async () => {
    let shown = 0;
    const watch = new MutationObserver((changes) => {
      for (const change of changes) for (const node of change.addedNodes) if (node instanceof HTMLElement && node.classList.contains("toast")) shown++;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const { sent } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => Response.json({ code: "unauthenticated" }, { status: 401 }),
    });

    for (const theme of ["light", "system", "oled"]) {
      document.querySelector<HTMLInputElement>(`header input[value=${theme}]`)?.click();
      await settle();
    }
    await settle();

    watch.disconnect();
    expect(sent.filter((call) => call.key === "PUT /v1/me")).toHaveLength(1);
    expect(shown).toBe(1);
    expect(localStorage.getItem("turfer.theme")).toBe("oled");
  });

  // The session of the pick may be gone by the time the answer comes, as
  // when a screen heard first that nobody is signed in: sign-in stands then,
  // and no message is laid over it. Another screen of the same session
  // would say it (the test above with a second screen).
  it("lays no message over sign-in when the screen is gone before the answer", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { session } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();

    session.expired();
    answer(Response.json({ code: "unauthenticated" }, { status: 401 }));
    await settle();
    await settle();

    expect([...document.querySelectorAll("main button")].map((button) => button.textContent)).toEqual(signInButtons);
    expect(document.querySelector(".toast")).toBeNull();
  });

  // Another tab signed in: this tab no longer knows whose page it is, and
  // must not change the theme of whoever is signed in now.
  it("sends a pick nowhere once another tab signed in", async () => {
    const otherTab = { signedIn: false };
    const { sent } = await open(
      {
        "GET /v1/session": signedInAnswer,
        "GET /v1/me": account("dark"),
        "PUT /v1/me": (body) => Response.json({ locale: "nl", theme: (body as { theme: string }).theme, share_dashboard: false, version: 4 }),
      },
      { otherTab },
    );
    otherTab.signedIn = true;

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(sent.filter((call) => call.key === "PUT /v1/me")).toEqual([]);
  });

  // As main.ts makes it: the account is read and kept through the client of
  // the app, whose fetch goes through the guard of the other tabs and notes
  // the build that answers, as every client of /v1 does.
  it("reads and keeps the account through the client of the app, and leaves a screen as the router does", () => {
    const tabs = { signingIn: vi.fn() };
    const client = { me: vi.fn(), putMe: vi.fn() };

    // And the screen on show is left as the router says, which main.ts
    // hands in.
    const leave = vi.fn();
    const deps = browserDeps(tabs, client, leave);
    expect(deps.account).toBe(client);
    expect(deps.signingIn).toBe(tabs.signingIn);
    expect(deps.leave).toBe(leave);
  });

  // Its own fetch asks only who is signed in, and signs in and out: the
  // data of the account go through the client alone.
  it("asks nothing of the account with a fetch of its own", async () => {
    let reads = 0;
    const { ownCalls, calls } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": () => account("dark", reads++ === 0 ? 3 : 5)(),
      "PUT /v1/me": (body) =>
        (body as { base_version: number }).base_version === 3
          ? Response.json({ code: "version_conflict" }, { status: 409 })
          : Response.json({ locale: "nl", theme: "light", share_dashboard: false, version: 6 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["GET /v1/session", "GET /v1/me", "PUT /v1/me", "GET /v1/me", "PUT /v1/me"]);
    expect(ownCalls).toEqual(["/v1/session"]);
  });

  // A choice on its way is a write of the client: a new load of the page for
  // a newer build waits until it has its answer (build.ts).
  it("is a write of the client while it is on its way", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { client } = await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": account("dark"),
      "PUT /v1/me": () => new Promise<Response>((resolve) => (answer = resolve)),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    expect(client.writing()).toBe(true);

    answer(Response.json({ locale: "nl", theme: "light", share_dashboard: false, version: 4 }));
    await settle();
    await settle();
    expect(client.writing()).toBe(false);
  });

  // The session can end between a conflict and the read of the account's
  // newer version, too.
  it("says the session ended when it ends between a conflict and the read that follows it", async () => {
    let reads = 0;
    await open({
      "GET /v1/session": signedInAnswer,
      "GET /v1/me": () => (reads++ === 0 ? account("dark")() : Response.json({ code: "unauthenticated" }, { status: 401 })),
      "PUT /v1/me": () => Response.json({ code: "version_conflict" }, { status: 409 }),
    });

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await settle();
    await settle();

    expect(document.querySelector(".toast[role=alert]")?.textContent).toContain("Je sessie is afgelopen. Meld je opnieuw aan en kies je thema dan nog eens.");
    expect(document.querySelector("[role=status]")).toBeNull();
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

  // Without the account's version there is nothing to build on: the choice
  // is this browser's, as it was before the account could be read.
  it("keeps a choice in this browser alone when the account cannot be read", async () => {
    const { sent } = await open({ "GET /v1/session": signedInAnswer, "GET /v1/me": () => Response.json({ code: "internal_error" }, { status: 500 }) });

    document.querySelector<HTMLInputElement>("header input[value=dark]")?.click();
    await settle();

    expect(localStorage.getItem("turfer.theme")).toBe("dark");
    expect(sent).toEqual([]);
    expect(document.querySelector("[role=status]")).toBeNull();
  });
});

// What the page before a new load said on its way to this screen, such as
// "Rit bewaard" (main.ts): said on the first screen that opens with a
// session, before it draws, never over sign-in (CodeRabbit on the repair).
describe("a first screen", () => {
  const sessionWith = (answer: () => Response) => {
    const { fetch } = server({ "GET /v1/session": answer, "GET /v1/me": account("dark") });
    return createSession(t, {
      fetch,
      account: createClient(fetch),
      navigate: vi.fn(),
      signingIn: vi.fn(),
      leave: vi.fn(),
      path: () => "/app/rides",
      search: () => "",
      setSearch: vi.fn(),
      storage: () => sessionStorage,
    });
  };

  it("hears it opens with a session, once", async () => {
    const heard: string[] = [];
    const session = onFirstScreen(sessionWith(signedInAnswer), () => void heard.push("first"));
    await session.open(() => true, () => void heard.push("screen"));
    await session.open(() => true, () => void heard.push("screen"));

    expect(heard).toEqual(["first", "screen", "screen"]);
  });

  it("hears nothing when the page shows sign-in", async () => {
    const heard: string[] = [];
    const session = onFirstScreen(sessionWith(signedOut), () => void heard.push("first"));
    await session.open(() => true, () => void heard.push("screen"));

    expect(heard).toEqual([]);
    expect(document.body.textContent).toContain("Aanmelden");
  });
});
