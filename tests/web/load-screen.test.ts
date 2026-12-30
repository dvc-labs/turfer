// @vitest-environment happy-dom
// How every screen opens and follows its data, in one place: a ring while it
// reads, then what it read; sign-in once the session is gone; a newer build
// said as such; otherwise the sentence of the screen that it could not load;
// and nothing at all once the screen is no longer on show. Nine screens had
// their own copy, and four their own way to follow the book.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFailure } from "../../apps/web/src/api.ts";
import { followBook, loadScreen } from "../../apps/web/src/load-screen.ts";
import { appAround, network, still, t, today } from "./app-fixture.ts";
import { playedApi } from "./played-api.ts";

beforeEach(() => document.body.replaceChildren());
afterEach(() => vi.restoreAllMocks());

const words = { waiting: "stops.loading", unreachable: "stops.unreachable" } as const;
const shown = () => document.body.textContent ?? "";

function setUp(answer?: "offline" | { status: number; body: unknown }) {
  const api = playedApi({ today, ...network });
  if (answer === "offline") api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
  else if (answer) api.hooks.after = (request) => (request.url.startsWith("/v1/changes") ? answer : undefined);
  const { app } = appAround(api);
  const page = (content: Node[]) => document.body.replaceChildren(...content);
  return { api, app, page };
}

describe("a screen that loads", () => {
  it("shows the ring with its words while it reads, and gives what it read", async () => {
    const { app, page } = setUp();
    const reading = loadScreen(app, still, { read: () => app.client.load().then(() => "read"), page, ...words });

    expect(document.querySelector("[role=status]")?.textContent).toBe(t("stops.loading"));
    expect(await reading).toEqual({ value: "read" });
  });

  it("says in its own words that it could not load", async () => {
    const { app, page } = setUp("offline");

    expect(await loadScreen(app, still, { read: () => app.client.load(), page, ...words })).toBeNull();
    expect(shown()).toBe(t("stops.unreachable"));
  });

  it("says that Turfer was updated when a newer build answers", async () => {
    const { app, page } = setUp();
    await loadScreen(app, still, { read: () => Promise.reject(new ApiFailure("outdated")), page, ...words });

    expect(shown()).toBe(t("app.outdated"));
  });

  it("shows sign-in, not that it could not load, once the session is gone", async () => {
    const { app, page } = setUp({ status: 401, body: { code: "unauthenticated" } });
    const expired = vi.spyOn(app.session, "expired").mockImplementation(() => undefined);
    await loadScreen(app, still, { read: () => app.client.load(), page, ...words });

    expect(expired).toHaveBeenCalledOnce();
    expect(shown()).not.toContain(t("stops.unreachable"));
  });

  it("shows nothing once the screen was left while it read", async () => {
    const { app, page } = setUp("offline");
    let onShow = true;
    const reading = loadScreen(app, () => onShow, { read: () => app.client.load(), page, ...words });
    onShow = false;
    document.body.replaceChildren();

    expect(await reading).toBeNull();
    expect(shown()).toBe("");
  });
});

describe("a screen that follows the book", () => {
  it("shows again on each change while it is on show, and stops hearing once it is gone", async () => {
    const { app } = setUp();
    await app.client.load();
    let onShow = true;
    const show = vi.fn();
    followBook(app.client, () => onShow, show);

    await app.client.putStop("00000000-0000-4000-8000-000000000991", { name: "Nieuwe Halte", municipality: null, base_version: 0 });
    expect(show).toHaveBeenCalledTimes(1);
    onShow = false;
    await app.client.putStop("00000000-0000-4000-8000-000000000992", { name: "Andere Halte", municipality: null, base_version: 0 });
    // Gone once: it no longer hears, also on a next visit of the screen.
    onShow = true;
    await app.client.putStop("00000000-0000-4000-8000-000000000993", { name: "Derde Halte", municipality: null, base_version: 0 });
    expect(show).toHaveBeenCalledTimes(1);
  });
});
