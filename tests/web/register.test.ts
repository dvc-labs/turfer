// @vitest-environment happy-dom
// Registering, at /app/register (Beslissingen 2027-01-01): for a visitor the
// form with an e-mail address, a password that can be shown, the language of
// the mails and the two yes, and then the one answer the server gives for
// every address; registering with Google from the same screen; a signed-in
// Turfer goes on to the rides. The server is played by a stand-in for fetch;
// e2e/register.spec.ts opens the screen in the browsers.
import { createTranslator } from "@turfer/i18n";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import { watchBuild } from "../../apps/web/src/build.ts";
import { createSession } from "../../apps/web/src/sign-in.ts";

const { t } = createTranslator("nl");

// The build of the page, and that of a newer Turfer.
const ownBuild = "0190c8a0-0000-4000-8000-0000000000aa";
const newerBuild = "0190c8a0-0000-4000-8000-0000000000ff";
const googleUrl = "https://provider.example/authorize?client_id=invented";
const confirmAddress = () => Response.json({ next: "confirm_address" });

function server(answers: Record<string, (body: unknown) => Response | Promise<Response>>) {
  const calls: { url: string; method: string }[] = [];
  const sent: { key: string; body: unknown }[] = [];
  // The signal of each request, if it had one.
  const signals: { key: string; signal: AbortSignal | undefined }[] = [];
  // The same request again, where a redirect sends it.
  let again: (path: string, init?: RequestInit) => Promise<Response> = () => Promise.reject(new Error("not yet"));
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const address = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const request = new Request(new URL(address, "http://127.0.0.1"), init);
    const key = `${request.method} ${new URL(request.url).pathname}`;
    calls.push({ url: new URL(request.url).pathname, method: request.method });
    const text = await request.text();
    const body: unknown = text === "" ? undefined : JSON.parse(text);
    if (body !== undefined) sent.push({ key, body });
    const answer = answers[key];
    const answered = answer ? answer(body) : Response.json({ code: "not_found" }, { status: 404 });
    // As a browser: a 307 or a 308 is followed with the same request, body
    // and all, unless the request follows none; then its fetch fails.
    const followed = Promise.resolve(answered).then((response) => {
      if (response.status !== 307 && response.status !== 308) return response;
      if (request.redirect === "error") throw new TypeError("Failed to fetch");
      return again(new URL(response.headers.get("location") ?? "", request.url).pathname, init);
    });
    // As a browser: a request stopped before its answer came gets none, and
    // its fetch fails.
    const signal = init?.signal ?? undefined;
    signals.push({ key, signal });
    if (!signal) return followed;
    return new Promise<Response>((resolve, reject) => {
      const stop = () => reject(new DOMException("The operation was aborted.", "AbortError"));
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      void followed.then(resolve, reject);
    });
  });
  again = (path, init) => fetch(path, init);
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls, sent, signals };
}

interface At {
  search?: string;
  languages?: readonly string[];
  still?: () => boolean;
}

// A screen of the router: the one on show until another takes its place.
function visit() {
  let shown = true;
  return { still: () => shown, leave: () => void (shown = false) };
}

async function open(answers: Record<string, (body: unknown) => Response | Promise<Response>>, { search = "", languages = ["nl-BE", "nl"], still = () => true }: At = {}) {
  const { fetch, calls, sent, signals } = server({ "GET /v1/session": () => Response.json({ signed_in: false }), ...answers });
  const build = watchBuild({ own: () => ownBuild });
  const client = createClient(build.checked(fetch), build.outdated);
  const navigate = vi.fn();
  const signingIn = vi.fn(() => void calls.push({ url: "the other tabs", method: "TOLD" }));
  const signedIn = vi.fn();
  const address = { path: "/app/register", search };
  const session = createSession(t, {
    fetch,
    account: client,
    navigate,
    signingIn,
    leave: vi.fn(),
    path: () => address.path,
    search: () => address.search,
    setSearch: (query) => {
      address.search = query;
    },
    storage: () => sessionStorage,
    languages: () => languages,
  });
  await session.register(still, signedIn);
  await settle();
  return { calls, sent, signals, navigate, signingIn, signedIn, address, session };
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// A full collection of what nothing holds any more, as a browser makes one
// sooner or later.
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;
async function collected() {
  for (let round = 0; round < 4; round++) {
    await settle();
    collect();
  }
}

const input = (name: string) => {
  const found = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!found) throw new Error(`no field ${name}`);
  return found;
};
const buttonNamed = (label: string) => {
  const found = [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
  if (!found) throw new Error(`no button ${label}`);
  return found;
};
const type = (name: string, value: string) => {
  input(name).value = value;
  input(name).dispatchEvent(new Event("input", { bubbles: true }));
};
const tick = (name: string) => input(name).click();
const errorOf = (name: string) => {
  const described = (input(name).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
  return described.map((id) => document.getElementById(id)?.textContent ?? "").find((text) => text !== "" && text !== t("register.passwordHint")) ?? null;
};
const formError = () => document.querySelector(".form__error")?.textContent ?? "";

// A registration as a visitor fills it in.
function fillIn({ email = "invented.person@example.com", password = "a sentence of my own", boxes = true } = {}) {
  type("email", email);
  type("password", password);
  if (boxes) {
    tick("at-least-13");
    tick("accepted-terms");
  }
}

const register = () => buttonNamed(t("register.submit")).click();

beforeEach(() => {
  document.body.replaceChildren();
  sessionStorage.clear();
  localStorage.clear();
});

describe("registering", () => {
  it("shows a visitor the form: address, password with Toon, the language of the mails, two boxes, Registreren first and Google beside it", async () => {
    await open({});

    expect(document.title).toBe(t("register.title"));
    expect(document.querySelector("h1")?.textContent).toBe(t("register.heading"));
    expect([input("email").type, input("email").autocomplete]).toEqual(["email", "email"]);
    expect([input("password").type, input("password").autocomplete]).toEqual(["password", "new-password"]);
    expect(buttonNamed(t("register.show")).getAttribute("aria-controls")).toBe(input("password").id);
    expect([...document.querySelectorAll('input[name="locale"]')].map((choice) => (choice as HTMLInputElement).value)).toEqual(["nl", "fr", "de", "en"]);
    const languages = [...document.querySelectorAll("fieldset")].find((group) => group.querySelector('input[name="locale"]'));
    expect(languages?.querySelector("legend")?.textContent).toBe(t("register.language"));
    // Each language in its own words, as a visitor who reads it looks for it.
    for (const name of ["Nederlands", "Français", "Deutsch", "English"]) expect(languages?.textContent).toContain(name);
    expect([input("at-least-13").checked, input("accepted-terms").checked]).toEqual([false, false]);
    const row = [...document.querySelectorAll(".page-action button")].map((button) => button.textContent);
    expect(row).toEqual([t("register.submit"), t("register.google")]);
    expect(buttonNamed(t("register.submit")).className).toContain("button--primary");
    expect(buttonNamed(t("register.google")).className).toContain("button--secondary");
    // The header offers the way to sign in.
    expect(document.querySelector(".page-header .account-link")?.getAttribute("href")).toBe("/app");
  });

  it("sends a signed-in Turfer on, in place of the address, and draws no form", async () => {
    const { signedIn } = await open({ "GET /v1/session": () => Response.json({ signed_in: true }) });
    expect(signedIn).toHaveBeenCalledTimes(1);
    expect(document.querySelector('input[name="password"]')).toBeNull();
  });

  it("draws nothing once the visitor went on before Turfer said who is there", async () => {
    const answer = Promise.withResolvers<Response>();
    const screen = visit();
    const opening = open({ "GET /v1/session": () => answer.promise }, { still: screen.still });
    await settle();
    screen.leave();
    document.body.replaceChildren();
    answer.resolve(Response.json({ signed_in: false }));
    const { signedIn } = await opening;
    expect(document.querySelector('input[name="email"]')).toBeNull();
    expect(signedIn).not.toHaveBeenCalled();
  });

  it("shows the form all the same when Turfer cannot be reached, and says so once it is sent", async () => {
    await open({ "GET /v1/session": () => Promise.reject(new TypeError("Failed to fetch")), "POST /v1/auth/sign-up/email": () => Promise.reject(new TypeError("Failed to fetch")) });
    expect(document.querySelector('input[name="email"]')).not.toBeNull();
    fillIn();
    register();
    await settle();
    await settle();
    expect(formError()).toBe(t("register.unsure"));
  });

  it.each([
    [["fr-BE", "fr"], "fr"],
    [["de-DE"], "de"],
    [["en-GB", "nl"], "en"],
    [["es-ES", "de"], "de"],
    [["es-ES"], "nl"],
    [[], "nl"],
  ] as const)("prefills the language of the mails from the browser: %j gives %s", async (languages, locale) => {
    await open({}, { languages });
    expect(document.querySelector<HTMLInputElement>('input[name="locale"]:checked')?.value).toBe(locale);
  });

  it("sends the address, the password as typed, the chosen language and both yes, and then says what comes next", async () => {
    const { sent, calls, signingIn } = await open({ "POST /v1/auth/sign-up/email": confirmAddress }, { languages: ["nl"] });
    fillIn({ password: "  spaces stay, as typed  " });
    document.querySelector<HTMLInputElement>('input[name="locale"][value="fr"]')?.click();
    register();
    await settle();
    await settle();

    expect(sent).toEqual([
      {
        key: "POST /v1/auth/sign-up/email",
        body: { email: "invented.person@example.com", password: "  spaces stay, as typed  ", locale: "fr", accepted_terms: true, at_least_13: true },
      },
    ]);
    // A registration gives no session, so the other tabs have nothing to hear.
    expect(signingIn).not.toHaveBeenCalled();
    expect(calls.filter((call) => call.method === "TOLD")).toEqual([]);
    expect(document.querySelector(".page-content")?.textContent).toContain(t("register.sent"));
    expect(document.querySelector('input[name="password"]')).toBeNull();
    // The keyboard and a screen reader move to what comes next, as on
    // every screen that opens.
    expect(document.activeElement?.id).toBe("main");
    const toSignIn = document.querySelector<HTMLAnchorElement>(".page-action a");
    expect([toSignIn?.textContent, toSignIn?.getAttribute("href")]).toEqual([t("register.toSignIn"), "/app"]);
  });

  it.each([
    ["no address", { email: "" }, "email", "register.emailWrong"],
    ["an address that is none", { email: "invented.person" }, "email", "register.emailWrong"],
    ["a password of 7 characters", { password: "seven77" }, "password", "register.tooShort"],
    ["a password of 129 characters", { password: "p".repeat(129) }, "password", "register.tooLong"],
  ] as const)("sends nothing with %s, says so at the field, and puts the keyboard there", async (_, filled, name, key) => {
    const { sent } = await open({ "POST /v1/auth/sign-up/email": confirmAddress });
    fillIn(filled);
    register();
    await settle();

    expect(sent).toEqual([]);
    expect(errorOf(name)).toBe(t(key));
    expect(input(name).getAttribute("aria-invalid")).toBe("true");
    expect(formError()).toBe(t("form.check"));
    expect(document.activeElement).toBe(input(name));
  });

  it.each([
    // 128 times é typed as an e and an accent: 256 code points, 128
    // characters in one spelling (NFC).
    ["128 times é in two parts", "e\u0301".repeat(128)],
    // A hundred characters, each two units of UTF-16: 200 as .length counts.
    ["a hundred emoji", "😀".repeat(100)],
    ["128 letters", "p".repeat(128)],
  ])("counts a password as the server does, each character once in one spelling: %s goes", async (_, typed) => {
    const { sent } = await open({ "POST /v1/auth/sign-up/email": confirmAddress });
    fillIn({ password: typed });
    register();
    await settle();
    expect(sent).toHaveLength(1);
  });

  // Seven times é typed as an e and an accent: 14 code points, but seven
  // characters in one spelling, as the server counts them: too short.
  it("counts é typed in two parts once, as the server does: seven of them are too short", async () => {
    const { sent } = await open({ "POST /v1/auth/sign-up/email": confirmAddress });
    fillIn({ password: "e\u0301".repeat(7) });
    register();
    await settle();
    expect(sent).toEqual([]);
    expect(errorOf("password")).toBe(t("register.tooShort"));
  });

  it("sends nothing without both boxes, says which is missing, and puts the keyboard there", async () => {
    const { sent } = await open({ "POST /v1/auth/sign-up/email": confirmAddress });
    fillIn({ boxes: false });
    tick("accepted-terms");
    register();
    await settle();

    expect(sent).toEqual([]);
    expect(input("at-least-13").getAttribute("aria-invalid")).toBe("true");
    expect(input("accepted-terms").getAttribute("aria-invalid")).toBeNull();
    expect(formError()).toBe(t("signIn.tickBoth"));
    expect(document.activeElement).toBe(input("at-least-13"));
  });

  it("forgets what was wrong once it is put right, and then sends", async () => {
    const { sent } = await open({ "POST /v1/auth/sign-up/email": confirmAddress });
    fillIn({ password: "short" });
    register();
    await settle();
    type("password", "long enough now");
    register();
    await settle();
    expect(sent).toHaveLength(1);
    expect(document.querySelector('input[name="password"]')).toBeNull();
  });

  it.each([
    ["password_breached", 400, "password"],
    ["password_too_short", 400, "password"],
    ["password_too_long", 400, "password"],
  ] as const)("says %s at the password, keeps what was typed, and is ready again", async (code, status, name) => {
    const { sent } = await open({ "POST /v1/auth/sign-up/email": () => Response.json({ code }, { status }) });
    fillIn();
    register();
    await settle();
    await settle();

    expect(sent).toHaveLength(1);
    expect(errorOf(name)).toBe(t(code === "password_breached" ? "register.breached" : code === "password_too_short" ? "register.tooShort" : "register.tooLong"));
    expect(input("email").value).toBe("invented.person@example.com");
    expect(input("password").value).toBe("a sentence of my own");
    expect([input("at-least-13").checked, input("accepted-terms").checked]).toEqual([true, true]);
    expect(buttonNamed(t("register.submit")).disabled).toBe(false);
  });

  it.each([
    ["password_check_unavailable", 503, "register.checkUnavailable", "error"],
    ["server_busy", 503, "register.busy", "error"],
    ["validation_failed", 400, "register.refused", "error"],
    ["bad_request", 400, "register.refused", "error"],
    ["payload_too_large", 413, "register.refused", "error"],
    ["origin_not_allowed", 403, "register.refused", "error"],
  ] as const)("says %s above the button in its own words, keeps what was typed, and never sends it again by itself", async (code, status, key, kind) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"], shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    const { sent } = await open({ "POST /v1/auth/sign-up/email": () => Response.json({ code }, { status, headers: { "retry-after": "5" } }) });
    fillIn();
    register();
    await settle();
    await settle();

    expect(formError()).toBe(t(key));
    expect(document.querySelector(".form__error")?.classList.contains("form__error--warning")).toBe(kind !== "error");
    expect(input("password").value).toBe("a sentence of my own");
    expect(buttonNamed(t("register.submit")).disabled).toBe(false);
    // Not even after the Retry-After of the answer: 31 s on, still one.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(sent).toHaveLength(1);
  });

  it("says it is not sure whether the registration arrived when no answer came, as a warning", async () => {
    await open({ "POST /v1/auth/sign-up/email": () => Promise.reject(new TypeError("Failed to fetch")) });
    fillIn();
    register();
    await settle();
    await settle();
    expect(formError()).toBe(t("register.unsure"));
    expect(document.querySelector(".form__error")?.classList.contains("form__error--warning")).toBe(true);
  });

  it("says it is not sure when a page that is not Turfer's answers", async () => {
    await open({ "POST /v1/auth/sign-up/email": () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }) });
    fillIn();
    register();
    await settle();
    await settle();
    expect(formError()).toBe(t("register.unsure"));
  });

  // The API never redirects: a redirect comes from something in front of
  // Turfer, and a browser follows a 307 or a 308 with the same request,
  // password and all. None is followed (the first external review of
  // turfer#117).
  it("says it is not sure when something in front of Turfer answers a redirect, and sends the password once", async () => {
    let inFront = true;
    const { sent } = await open({
      "POST /v1/auth/sign-up/email": () => {
        if (!inFront) return confirmAddress();
        inFront = false;
        return new Response(null, { status: 307, headers: { location: "/v1/auth/sign-up/email" } });
      },
    });
    fillIn();
    register();
    await settle();
    await settle();

    expect(sent).toHaveLength(1);
    expect(formError()).toBe(t("register.unsure"));
    expect(document.querySelector(".form__error")?.classList.contains("form__error--warning")).toBe(true);
    expect(input("password").value).toBe("a sentence of my own");
    expect(buttonNamed(t("register.submit")).disabled).toBe(false);
  });

  // Once the form made way, nothing holds it any more, nor the password in
  // it (the first external review of turfer#117).
  it("lets go of the password once the registration is sent and the form made way", async () => {
    await open({ "POST /v1/auth/sign-up/email": confirmAddress });
    fillIn();
    const watched = new WeakRef(input("password"));
    register();
    await settle();
    await settle();
    expect(document.querySelector(".page-content")?.textContent).toContain(t("register.sent"));
    await collected();
    expect(watched.deref()).toBeUndefined();
  });

  // Back may bring the page back while the registration is still on its
  // way, as a browser that keeps loading it while the page is away: the
  // buttons stay off until its answer comes (the first external review of
  // turfer#117).
  it("sends nothing more when the browser brings the page back with Back while the registration is on its way, and is as before once it is refused", async () => {
    const answer = Promise.withResolvers<Response>();
    const { sent } = await open({ "POST /v1/auth/sign-up/email": () => answer.promise, "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) });
    fillIn();
    register();
    await settle();
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect([buttonNamed(t("register.submit")).disabled, buttonNamed(t("register.google")).disabled]).toEqual([true, true]);
    expect(buttonNamed(t("register.submit")).getAttribute("aria-busy")).toBe("true");

    register();
    buttonNamed(t("register.google")).click();
    document.querySelector("main form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    expect(sent.map((entry) => entry.key)).toEqual(["POST /v1/auth/sign-up/email"]);

    answer.resolve(Response.json({ code: "password_breached" }, { status: 400 }));
    await settle();
    await settle();
    expect([buttonNamed(t("register.submit")).disabled, buttonNamed(t("register.google")).disabled]).toEqual([false, false]);
    expect([input("email").readOnly, input("password").readOnly, input("at-least-13").disabled]).toEqual([false, false, false]);
    expect(errorOf("password")).toBe(t("register.breached"));
  });

  // Leaving the page empties the password (Beslissingen 2027-01-01); if the
  // browser brings the page back while the registration is on its way, a
  // refusal of the password that was sent lands at the emptied field, which
  // opens with the keyboard in it: the visitor chooses another, and only one
  // registration left (CodeRabbit on turfer#117, second round: kept as it
  // is).
  it("puts the refusal of a breached password at the field emptied on leaving, opens it and puts the keyboard there, when Back brings the page back before the answer", async () => {
    const answer = Promise.withResolvers<Response>();
    const { sent } = await open({ "POST /v1/auth/sign-up/email": () => answer.promise });
    fillIn();
    register();
    await settle();
    window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect([input("password").value, input("password").readOnly, buttonNamed(t("register.submit")).disabled]).toEqual(["", true, true]);

    answer.resolve(Response.json({ code: "password_breached" }, { status: 400 }));
    await settle();
    await settle();
    expect(errorOf("password")).toBe(t("register.breached"));
    expect(formError()).toBe(t("form.check"));
    expect(input("password").readOnly).toBe(false);
    expect(document.activeElement).toBe(input("password"));
    expect(sent).toHaveLength(1);
  });

  it("says that Turfer was updated when a newer Turfer answers what this page cannot read", async () => {
    await open({ "POST /v1/auth/sign-up/email": () => Response.json({ next: "something_new" }, { headers: { "x-turfer-build": newerBuild } }) });
    fillIn();
    register();
    await settle();
    await settle();
    expect(formError()).toBe(t("app.outdated"));
  });

  // The button is off while one is on its way; the form itself, sent again
  // by Enter in a field or by the browser, still sends nothing more.
  it("sends one registration at a time, however often the button is pressed or the form is sent", async () => {
    const answer = Promise.withResolvers<Response>();
    const { sent } = await open({ "POST /v1/auth/sign-up/email": () => answer.promise });
    fillIn();
    register();
    register();
    document.querySelector("main form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    expect(sent).toHaveLength(1);
    expect(buttonNamed(t("register.submit")).getAttribute("aria-busy")).toBe("true");
    answer.resolve(confirmAddress());
    await settle();
    await settle();
    expect(sent).toHaveLength(1);
  });

  // What the server says is about what stands on the screen: while a
  // registration is on its way nothing in the form changes, so that a late
  // refusal of a password never lands on another one typed meanwhile, and a
  // corrected address is never one that was not sent (CodeRabbit on
  // turfer#117; Beslissingen 2027-01-01).
  it("keeps every field as it was sent while the registration is on its way, and opens them again when it is refused", async () => {
    const answer = Promise.withResolvers<Response>();
    await open({ "POST /v1/auth/sign-up/email": () => answer.promise });
    fillIn();
    register();
    await settle();

    const radios = () => [...document.querySelectorAll<HTMLInputElement>('input[name="locale"]')];
    expect([input("email").readOnly, input("password").readOnly]).toEqual([true, true]);
    expect(radios().map((radio) => radio.disabled)).toEqual([true, true, true, true]);
    expect([input("at-least-13").disabled, input("accepted-terms").disabled]).toEqual([true, true]);
    // Toon still shows what was typed.
    expect(buttonNamed(t("register.show")).disabled).toBe(false);

    answer.resolve(Response.json({ code: "password_breached" }, { status: 400 }));
    await settle();
    await settle();
    expect([input("email").readOnly, input("password").readOnly]).toEqual([false, false]);
    expect(radios().map((radio) => radio.disabled)).toEqual([false, false, false, false]);
    expect([input("at-least-13").disabled, input("accepted-terms").disabled]).toEqual([false, false]);
    expect(errorOf("password")).toBe(t("register.breached"));
    expect(document.activeElement).toBe(input("password"));
  });

  it("opens the fields again when no answer came", async () => {
    await open({ "POST /v1/auth/sign-up/email": () => Promise.reject(new TypeError("Failed to fetch")) });
    fillIn();
    register();
    await settle();
    await settle();
    expect([input("email").readOnly, input("password").readOnly, input("at-least-13").disabled]).toEqual([false, false, false]);
  });

  it("draws nothing once the visitor has left for another screen before the answer", async () => {
    let shown = true;
    const answer = Promise.withResolvers<Response>();
    await open({ "POST /v1/auth/sign-up/email": () => answer.promise }, { still: () => shown });
    fillIn();
    register();
    await settle();
    shown = false;
    answer.resolve(confirmAddress());
    await settle();
    await settle();
    expect(document.querySelector('input[name="password"]')).not.toBeNull();
    expect(document.querySelector(".page-content")?.textContent).not.toContain(t("register.sent"));
  });
});

describe("registering with Google, on the screen to register", () => {
  it("tells the other tabs, then starts with both yes and a short session, and follows it to Google", async () => {
    const { sent, calls, navigate } = await open({ "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) });
    tick("at-least-13");
    tick("accepted-terms");
    buttonNamed(t("register.google")).click();
    await settle();
    await settle();

    expect(sent).toEqual([
      { key: "POST /v1/auth/sign-in/social", body: { return_to: "/app/register", stay_signed_in: false, accepted_terms: true, at_least_13: true, locale: "nl" } },
    ]);
    const told = calls.findIndex((call) => call.method === "TOLD");
    const start = calls.findIndex((call) => call.url === "/v1/auth/sign-in/social");
    expect(told).toBeGreaterThanOrEqual(0);
    expect(told).toBeLessThan(start);
    expect(navigate).toHaveBeenCalledWith(googleUrl);
  });

  // The language of the mails holds for both ways of registering (the
  // first external review of turfer#117).
  it("starts with the language chosen for the mails, as a registration with a password does", async () => {
    const { sent } = await open({ "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) });
    document.querySelector<HTMLInputElement>('input[name="locale"][value="de"]')?.click();
    tick("at-least-13");
    tick("accepted-terms");
    buttonNamed(t("register.google")).click();
    await settle();
    expect(sent.map((entry) => entry.body)).toEqual([{ return_to: "/app/register", stay_signed_in: false, accepted_terms: true, at_least_13: true, locale: "de" }]);
  });

  it("asks nothing of the address or the password, and sends nothing without both boxes", async () => {
    const { sent } = await open({ "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) });
    tick("accepted-terms");
    buttonNamed(t("register.google")).click();
    await settle();

    expect(sent).toEqual([]);
    expect(formError()).toBe(t("signIn.tickBoth"));
    expect(errorOf("email")).toBeNull();
    expect(errorOf("password")).toBeNull();
    expect(document.activeElement).toBe(input("at-least-13"));
  });

  it("starts one at a time: a registration and a start with Google never both leave", async () => {
    const answer = Promise.withResolvers<Response>();
    const { sent } = await open({ "POST /v1/auth/sign-up/email": () => answer.promise, "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) });
    fillIn();
    register();
    buttonNamed(t("register.google")).click();
    await settle();
    expect(sent.map((entry) => entry.key)).toEqual(["POST /v1/auth/sign-up/email"]);
    answer.resolve(confirmAddress());
    await settle();
  });

  it.each([
    ["goes nowhere", () => Response.json({ url: googleUrl, redirect: true })],
    ["says nothing", () => Response.json({ code: "internal_error" }, { status: 500 })],
    ["says nothing of no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
  ] as const)("%s once the visitor left the screen before the start with Google answered", async (_, answered) => {
    const answer = Promise.withResolvers<Response>();
    const screen = visit();
    const { navigate } = await open({ "POST /v1/auth/sign-in/social": () => answer.promise }, { still: screen.still });
    tick("at-least-13");
    tick("accepted-terms");
    buttonNamed(t("register.google")).click();
    await settle();
    screen.leave();
    answer.resolve(answered());
    await settle();
    await settle();
    expect(navigate).not.toHaveBeenCalled();
    expect(document.querySelector(".toast")).toBeNull();
  });

  // Every start lays the same state cookie, and the way back from Google
  // checks the address against it: the start of a screen that was left,
  // answered late, would lay its cookie over that of a newer start, and the
  // way back of that one would fail (CodeRabbit on turfer#117). A newer
  // start stops the one before it, so that the browser drops its answer.
  it("stops its start with Google once the visitor signs in with Google on another screen instead, and follows only that one", async () => {
    const registration = Promise.withResolvers<Response>();
    const signIn = Promise.withResolvers<Response>();
    const screen = visit();
    const { signals, navigate, address, session } = await open(
      { "POST /v1/auth/sign-in/social": (body) => ((body as { accepted_terms?: boolean }).accepted_terms ? registration.promise : signIn.promise) },
      { still: screen.still },
    );
    tick("at-least-13");
    tick("accepted-terms");
    buttonNamed(t("register.google")).click();
    await settle();
    screen.leave();
    address.path = "/app/rides";
    await session.open(() => true, vi.fn());
    await settle();
    buttonNamed(t("signIn.google")).click();
    await settle();

    const starts = signals.filter((entry) => entry.key === "POST /v1/auth/sign-in/social");
    expect(starts.map((entry) => entry.signal?.aborted)).toEqual([true, false]);
    signIn.resolve(Response.json({ url: `${googleUrl}&state=sign-in`, redirect: true }));
    await settle();
    await settle();
    registration.resolve(Response.json({ url: `${googleUrl}&state=registration`, redirect: true }));
    await settle();
    await settle();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(`${googleUrl}&state=sign-in`);
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("has both buttons ready again when the browser brings the page back with Back", async () => {
    await open({ "POST /v1/auth/sign-in/social": () => Response.json({ url: googleUrl, redirect: true }) });
    tick("at-least-13");
    tick("accepted-terms");
    buttonNamed(t("register.google")).click();
    await settle();
    expect(buttonNamed(t("register.submit")).disabled).toBe(true);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect([buttonNamed(t("register.submit")).disabled, buttonNamed(t("register.google")).disabled]).toEqual([false, false]);
  });

  it("keeps the screen as it was when the start fails, with both buttons ready again", async () => {
    await open({ "POST /v1/auth/sign-in/social": () => Response.json({ code: "internal_error" }, { status: 500 }) });
    tick("at-least-13");
    tick("accepted-terms");
    buttonNamed(t("register.google")).click();
    await settle();
    await settle();
    expect(document.querySelector(".toast")?.textContent).toContain(t("signIn.failed"));
    expect(buttonNamed(t("register.google")).disabled).toBe(false);
    expect(buttonNamed(t("register.submit")).disabled).toBe(false);
    expect([input("at-least-13").checked, input("accepted-terms").checked]).toEqual([true, true]);
  });

  it("says that a new account needs both yes when Google sends the browser back without them, and forgets the code", async () => {
    const { address } = await open({}, { search: "?error=terms_not_accepted" });
    expect(document.querySelector(".toast")?.textContent).toContain(t("signIn.tickBoth"));
    expect(address.search).toBe("");
  });

  // The terms changed while the browser was at Google (a rollout of new
  // terms): the server made no account, and both yes are asked again.
  it("says that the terms changed when Google sends the browser back with terms_changed, and forgets the code", async () => {
    const { address } = await open({}, { search: "?error=terms_changed" });
    expect(document.querySelector(".toast")?.textContent).toContain(t("signIn.termsChanged"));
    expect([input("at-least-13").checked, input("accepted-terms").checked]).toEqual([false, false]);
    expect(address.search).toBe("");
  });
});
