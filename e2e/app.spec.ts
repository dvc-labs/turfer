// The page of the app at /app in a real browser, against the real server and
// its real headers: sign in with Google, the refusal, and sign out, without a
// single error, also none from the Content Security Policy. No request leaves
// the machine: the browser is stopped at the door of any other site, where
// the test reads what Turfer asked of Google.
import { expect, test, type Page } from "@playwright/test";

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
  await expect(page.getByText("Meld je aan om je ritten te turven.")).toBeVisible();
  await page.getByRole("button", { name: "Aanmelden met Google" }).click();
  await page.waitForURL((url) => url.origin !== own);

  expect(asked?.protocol).toBe("https:");
  expect(asked?.hostname).toBe("accounts.google.com");
  expect(asked?.searchParams.get("client_id")).toBe("invented-client-id");
  expect(asked?.searchParams.get("redirect_uri")).toBe(`${baseURL ?? ""}/v1/auth/callback/google`);
  expect(asked?.searchParams.get("code_challenge_method")).toBe("S256");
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
const nothingYet = { cursor: 0, me: null, rides: [], line_colors: [], wallet: [], lines: [], stops: [], routes: [], segments: [] };

// A real session needs Google, so the server's answers about the session and
// the account are played here. Signing out then goes to the real server.
// Someone who is signed in goes on from /app to the rides.
test("signs out when signed in", async ({ page }) => {
  const errors = errorsOf(page);
  let signedIn = true;
  await page.route("**/v1/session", (route) => route.fulfill({ json: { signed_in: signedIn } }));
  await page.route("**/v1/me", (route) => route.fulfill({ json: { locale: "nl", theme: "system", share_dashboard: false, version: 1 } }));
  await page.route("**/v1/changes*", (route) => route.fulfill({ json: nothingYet }));
  await page.goto("/app");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await expect(page).toHaveURL(/\/app\/rides$/);
  signedIn = false;
  await page.getByRole("button", { name: "Afmelden" }).click();

  // A toast at the bottom, as in the prototype, that goes away by itself.
  await expect(page.getByRole("status")).toHaveText("Je bent afgemeld.");
  const toast = await page.getByRole("status").boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect((toast?.y ?? 0) + (toast?.height ?? 0)).toBeGreaterThan(height / 2);
  expect((toast?.y ?? 0) + (toast?.height ?? 0)).toBeLessThanOrEqual(height);
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  await expect(page.getByRole("status")).toBeHidden({ timeout: 10_000 });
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
