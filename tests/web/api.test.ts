// The web app's side of /v1: what the account holds, read once and then only
// what changed since, the writes of a screen, and a refusal as its code. The
// server is the played API.
import { describe, expect, it, vi } from "vitest";
import { ApiFailure, createClient, failureOf, readBoth } from "../../apps/web/src/api.ts";
import { lines, network, rideOf, stops, today } from "./invented.ts";
import { playedApi, playedFetch, playedId } from "./played-api.ts";

const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };

function start(options: Partial<Parameters<typeof playedApi>[0]> = {}) {
  const api = playedApi({ today, ...network, rides: [rideOf(1), rideOf(2, { deleted: true, planned_departure: "09:00" })], lineColors: [colour], ...options });
  return { api, client: createClient(playedFetch(api)) };
}
const asked = (api: ReturnType<typeof playedApi>) => api.calls.map((call) => `${call.method} ${call.url}`);
const codeOf = async (work: Promise<unknown>) => failureOf(await work.catch((error: unknown) => error));
const addressOf = (input: RequestInfo | URL) => (input instanceof Request ? input.url : input instanceof URL ? input.href : input);

describe("the client of the API", () => {
  // The API never redirects: a redirect comes from something in front of
  // Turfer, and a browser follows a 307 or a 308 with the same request, body
  // and all, also a password. So no request of the client follows one: its
  // fetch fails, as without an answer (the first external review of
  // turfer#117).
  it("follows no redirect with any request, read or write", async () => {
    const api = playedApi({ today, ...network, rides: [rideOf(1)] });
    const played = playedFetch(api);
    const modes = new Set<RequestRedirect>();
    const client = createClient((input, init) => {
      modes.add(new Request(new URL(addressOf(input), "http://turfer.invalid"), init).redirect);
      return played(input, init);
    });
    await client.load();
    await client.putMe({ theme: "light", base_version: 1 }).catch(() => undefined);
    await client.signUp({ email: "invented.person@example.com", password: "a sentence of my own", locale: "nl", accepted_terms: true, at_least_13: true }).catch(() => undefined);
    expect([...modes]).toEqual(["error"]);
  });

  it("is unreachable when something in front of Turfer answers a redirect, and sends the password once", async () => {
    let sends = 0;
    const client = createClient((input, init) => {
      sends++;
      if (new Request(new URL(addressOf(input), "http://turfer.invalid"), init).redirect === "error") return Promise.reject(new TypeError("Failed to fetch"));
      return Promise.resolve(sends === 1 ? new Response(null, { status: 307, headers: { location: "/v1/auth/sign-up/email" } }) : Response.json({ next: "confirm_address" }));
    });
    expect(await codeOf(client.signUp({ email: "invented.person@example.com", password: "a sentence of my own", locale: "nl", accepted_terms: true, at_least_13: true }))).toBe("unreachable");
    expect(sends).toBe(1);
  });

  it("reads everything once, and gives what still exists", async () => {
    const { client } = start();
    const book = await client.load();

    expect(book.rides.map((ride) => ride.id)).toEqual([rideOf(1).id]);
    expect(book.lines).toHaveLength(2);
    expect(book.stops).toHaveLength(3);
    expect([...book.colours]).toEqual([[lines.three.id, "#0056A4"]]);
    // A ride that was wiped is still known by its id, for the form to refuse.
    expect(client.ride(rideOf(2).id)?.deleted).toBe(true);
    expect(client.ride(playedId(777))).toBeUndefined();
  });

  it("asks the next time only for what changed since", async () => {
    const { api, client } = start();
    await client.load();
    api.state.rides.push(rideOf(3, { planned_departure: "12:00", version: 900 }));
    const first = api.state.rides[0];
    if (first) Object.assign(first, { deleted: true, version: 901 });

    const book = await client.load();

    expect(asked(api)).toEqual(["GET /v1/changes?since=0", "GET /v1/changes?since=102"]);
    expect(book.rides.map((ride) => ride.id)).toEqual([rideOf(3).id]);
  });

  it("keeps what a write gave back, and wipes on the version it has", async () => {
    const { api, client } = start();
    await client.load();
    const ride = client.book().rides[0];
    if (!ride) throw new Error("No ride");

    const tombstone = await client.wipeRide(ride);

    expect(asked(api).at(-1)).toBe(`DELETE /v1/rides/${ride.id}?base_version=101`);
    // Only which ride, its version and that it is wiped: nothing it held.
    expect(tombstone).toEqual({ id: ride.id, version: tombstone.version, deleted: true });
    expect(tombstone.version).toBeGreaterThan(ride.version);
    expect(client.book().rides).toEqual([]);
    expect(client.ride(ride.id)?.version).toBe(tombstone.version);
  });

  // build.ts: an answer that does not fit, from a server that runs another
  // build, is "outdated", never a failure of the write: the server answered.
  it("calls an answer it cannot read outdated once the server runs another build", async () => {
    let outdated = false;
    const api = playedApi({ today, ...network });
    const client = createClient(playedFetch(api), () => outdated);
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 200, body: { shape: "of a newer build" } } : undefined);
    const write = () => client.putLine(playedId(902), { public_number: "44", mode: "bus", base_version: 0 });

    expect(await codeOf(write())).toBe("internal_error");
    outdated = true;
    expect(await codeOf(write())).toBe("outdated");
  });

  // build.ts: a new load of the page waits until no write is on its way, also
  // between two writes of one save, so that a save is never cut in half.
  it("is settled only once the last write of a save has its answer", async () => {
    const { api, client } = start();
    await client.load();
    let release: (() => void) | undefined;
    api.hooks.wait = (request) => (request.url.startsWith("/v1/stops/") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    let settled = false;
    const save = (async () => {
      await client.putLine(playedId(902), { public_number: "44", mode: "bus", base_version: 0 });
      await client.putStop(playedId(903), { name: "Teststad Hoek", municipality: null, base_version: 0 });
    })();

    expect(client.writing()).toBe(true);
    void client.settled().then(() => (settled = true));
    // The line has its answer, and the stop is on its way.
    await vi.waitFor(() => expect(release).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled).toBe(false);
    release?.();
    await save;
    await vi.waitFor(() => expect(settled).toBe(true));
    expect(client.writing()).toBe(false);
  });

  // The settings of the account hold its theme (sign-in.ts). They are read
  // and changed through the client, on its fetch, as every other write: the
  // guard of the other tabs and the build that answers hold for them too.
  it("reads the settings of the account, and changes its theme on the version it names", async () => {
    const { api, client } = start({ me: { locale: "nl", theme: "dark", share_dashboard: false, version: 7 } });

    expect(await client.me()).toEqual({ locale: "nl", theme: "dark", share_dashboard: false, version: 7 });
    const kept = await client.putMe({ theme: "light", base_version: 7 });

    expect(kept).toEqual({ locale: "nl", theme: "light", share_dashboard: false, version: api.state.me.version });
    expect(kept.version).toBeGreaterThan(7);
    expect(await codeOf(client.putMe({ theme: "oled", base_version: 7 }))).toBe("version_conflict");
    expect(asked(api)).toEqual(["GET /v1/me", "PUT /v1/me", "PUT /v1/me"]);
    expect(api.calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([
      { theme: "light", base_version: 7 },
      { theme: "oled", base_version: 7 },
    ]);
  });

  // A change of the theme is a write: a new load of the page for a newer
  // build waits for it, as for any other (build.ts).
  it("counts a change of the theme as a write while it is on its way", async () => {
    const { api, client } = start();
    let release: (() => void) | undefined;
    api.hooks.wait = (request) => (request.method === "PUT" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    let settled = false;

    const change = client.putMe({ theme: "light", base_version: 1 });
    void client.settled().then(() => (settled = true));
    await vi.waitFor(() => expect(release).toBeDefined());

    expect(client.writing()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled).toBe(false);
    release?.();
    await change;
    await vi.waitFor(() => expect(settled).toBe(true));
    expect(client.writing()).toBe(false);
  });

  // The settings in an answer this page cannot read, from a server that runs
  // another build: the theme was kept all the same (sign-in.ts says nothing
  // of its own then).
  it("calls a change of the theme that a newer build answers outdated", async () => {
    const api = playedApi({ today });
    const client = createClient(playedFetch(api), () => true);
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 200, body: { shape: "of a newer build" } } : undefined);

    expect(await codeOf(client.putMe({ theme: "light", base_version: 1 }))).toBe("outdated");
  });

  // During a rollout the old server may still answer the new page: a wiped
  // row came whole then. The new page reads that as its tombstone.
  it("reads the answers of a server from before the tombstones", async () => {
    const { api, client } = start();
    await client.load();
    const ride = client.book().rides[0]!;
    const whole = { ...ride, note: "Oud", version: 300, deleted: true };
    api.hooks.before = (request) =>
      request.method === "DELETE"
        ? { status: 200, body: whole }
        : request.url.startsWith("/v1/changes")
          ? { status: 200, body: { cursor: 300, me: null, rides: [whole], line_colors: [], wallet: [], lines: [], stops: [], routes: [], segments: [], age_groups: [] } }
          : undefined;

    expect(await client.wipeRide(ride)).toEqual({ id: ride.id, version: 300, deleted: true });
    await client.load();
    expect(client.ride(ride.id)).toEqual({ id: ride.id, version: 300, deleted: true });
    expect(client.book().rides).toEqual([]);
  });

  // Review of phase 3: a stop named with U+202E showed backwards in the list.
  // The server refuses such characters in a write since; an older row may
  // still hold them, and a screen shows none of them, also in a sentence
  // with other text. A write of such a row holds what the screen showed.
  it("shows text without control characters and marks that turn it", async () => {
    const turned = { ...network, stops: network.stops.map((stop, n) => (n === 0 ? { ...stop, name: `${stop.name}\u202e`, municipality: "Teststad\u2066" } : stop)) };
    const { client } = start({
      ...turned,
      lines: network.lines.map((line, n) => (n === 0 ? { ...line, public_number: `\u202e${line.public_number}` } : line)),
      rides: [rideOf(1, { note: "B\u001b[31mtest", vehicle_number: "40\u202e21" })],
    });

    const book = await client.load();

    expect(book.stops[0]).toMatchObject({ name: network.stops[0]!.name, municipality: "Teststad" });
    expect(book.lines[0]?.public_number).toBe(network.lines[0]!.public_number);
    expect(book.rides[0]).toMatchObject({ note: "B[31mtest", vehicle_number: "4021" });
  });

  // The tariff of a ride follows the age group of its day, so the client
  // keeps every group the Turfer chose, and forgets one that was wiped.
  it("keeps the age groups of the account, and forgets one that was wiped", async () => {
    const group = { id: playedId(60), age_group_code: "youth", valid_from: "2026-12-01", version: 60, deleted: false };
    const { api, client } = start({ ageGroups: [group] });

    expect((await client.load()).ageGroups).toEqual([group]);
    api.state.ageGroups = [{ ...group, deleted: true, version: 903 }];
    expect((await client.load()).ageGroups).toEqual([]);
  });

  // Rewards and tariffs change with a step of the admin, not with what the
  // Turfer does: read once, and again only after a read that failed.
  it("reads the rewards and the tariffs once, and tries again after a failure", async () => {
    const tariffs = { age_groups: [], products: [{ code: "single", kind: "single" as const, rides: null, period_months: null }], tariffs: [] };
    const reward = { id: playedId(70), code: "first_stop", name: { nl: "Eerste halte" }, explanation: null, rule: { type: "ride_count" as const, rides: 1 }, sort_order: 1 };
    const { api, client } = start({ rewards: [reward], tariffs });
    api.hooks.before = (request) => (request.url === "/v1/tariffs" ? "offline" : undefined);

    expect(await codeOf(client.shared())).toBe("unreachable");
    delete api.hooks.before;
    const shared = await client.shared();
    await client.shared();

    expect(shared).toEqual({ rewards: [reward], tariffs });
    expect(asked(api).filter((call) => call === "GET /v1/tariffs")).toHaveLength(2);
    expect(asked(api).filter((call) => call === "GET /v1/rewards")).toHaveLength(2);
  });

  // As on the server: shared data, but only for a signed-in Turfer.
  it("gets no shared data without a session", async () => {
    const { api, client } = start({ signedIn: false });
    for (const url of ["/v1/rewards", "/v1/tariffs"]) {
      expect([url, api.handle({ method: "GET", url })]).toEqual([url, expect.objectContaining({ status: 401, body: { code: "unauthenticated" } })]);
    }

    expect(await codeOf(client.shared())).toBe("unauthenticated");
    // Signed in again, it asks again.
    api.state.signedIn = true;
    expect((await client.shared()).rewards).toEqual([]);
  });

  // A page that stays open is older than the server it talks to. A reward
  // with a rule type that came since is left out, as the server leaves out
  // what its own version cannot read: one such reward broke the whole list,
  // and with it the statistics and the payback screen.
  it("leaves out a reward whose rule type this version does not know, and keeps the others", async () => {
    const tariffs = { age_groups: [], products: [], tariffs: [] };
    const reward = { id: playedId(70), code: "first_stop", name: { nl: "Eerste halte" }, explanation: null, rule: { type: "ride_count" as const, rides: 1 }, sort_order: 1 };
    const later = { ...reward, id: playedId(71), code: "night_owl", rule: { type: "night_ride", after: "23:00" }, sort_order: 2 };
    const { api, client } = start({ rewards: [reward], tariffs });
    api.hooks.after = (request, given) => (request.url === "/v1/rewards" ? { status: 200, body: [later, ...(given.body as unknown[])] } : undefined);

    expect((await client.shared()).rewards).toEqual([reward]);
  });

  // Only the rule may be of a later version: a rule of a known type that
  // breaks its own limits is a fault of the server, as is any other field.
  it("refuses a reward whose rule is of a known type and does not fit it", async () => {
    const reward = { id: playedId(70), code: "first_stop", name: { nl: "Eerste halte" }, explanation: null, rule: { type: "ride_count", rides: 0 }, sort_order: 1 };
    const { api, client } = start();
    api.hooks.before = (request) => (request.url === "/v1/rewards" ? { status: 200, body: [reward] } : undefined);

    // Refused, not read: codeOf alone could not tell the two apart.
    await expect(client.shared()).rejects.toBeInstanceOf(Error);
    expect(await codeOf(client.shared())).toBe("internal_error");
  });

  it("refuses shared data that does not fit its schema", async () => {
    const { api, client } = start();
    api.hooks.before = (request) => (request.url === "/v1/rewards" ? { status: 200, body: [{ code: "first_stop" }] } : undefined);

    expect(await codeOf(client.shared())).toBe("internal_error");
  });

  // An answer that was slow must not put an older row over a newer one.
  it("never puts an older version of a row over a newer one", async () => {
    const { api, client } = start();
    await client.load();
    const ride = client.book().rides[0];
    if (!ride) throw new Error("No ride");
    const tombstone = await client.wipeRide(ride);
    // The list of changes as it was before the wipe arrives late.
    api.hooks.before = (request) =>
      request.url.startsWith("/v1/changes")
        ? { status: 200, body: { cursor: 102, me: null, rides: [ride], line_colors: [], wallet: [], lines: [], stops: [], routes: [], segments: [], age_groups: [] } }
        : undefined;

    await client.load();

    expect(client.ride(ride.id)).toEqual(tombstone);
    expect(client.book().rides).toEqual([]);
  });

  // Two lists of changes may cross: the one that was asked first can come
  // last. The next question starts where the newest answer ended.
  it("never moves its cursor back for an answer that comes late", async () => {
    const { api, client } = start();
    await client.load();
    await client.putLine(playedId(901), { public_number: "44", mode: "bus", base_version: 0 });
    await client.load();
    api.hooks.before = (request) =>
      request.url.startsWith("/v1/changes")
        ? { status: 200, body: { cursor: 102, me: null, rides: [], line_colors: [], wallet: [], lines: [], stops: [], routes: [], segments: [], age_groups: [] } }
        : undefined;
    await client.load();
    delete api.hooks.before;

    await client.load();

    expect(asked(api).filter((call) => call.startsWith("GET"))).toEqual([
      "GET /v1/changes?since=0",
      "GET /v1/changes?since=102",
      "GET /v1/changes?since=103",
      "GET /v1/changes?since=103",
    ]);
  });

  // A screen names the version of the colour row it saw. Without one it saw
  // none: version 0, never the newest the client learnt since, or a colour
  // that another device chose meanwhile would be overwritten without a word
  // (api/client.md, rule 2). A new row comes on version 0 all the same.
  it("writes the colour of a line on version 0 unless a screen names the version it saw", async () => {
    const { api, client } = start();
    await client.load();
    const before = client.book().colours.get(lines.three.id);

    expect(await codeOf(client.paintLine(lines.three.id, "#E40521"))).toBe("version_conflict");
    await client.paintLine(lines.seventy.id, "#15882E");

    expect(api.calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([
      { color: "#E40521", base_version: 0 },
      { color: "#15882E", base_version: 0 },
    ]);
    expect([...client.book().colours]).toEqual([
      [lines.three.id, before],
      [lines.seventy.id, "#15882E"],
    ]);
  });

  // A screen that showed a colour writes on the version it saw: another
  // device that changed the colour meanwhile meets a conflict, not an
  // overwrite (review of Codex on turfer#58).
  it("writes the colour of a line on the version a screen saw, and keeps a wiped one", async () => {
    const { api, client } = start();
    await client.load();
    const seen = client.colour(lines.three.id)?.version;
    // Another device paints the line meanwhile.
    const other = api.handle({ method: "PUT", url: `/v1/line-colors/${lines.three.id}`, body: { color: "#15882E", base_version: 50 } });
    await client.load();

    expect(await codeOf(client.paintLine(lines.three.id, "#E40521", seen))).toBe("version_conflict");
    expect(api.state.lineColors[0]?.color).toBe("#15882E");
    const painted = await client.paintLine(lines.three.id, "#E40521", (other as { body: { version: number } }).body.version);
    expect(painted).toMatchObject({ line_id: lines.three.id, color: "#E40521" });
    expect(client.colour(lines.three.id)).toEqual(painted);
    expect(client.colour(lines.seventy.id)).toBeUndefined();
  });

  it("makes a line and a stop, and has them in the book at once", async () => {
    const { client } = start();
    await client.load();

    const line = await client.putLine(playedId(901), { public_number: "44", mode: "bus", base_version: 0 });
    const stop = await client.putStop(playedId(902), { name: "Teststad Park", municipality: null, base_version: 0 });

    expect(client.book().lines).toContainEqual(line);
    expect(client.book().stops).toContainEqual(stop);
  });

  // A line or a stop that no route or ride uses (step 3.9): wiped on the
  // version the screen saw, and gone from the book at once.
  it("wipes a line and a stop on the version it has, and keeps their tombstones", async () => {
    const { api, client } = start();
    await client.load();
    const line = await client.putLine(playedId(904), { public_number: "44", mode: "bus", base_version: 0 });
    const stop = await client.putStop(playedId(905), { name: "Teststad Park", municipality: null, base_version: 0 });
    if (line.deleted || stop.deleted) throw new Error("Wiped already");

    const lineGone = await client.wipeLine(line);
    const stopGone = await client.wipeStop(stop);

    expect(asked(api).slice(-2)).toEqual([
      `DELETE /v1/lines/${line.id}?base_version=${String(line.version)}`,
      `DELETE /v1/stops/${stop.id}?base_version=${String(stop.version)}`,
    ]);
    expect(lineGone).toEqual({ id: line.id, version: stop.version + 1, deleted: true });
    // A stop names the segments its wipe took along: none here.
    expect(stopGone).toEqual({ id: stop.id, version: stop.version + 2, deleted: true, segments: [] });
    expect(client.book().lines.map((each) => each.id)).not.toContain(line.id);
    expect(client.book().stops.map((each) => each.id)).not.toContain(stop.id);
    // Brought back on the version of its tombstone: the same row.
    const back = await client.putLine(line.id, { public_number: "44", mode: "bus", base_version: lineGone.version });
    expect(client.book().lines).toContainEqual(back);
  });

  it("makes a route, changes its stops and wipes it on the version it has", async () => {
    const { api, client } = start();
    await client.load();
    const id = playedId(903);

    const made = await client.putRoute(id, { line_id: lines.three.id, stop_ids: [stops.station.id, stops.market.id], base_version: 0 });
    const order = [stops.station.id, stops.church.id, stops.market.id];
    const changed = await client.putRoute(id, { line_id: lines.three.id, stop_ids: order, base_version: made.version });
    if (changed.deleted) throw new Error("The route was wiped");
    expect(client.book().routes).toEqual([changed]);
    const tombstone = await client.wipeRoute(changed);

    expect(asked(api).slice(-3)).toEqual([`PUT /v1/routes/${id}`, `PUT /v1/routes/${id}`, `DELETE /v1/routes/${id}?base_version=${String(changed.version)}`]);
    expect(changed.stop_ids).toEqual(order);
    // Only which route, its version and that it is wiped: nothing it held.
    expect(tombstone).toEqual({ id, version: changed.version + 1, deleted: true });
    expect(client.book().routes).toEqual([]);
  });

  // A pair of stops has one segment, kept after a wipe: a new write builds on
  // the version of its tombstone, or the server answers version_conflict.
  it("writes a segment by its two stops, and keeps a wiped one to write on its version", async () => {
    const { api, client } = start();
    await client.load();

    const made = await client.putSegment(stops.market.id, stops.station.id, { distance_m: 600, duration_s: 0, base_version: 0 });
    if (made.deleted) throw new Error("The segment was wiped");
    expect(client.book().segments).toEqual([made]);
    expect(client.segment(stops.station.id, stops.market.id)).toEqual(made);
    const tombstone = await client.wipeSegment(made);

    expect(asked(api).slice(-2)).toEqual([
      `PUT /v1/segments/${stops.market.id}/${stops.station.id}`,
      `DELETE /v1/segments/${made.stop_a_id}/${made.stop_b_id}?base_version=${String(made.version)}`,
    ]);
    expect(client.book().segments).toEqual([]);
    expect(tombstone).toEqual({ stop_a_id: made.stop_a_id, stop_b_id: made.stop_b_id, version: made.version + 1, deleted: true });
    expect(client.segment(stops.market.id, stops.station.id)).toEqual(tombstone);
    const back = await client.putSegment(stops.station.id, stops.market.id, { distance_m: 700, duration_s: 60, base_version: tombstone.version });
    expect(client.book().segments).toEqual([back]);
    expect(client.segment(stops.station.id, stops.church.id)).toBeUndefined();
  });
});

// Two reads a screen needs both of (Statistieken, Terugverdienen): a
// session that is gone wins over any other failure, and is known at once,
// whatever the other read still does (review of CodeRabbit on turfer#103).
describe("two reads at once", () => {
  const never = new Promise<never>(() => undefined);

  it("gives the sign-in at once, while the other read is still on its way", async () => {
    expect(await codeOf(readBoth(Promise.reject(new ApiFailure("unauthenticated")), never))).toBe("unauthenticated");
    expect(await codeOf(readBoth(never, Promise.reject(new ApiFailure("unauthenticated"))))).toBe("unauthenticated");
  });

  it("gives the sign-in over a failure that came first", async () => {
    let fail: (error: unknown) => void = () => undefined;
    const late = new Promise<never>((_, reject) => (fail = reject));
    const reading = codeOf(readBoth(Promise.reject(new ApiFailure("unreachable")), late));
    fail(new ApiFailure("unauthenticated"));
    expect(await reading).toBe("unauthenticated");
  });

  it("gives the first failure when nobody is signed out, and both answers when they come", async () => {
    expect(await codeOf(readBoth(Promise.reject(new ApiFailure("internal_error")), Promise.resolve(2)))).toBe("internal_error");
    expect(await readBoth(Promise.resolve(1), Promise.resolve("two"))).toEqual([1, "two"]);
  });
});

describe("who hears that the book changed", () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("is told once for all the rows one answer brought, and after a write that came through", async () => {
    const { client } = start();
    const heard = vi.fn();
    client.onChange(heard);
    await client.load();
    await settled();
    expect(client.book().lines.length + client.book().stops.length).toBeGreaterThan(2);
    expect(heard).toHaveBeenCalledTimes(1);

    await client.putLine(playedId(960), { public_number: "9", mode: "bus", base_version: 0 });
    await settled();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("is told nothing by a read that brought nothing new, or once it stopped hearing", async () => {
    const { client } = start();
    await client.load();
    const heard = vi.fn();
    const stop = client.onChange(heard);
    await client.load();
    await settled();
    expect(heard).not.toHaveBeenCalled();

    stop();
    await client.putLine(playedId(960), { public_number: "9", mode: "bus", base_version: 0 });
    await settled();
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("the export and the import", () => {
  it("reads the account's file, and checks it with the schema of the format", async () => {
    const { api, client } = start();
    const file = await client.exportFile();

    expect(file).toMatchObject({ format: "turfer", version: 1 });
    expect(file.rides.map((ride) => ride.id)).toEqual([rideOf(1).id]);
    expect(asked(api)).toEqual(["GET /v1/export"]);
  });

  it("asks for a preview and sends the import with the choices made, and reads again after it", async () => {
    const { api, client } = start();
    await client.load();
    const file = await client.exportFile();
    const other = { ...file, rides: file.rides.map((ride) => ({ ...ride, id: playedId(950), note: "Uit het bestand" })) };
    const told = await client.previewImport(other, []);
    const choice = told.conflicts.map(({ ride_id, version }) => ({ ride_id, version }));
    const done = await client.importFile(other, choice, told.cursor);

    expect(told.counts.rides).toMatchObject({ kept: 1 });
    expect(told.cursor).toBeGreaterThan(0);
    expect(done.counts.rides).toMatchObject({ replaced: 1 });
    // The import names the cursor of the account its preview looked at.
    expect(api.calls.filter((call) => call.method === "POST").map((call) => [call.url, call.body])).toEqual([
      ["/v1/import/preview", { file: other, keep_file: [] }],
      ["/v1/import", { file: other, keep_file: choice, base_cursor: told.cursor }],
    ]);
    // The import changed the account: the book has it at once.
    expect(client.book().rides[0]!.note).toBe("Uit het bestand");
  });

  it("gives the code of a refused import", async () => {
    const { client } = start();

    expect(await codeOf(client.previewImport({ app: "another-app" }, []))).toBe("import_file_invalid");
    expect(await codeOf(client.importFile({ format: "turfer", version: 2 }, [], 0))).toBe("import_version_unsupported");
  });

  // The account changed since the preview: the import is refused, and the
  // book is as the account is.
  it("gives version_conflict for an import on the cursor of an account that changed since", async () => {
    const { api, client } = start();
    await client.load();
    const file = await client.exportFile();
    const told = await client.previewImport(file, []);
    await client.putLine(playedId(960), { public_number: "9", mode: "bus", base_version: 0 });

    expect(await codeOf(client.importFile(file, [], told.cursor))).toBe("version_conflict");
    expect(api.calls.at(-1)).toMatchObject({ url: "/v1/import", body: { base_cursor: told.cursor } });
  });
});

describe("a refusal of the API", () => {
  const write = { ...rideOf(1), base_version: 0 };

  it("comes back as the code of the server", async () => {
    const { client } = start();
    await client.load();

    expect(await codeOf(client.putRide(playedId(950), { ...write, service_date: "2026-12-22" }))).toBe("ride_in_future");
    expect(await codeOf(client.putRide(playedId(950), { ...write, to_stop_id: stops.church.id }))).toBe("ride_departure_taken");
  });

  it("is unreachable when no answer comes at all", async () => {
    const { api, client } = start();
    api.hooks.before = () => "offline";

    const error: unknown = await client.load().catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(ApiFailure);
    expect(failureOf(error)).toBe("unreachable");
  });

  // Four cases, each with its own code: no answer at all, an answer that is
  // no answer of the API, an answer of the API that does not fit, and a
  // refusal of the API.
  it("is a fault of the server when a proxy answers with a page of its own", async () => {
    const { api, client } = start();
    api.hooks.before = () => ({ status: 502, body: "<html><body>Bad Gateway</body></html>", html: true });
    // As a proxy gives it: HTML, no JSON.
    const page = await playedFetch(api)("/v1/changes?since=0");
    expect([page.status, page.headers.get("content-type"), await page.text()]).toEqual([502, "text/html", "<html><body>Bad Gateway</body></html>"]);
    expect(await codeOf(client.load())).toBe("internal_error");

    api.hooks.before = () => ({ status: 200, body: "<html><body>Even geduld</body></html>", html: true });
    expect(await codeOf(client.load())).toBe("internal_error");

    api.hooks.before = () => ({ status: 502, body: "Bad Gateway" });
    expect(await codeOf(client.load())).toBe("internal_error");
  });

  it("is a fault of the server when the answer does not fit the schema of the API", async () => {
    const { api, client } = start();
    api.hooks.before = () => ({ status: 200, body: { cursor: "nothing" } });
    expect(await codeOf(client.load())).toBe("internal_error");

    delete api.hooks.before;
    await client.load();
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 200, body: { ...rideOf(1), version: "new" } } : undefined);
    expect(await codeOf(client.putRide(rideOf(1).id, { ...write, base_version: 101 }))).toBe("internal_error");
    // What did not fit is not kept.
    expect(client.ride(rideOf(1).id)?.version).toBe(101);

    api.hooks.before = () => ({ status: 409, body: { code: "no_such_code" } });
    expect(await codeOf(client.load())).toBe("internal_error");
  });
});
