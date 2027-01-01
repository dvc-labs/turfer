// The page of the app at /app in a real browser, against the real server and
// its real headers: sign in with Google, the refusal, and sign out, without a
// single error, also none from the Content Security Policy. No request leaves
// the machine: the browser is stopped at the door of any other site, where
// the test reads what Turfer asked of Google.
//
// After signing in the browser comes back to the address it opened, and after
// signing out it is on the home page, which says so once (step 3.5a).
import type { Page } from "@playwright/test";
import { buildHeader } from "@turfer/core";
import { expect, test } from "./test.ts";
import { openMenu } from "./menu.ts";
import { network, rideOf } from "../tests/web/invented.ts";
import { playApi } from "./played.ts";

const errorsOf = (page: Page) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

test("offers to sign in with Google and sends the browser there", async ({ page, baseURL }) => {
  const errors = errorsOf(page);
  const own = new URL(baseURL ?? "").origin;
  let asked: URL | undefined;
  await page.route(
    (url) => url.origin !== own,
    async (route) => {
      asked = new URL(route.request().url());
      await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Elsewhere</title>" });
    },
  );
  await page.goto("/app");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turfer");
  await expect(page.getByRole("switch", { name: "Aangemeld blijven" })).toBeVisible();
  await page.getByRole("button", { name: "Aanmelden met Google" }).click();
  await page.waitForURL((url) => url.origin !== own);

  expect(asked?.protocol).toBe("https:");
  expect(asked?.hostname).toBe("accounts.google.com");
  expect(asked?.searchParams.get("client_id")).toBe("invented-client-id");
  expect(asked?.searchParams.get("redirect_uri")).toBe(`${baseURL ?? ""}/v1/auth/callback/google`);
  expect(asked?.searchParams.get("code_challenge_method")).toBe("S256");
  expect(errors).toEqual([]);
});

// Finding M1 of the D2 review of step 3.8b: the switch Stay signed in, off
// until switched on, and sent as it stands. The server holds the limit.
test("offers to stay signed in, and sends the choice with the start of the sign-in", async ({ page, baseURL }) => {
  const errors = errorsOf(page);
  const { own } = await stopAtTheDoor(page, baseURL);
  await page.goto("/app");

  const stay = page.getByRole("switch", { name: "Aangemeld blijven" });
  await expect(stay).not.toBeChecked();
  // Only the longest: the server holds both limits (wish (a) of 2026-12-30).
  await expect(page.getByText("Hoogstens 30 dagen.", { exact: true })).toBeVisible();
  await page.getByText("Aangemeld blijven").click();
  await expect(stay).toBeChecked();

  const started = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/v1/auth/sign-in/social");
  await page.getByRole("button", { name: "Aanmelden met Google" }).click();
  const start = await started;
  await page.waitForURL((url) => url.origin !== own);

  expect(start.postDataJSON()).toEqual({ return_to: "/app", stay_signed_in: true });
  expect((await start.response())?.status()).toBe(200);
  expect(errors).toEqual([]);
});

// Beslissingen 2027-01-01: registering has a screen of its own, which
// sign-in leads to with "Nog geen account?". From there registering with
// Google sends the two yes of step 4.1, which the real server takes into the
// encrypted state of the start; a plain sign-in carries neither.
test("leads from sign-in to the screen to register, where registering with Google sends both yes with the start", async ({ page, baseURL }) => {
  const errors = errorsOf(page);
  const { own } = await stopAtTheDoor(page, baseURL);
  await page.goto("/app");

  await page.getByRole("link", { name: "Nog geen account?" }).click();
  await expect(page).toHaveURL(/\/app\/register$/);
  await expect(page.getByRole("heading", { level: 1, name: "Registreren" })).toBeVisible();

  const age = page.getByRole("checkbox", { name: "Ik ben 13 jaar of ouder." });
  const terms = page.getByRole("checkbox", { name: "Ik ga akkoord met de gebruiksvoorwaarden." });
  await expect(age).not.toBeChecked();
  await expect(terms).not.toBeChecked();
  // Without both, nothing leaves: the page says what is missing.
  await page.getByText("Ik ga akkoord met de gebruiksvoorwaarden.").click();
  await page.getByRole("button", { name: "Registreren met Google" }).click();
  await expect(page.getByText("Vink allebei aan om te registreren.")).toBeVisible();
  await expect(age).toBeFocused();

  await page.keyboard.press("Space");
  await expect(age).toBeChecked();
  const started = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/v1/auth/sign-in/social");
  await page.getByRole("button", { name: "Registreren met Google" }).click();
  const start = await started;
  await page.waitForURL((url) => url.origin !== own);

  // With the language of the mails, prefilled from the browser, which speaks
  // English (en-US) in the tests.
  expect(start.postDataJSON()).toEqual({ return_to: "/app/register", stay_signed_in: false, accepted_terms: true, at_least_13: true, locale: "en" });
  expect((await start.response())?.status()).toBe(200);
  expect(errors).toEqual([]);
});

// The real round from the browser to the server: the screen sends what the
// server takes, and the server answers every address the same. Registration
// is closed here, as it stays until step 4.2, so nothing is made.
test("registers with an e-mail address and a password against the real server, and says what comes next", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app/register");

  await page.getByRole("textbox", { name: "E-mailadres" }).fill("invented.person@example.com");
  const password = page.getByLabel("Wachtwoord", { exact: true });
  await password.fill("a sentence of my own");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Toon" }).click();
  await expect(password).toHaveAttribute("type", "text");
  // A choice and a box, by their words, which Turfer draws in their place.
  await page.getByText("Français", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Français" })).toBeChecked();
  for (const name of ["Ik ben 13 jaar of ouder.", "Ik ga akkoord met de gebruiksvoorwaarden."]) {
    await page.getByText(name, { exact: true }).click();
    await expect(page.getByRole("checkbox", { name })).toBeChecked();
  }

  const sent = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/v1/auth/sign-up/email");
  await page.getByRole("button", { name: "Registreren", exact: true }).click();
  const registration = await sent;
  expect(registration.postDataJSON()).toEqual({
    email: "invented.person@example.com",
    password: "a sentence of my own",
    locale: "fr",
    accepted_terms: true,
    at_least_13: true,
  });
  const answer = await registration.response();
  expect(answer?.status()).toBe(200);
  expect(await answer?.json()).toEqual({ next: "confirm_address" });
  // No session and no cookie come of it: all headers, as Chromium leaves
  // Set-Cookie out of the plain ones.
  expect((await answer?.allHeaders())?.["set-cookie"]).toBeUndefined();

  await expect(page.getByText("Je registratie is verstuurd.", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Naar aanmelden" })).toHaveAttribute("href", "/app");
  await expect(password).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("says plainly that a new account needs both yes, and where to register", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app?error=terms_not_accepted");

  await expect(page.getByRole("alert").filter({ hasText: "nog geen account" })).toHaveText("Je hebt nog geen account bij Turfer. Registreer eerst via ‘Nog geen account?’.");
  await expect(page.getByRole("link", { name: "Nog geen account?" })).toBeVisible();
  expect(new URL(page.url()).search).toBe("");
  expect(errors).toEqual([]);
});

test("says plainly that another Google account may not get in", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app?error=account_not_allowed&error_description=account_not_allowed");

  await expect(page.getByRole("alert")).toHaveText("Dit Google-account heeft geen toegang tot Turfer.");
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  // A reload does not show the refusal again.
  expect(new URL(page.url()).search).toBe("");
  expect(errors).toEqual([]);
});

// What the account holds, as GET /v1/changes gives it: nothing yet.
const nothingYet = { cursor: 0, me: null, rides: [], line_colors: [], wallet: [], lines: [], stops: [], routes: [], segments: [], age_groups: [] };

// A reload while a font is still on its way breaks that download off, and
// Firefox writes it to the console. A visitor who reloads loses nothing by
// it, so a test reloads a page that has its letters.
const lettersLoaded = (page: Page) => page.evaluate(() => document.fonts.ready.then(() => undefined));

// Any other site, such as Google, is a page that says so, and the test keeps
// what was asked of it.
async function stopAtTheDoor(page: Page, baseURL: string | undefined) {
  const own = new URL(baseURL ?? "").origin;
  const asked: URL[] = [];
  await page.route(
    (url) => url.origin !== own,
    async (route) => {
      asked.push(new URL(route.request().url()));
      await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Elsewhere</title>" });
    },
  );
  return { own, asked };
}

// The real server starts the sign-in, and hears which screen to come back to:
// its path, without the query.
for (const [address, path] of [
  ["/app", "/app"],
  ["/app/rides", "/app/rides"],
  ["/app/rides/new", "/app/rides/new"],
  ["/app/rides/edit?id=0190c8a0-0000-7000-8000-000000000101", "/app/rides/edit"],
] as const) {
  test(`names ${path} as the address to come back to when signing in at ${address}`, async ({ page, baseURL }) => {
    const errors = errorsOf(page);
    const { own, asked } = await stopAtTheDoor(page, baseURL);
    await page.goto(address);

    const started = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/v1/auth/sign-in/social");
    await page.getByRole("button", { name: "Aanmelden met Google" }).click();
    const start = await started;
    await page.waitForURL((url) => url.origin !== own);

    expect(start.postDataJSON()).toEqual({ return_to: path, stay_signed_in: false });
    expect((await start.response())?.status()).toBe(200);
    expect(asked.map((url) => url.hostname)).toEqual(["accounts.google.com"]);
    expect(errors).toEqual([]);
  });
}

// The whole way round, with the API played: sign-in starts at the form of a
// ride, the browser comes back to the path the server was given, and the page
// puts the ride of the address back itself.
test("comes back to the ride that was opened after signing in", async ({ page, baseURL }) => {
  const errors = errorsOf(page);
  const { own } = await stopAtTheDoor(page, baseURL);
  const api = await playApi(page, { ...network, rides: [rideOf(1)], signedIn: false });
  const address = `/app/rides/edit?id=${rideOf(1).id}`;
  await page.goto(address);

  await page.getByRole("button", { name: "Aanmelden met Google" }).click();
  await page.waitForURL((url) => url.origin !== own);
  expect(api.state.returnTo).toBe("/app/rides/edit");

  // Google sends the browser back, and the server sends it on to that path.
  api.state.signedIn = true;
  await page.goto(api.state.returnTo ?? "");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rit bewerken");
  await expect(page.getByRole("button", { name: "Wijziging bewaren" })).toBeVisible();
  expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(address);
  // Once: the same address without a ride has none the next time.
  await lettersLoaded(page);
  await page.goto("/app/rides/edit");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Niet gevonden");
  expect(new URL(page.url()).search).toBe("");
  expect(errors).toEqual([]);
});

test("comes back to the screen that was opened after a refusal, and says why", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app/rides/new?error=account_not_allowed&error_description=account_not_allowed");

  await expect(page.getByRole("alert")).toHaveText("Dit Google-account heeft geen toegang tot Turfer.");
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  // A reload does not show the refusal again, and the screen is still the one that was opened.
  expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe("/app/rides/new");
  await lettersLoaded(page);
  await page.reload();
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

// A real session needs Google, so the server's answers about the session and
// the account are played here. Signing out then goes to the real server.
// Someone who is signed in goes on from /app to the rides.
async function signedInAtTheRides(page: Page) {
  const session = { signedIn: true };
  await page.route("**/v1/session", (route) => route.fulfill({ json: { signed_in: session.signedIn } }));
  await page.route("**/v1/me", (route) => route.fulfill({ json: { locale: "nl", theme: "system", share_dashboard: false, version: 1 } }));
  await page.route("**/v1/changes*", (route) => route.fulfill({ json: nothingYet }));
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await expect(page).toHaveURL(/\/app\/rides$/);
  await lettersLoaded(page);
  return session;
}

test("signs out, and says so once on the home page", async ({ page }) => {
  const errors = errorsOf(page);
  const session = await signedInAtTheRides(page);
  session.signedIn = false;
  const out = page.waitForResponse((response) => new URL(response.url()).pathname === "/v1/auth/sign-out");
  await openMenu(page);
  await page.getByRole("button", { name: "Afmelden" }).click();

  // The home page, at its own address: nothing about signing out is in it.
  await page.waitForURL((url) => url.pathname === "/");
  expect((await out).status()).toBe(200);
  expect(new URL(page.url()).href).toBe(new URL("/", page.url()).href);
  await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Afmelden" })).toHaveCount(0);
  // A toast at the bottom, as in the prototype, that goes away by itself.
  await expect(page.getByRole("status")).toHaveText("Je bent afgemeld.");
  const toast = await page.getByRole("status").boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect((toast?.y ?? 0) + (toast?.height ?? 0)).toBeGreaterThan(height / 2);
  expect((toast?.y ?? 0) + (toast?.height ?? 0)).toBeLessThanOrEqual(height);
  // Nothing sticks out to the side with the message on show.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  await expect(page.getByRole("status")).toBeHidden({ timeout: 10_000 });

  // The session is gone: the real server knows nobody in this browser.
  await page.unroute("**/v1/session");
  const answer = await page.evaluate(async () => (await fetch("/v1/session", { headers: { accept: "application/json" } })).text());
  expect(JSON.parse(answer)).toEqual({ signed_in: false });
  expect(errors).toEqual([]);
});

test("says that you are signed out once, not again after a reload", async ({ page }) => {
  const errors = errorsOf(page);
  const session = await signedInAtTheRides(page);
  session.signedIn = false;
  await openMenu(page);
  await page.getByRole("button", { name: "Afmelden" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("status")).toHaveText("Je bent afgemeld.");

  await lettersLoaded(page);
  await page.reload();

  await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
  await expect(page.getByText("Je bent afgemeld.")).toHaveCount(0);
  // Nor on the next visit to the home page in this tab.
  await lettersLoaded(page);
  await page.goto("/app");
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  await lettersLoaded(page);
  await page.goto("/");
  await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
  await expect(page.getByText("Je bent afgemeld.")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("says nothing about signing out to a visitor of the home page who did not", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/");

  await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
  await expect(page.getByText("Je bent afgemeld.")).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Back in the browser after signing out leads to the address of the rides,
// which then offers to sign in: no ride of the session that ended is shown.
test("offers to sign in, and shows no rides, on going back after signing out", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/app/rides");
  await expect(page.getByRole("listitem").filter({ hasText: "07:42" })).toBeVisible();
  await lettersLoaded(page);
  await openMenu(page);
  await page.getByRole("button", { name: "Afmelden" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  expect(api.state.signedIn).toBe(false);
  await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
  await lettersLoaded(page);

  await page.goBack();

  await expect(page).toHaveURL(/\/app\/rides$/);
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "07:42" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Afmelden" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("leads back to the home page from the name in the header", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app");

  await page.getByRole("banner").getByRole("link", { name: "Turfer" }).click();

  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
  expect(errors).toEqual([]);
});

// A real session needs Google, so the server's answers about the session and
// the account are played here. The theme of the account wins over the one of
// this browser, and a new choice goes to the account.
test("takes the theme from the account, and keeps a new choice there", async ({ page }) => {
  const errors = errorsOf(page);
  const saved: unknown[] = [];
  const account = { locale: "nl", theme: "light", share_dashboard: false, version: 7 };
  await page.route("**/v1/session", (route) => route.fulfill({ json: { signed_in: true } }));
  await page.route("**/v1/me", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as { theme: string };
      saved.push(body);
      account.theme = body.theme;
      account.version++;
    }
    await route.fulfill({ json: account });
  });
  await page.route("**/v1/changes*", (route) => route.fulfill({ json: nothingYet }));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/app");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await openMenu(page);
  await expect(page.getByRole("radio", { name: "Licht" })).toBeChecked();

  await page.getByText("Donker", { exact: true }).click();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => saved).toEqual([{ theme: "dark", base_version: 7 }]);
  // The next visit starts in the chosen theme before it hears from the
  // account, and the account says the same.
  let drawnFirst: string | null = null;
  await page.route("**/v1/session", async (route) => {
    drawnFirst = await page.evaluate(() => document.documentElement.dataset["theme"] ?? null);
    await route.fulfill({ json: { signed_in: true } });
  });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  expect(drawnFirst).toBe("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(errors).toEqual([]);
});

// The theme goes to the account through the client of the app, as every
// write of the account (main.ts): its fetch notes the build that answers. A
// newer build that keeps a choice in settings this page cannot read kept it
// all the same: the page says once that Turfer was updated, and the theme
// says nothing of its own. A second choice goes only after the first has its
// answer, so by then the first said whatever it would say.
test("hears a newer build in the answer that keeps the theme, and says nothing of its own", async ({ page }) => {
  const errors = errorsOf(page);
  const saved: unknown[] = [];
  const account = { locale: "nl", theme: "light", share_dashboard: false, version: 7 };
  await page.route("**/v1/session", (route) => route.fulfill({ json: { signed_in: true } }));
  await page.route("**/v1/me", async (route) => {
    const request = route.request();
    if (request.method() !== "PUT") return route.fulfill({ json: account });
    saved.push(request.postDataJSON());
    return route.fulfill({ json: { shape: "of a newer build" }, headers: { [buildHeader]: "0190c8a0-0000-4000-8000-0000000000ff" } });
  });
  await page.route("**/v1/changes*", (route) => route.fulfill({ json: nothingYet }));
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await openMenu(page);
  await expect(page.getByRole("radio", { name: "Licht" })).toBeChecked();

  await page.getByText("Donker", { exact: true }).click();
  await expect(page.getByText("Turfer is intussen bijgewerkt. Herlaad de pagina om verder te gaan.")).toBeVisible();
  await openMenu(page);
  await page.getByRole("banner").locator("label", { hasText: "OLED" }).click();

  await expect.poll(() => saved).toEqual([
    { theme: "dark", base_version: 7 },
    { theme: "oled", base_version: 7 },
  ]);
  await expect(page.getByText("Het is niet zeker of je thema in je account bewaard is.")).toHaveCount(0);
  await expect(page.getByText("Je thema is niet in je account bewaard.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Herlaad" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
  expect(errors).toEqual([]);
});
