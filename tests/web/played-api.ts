// The API of Turfer, played for the tests of the web app: the answers of /v1
// for one invented Turfer, kept in memory. It checks what the page sends with
// the same schemas as the server, and follows the same rules: a version per
// row, tombstones, and the four rules for rides with their own codes. The
// real server has its own tests (tests/database/rides-api.test.ts); this only
// stands in for it where a browser has no session.
import {
  type ErrorCode,
  type Line,
  type LineColor,
  LineColorWrite,
  LineWrite,
  type Me,
  MeWrite,
  type ProfileAgeGroup,
  Reward,
  type Ride,
  RideWrite,
  type Route,
  type Segment,
  type Stop,
  StopWrite,
  type Tariffs,
  Uuid,
  type WalletItem,
  returnAddress,
  ruleOf,
  sameStop,
} from "@turfer/core";

export interface PlayedRequest {
  method: string;
  // The path with its query: /v1/rides/…?base_version=3.
  url: string;
  body?: unknown;
}

export interface PlayedAnswer {
  status: number;
  body: unknown;
  // A page that is no answer of the API, such as the error page of a proxy:
  // the body is its HTML.
  html?: true;
}

export interface PlayedState {
  signedIn: boolean;
  // Where the browser comes back after the sign-in it started, if it did.
  returnTo: string | null;
  me: Me;
  rides: Ride[];
  lines: Line[];
  stops: Stop[];
  routes: Route[];
  segments: Segment[];
  lineColors: LineColor[];
  wallet: WalletItem[];
  ageGroups: ProfileAgeGroup[];
  // Shared data, the same for every Turfer, as the admin wrote it.
  rewards: Reward[];
  tariffs: Tariffs;
}

export interface PlayedOptions extends Partial<PlayedState> {
  // Today in Brussels, as the server's clock has it.
  today: string;
  ridesPerDay?: number;
}

const refuse = (status: number, code: ErrorCode): PlayedAnswer => ({ status, body: { code } });

class Refusal extends Error {
  readonly answer: PlayedAnswer;

  constructor(answer: PlayedAnswer) {
    super("refused");
    this.answer = answer;
  }
}

interface Versioned {
  version: number;
  deleted: boolean;
}

export const playedId = (n: number) => `0190c8a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export function playedApi({ today, ridesPerDay = 10, ...seed }: PlayedOptions) {
  const state: PlayedState = {
    signedIn: true,
    returnTo: null,
    me: { locale: "nl", theme: "system", share_dashboard: false, version: 1 },
    rides: [],
    lines: [],
    stops: [],
    routes: [],
    segments: [],
    lineColors: [],
    wallet: [],
    ageGroups: [],
    rewards: [],
    tariffs: { age_groups: [], products: [], tariffs: [] },
    // A copy: what one test writes must not be there for the next.
    ...structuredClone(seed),
  };
  // One clock for every write of the account, above every version handed in.
  const versions = [state.rides, state.lines, state.stops, state.routes, state.segments, state.lineColors, state.wallet, state.ageGroups].flatMap((rows) =>
    rows.map((row) => row.version),
  );
  let clock = Math.max(state.me.version, ...versions);
  const calls: PlayedRequest[] = [];
  // What a test lets the server do instead: an answer of its own, or
  // "offline" for a request that never arrives.
  // After: the server did the work, and the test decides what comes back,
  // such as nothing at all for an answer that got lost on the way.
  // Wait: the request arrives only once the promise is kept, for an answer
  // that comes after the visitor went on.
  const hooks: {
    before?: (request: PlayedRequest) => PlayedAnswer | "offline" | undefined;
    after?: (request: PlayedRequest, answer: PlayedAnswer) => PlayedAnswer | "offline" | undefined;
    wait?: (request: PlayedRequest) => Promise<void> | undefined;
  } = {};

  const parsed = <T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: unknown[] } } }, value: unknown): T => {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    const rule = (result.error.issues as Parameters<typeof ruleOf>[0][]).map(ruleOf).find(Boolean);
    throw new Refusal(refuse(400, rule ?? "validation_failed"));
  };

  // As putVersioned on the server.
  function put<R extends Versioned>(current: R | undefined, baseVersion: number, same: (row: R) => boolean, create: () => R, change: (row: R) => R): R {
    if (!current) {
      if (baseVersion !== 0) throw new Refusal(refuse(404, "not_found"));
      return create();
    }
    if (current.version !== baseVersion) {
      if (!current.deleted && same(current)) return current;
      throw new Refusal(refuse(409, "version_conflict"));
    }
    return change(current);
  }

  const live = <R extends { id: string; deleted: boolean }>(rows: R[], id: string) => rows.some((row) => row.id === id && !row.deleted);
  const replace = <R>(rows: R[], is: (row: R) => boolean, next: R) => {
    const at = rows.findIndex(is);
    if (at < 0) rows.push(next);
    else rows[at] = next;
    return next;
  };

  function putRide(id: string, raw: unknown): Ride {
    const body = parsed(RideWrite, raw);
    if (body.service_date > today) throw new Refusal(refuse(400, "ride_in_future"));
    const current = state.rides.find((ride) => ride.id === id);
    const { base_version, ...values } = body;
    const fields = Object.keys(values) as (keyof typeof values)[];
    const check = (onto: Ride | undefined) => {
      const references = live(state.lines, body.line_id) && live(state.stops, body.from_stop_id) && live(state.stops, body.to_stop_id);
      // A product that was wiped is still a row: the server takes it.
      const product = body.wallet_item_id === null || state.wallet.some((item) => item.id === body.wallet_item_id);
      const route = body.route_id === null || body.route_id === onto?.route_id || live(state.routes, body.route_id);
      if (!references || !product || !route) throw new Refusal(refuse(400, "reference_not_found"));
      const others = state.rides.filter((ride) => ride.id !== id && !ride.deleted && ride.service_date === body.service_date);
      if ((!onto || onto.deleted || onto.service_date !== body.service_date) && others.length >= ridesPerDay) {
        throw new Refusal(refuse(409, "ride_day_full"));
      }
      if (body.planned_departure !== null && others.some((ride) => ride.planned_departure === body.planned_departure)) {
        throw new Refusal(refuse(409, "ride_departure_taken"));
      }
    };
    const write = (onto: Ride | undefined): Ride => {
      check(onto);
      return replace(state.rides, (ride) => ride.id === id, {
        ...values,
        id,
        distance_source: body.distance_m === null ? null : "manual",
        note_unreadable: false,
        version: ++clock,
        deleted: false,
      });
    };
    return put(current, base_version, (ride) => fields.every((field) => ride[field] === values[field]), () => write(undefined), write);
  }

  function wipeRide(id: string, baseVersion: number): Ride {
    const current = state.rides.find((ride) => ride.id === id);
    if (!current) throw new Refusal(refuse(404, "not_found"));
    if (current.deleted) return current;
    if (current.version !== baseVersion) throw new Refusal(refuse(409, "version_conflict"));
    return replace(state.rides, (ride) => ride.id === id, { ...current, version: ++clock, deleted: true });
  }

  function putLine(id: string, raw: unknown): Line {
    const { base_version, ...values } = parsed(LineWrite, raw);
    const write = (): Line => replace(state.lines, (line) => line.id === id, { ...values, id, version: ++clock, deleted: false });
    return put(
      state.lines.find((line) => line.id === id),
      base_version,
      (line) => line.public_number === values.public_number && line.mode === values.mode,
      write,
      write,
    );
  }

  function putStop(id: string, raw: unknown): Stop {
    const { base_version, ...values } = parsed(StopWrite, raw);
    const write = (): Stop => {
      if (state.stops.some((stop) => stop.id !== id && !stop.deleted && sameStop(stop, values))) throw new Refusal(refuse(409, "stop_name_taken"));
      return replace(state.stops, (stop) => stop.id === id, { ...values, id, version: ++clock, deleted: false });
    };
    return put(
      state.stops.find((stop) => stop.id === id),
      base_version,
      (stop) => stop.name === values.name && stop.municipality === values.municipality,
      write,
      write,
    );
  }

  function putLineColor(lineId: string, raw: unknown): LineColor {
    const { base_version, color } = parsed(LineColorWrite, raw);
    if (!live(state.lines, lineId)) throw new Refusal(refuse(404, "not_found"));
    const write = (): LineColor => replace(state.lineColors, (row) => row.line_id === lineId, { line_id: lineId, color, version: ++clock, deleted: false });
    return put(
      state.lineColors.find((row) => row.line_id === lineId),
      base_version,
      (row) => row.color === color,
      write,
      write,
    );
  }

  function answer({ method, url, body }: PlayedRequest): unknown {
    const { pathname, searchParams } = new URL(url, "http://turfer.invalid");
    const [, version, resource, key] = pathname.split("/");
    if (version !== "v1") throw new Refusal(refuse(404, "not_found"));
    const route = `${method} /v1/${resource ?? ""}${key === undefined ? "" : "/:id"}`;
    if (route === "GET /v1/session") return { signed_in: state.signedIn };
    if (pathname === "/v1/auth/sign-out" && method === "POST") {
      state.signedIn = false;
      return { success: true };
    }
    // As the server: it comes back to the path of a screen, and to /app for
    // anything else that was named. The address at Google is invented.
    if (pathname === "/v1/auth/sign-in/social" && method === "POST") {
      state.returnTo = returnAddress(body);
      return { url: "https://provider.example/authorize?client_id=invented", redirect: true };
    }
    if (!state.signedIn) throw new Refusal(refuse(401, "unauthenticated"));
    // Shared data is the same for everyone, but only for a signed-in Turfer,
    // as on the server. The state holds the active rewards only; the server
    // leaves the others out, and also one whose rule this version cannot
    // read.
    if (route === "GET /v1/rewards") return state.rewards.filter((reward) => Reward.safeParse(reward).success).sort((a, b) => a.sort_order - b.sort_order);
    if (route === "GET /v1/tariffs") return state.tariffs;
    const id = key === undefined ? "" : parsed(Uuid, key);
    switch (route) {
      case "GET /v1/me":
        return state.me;
      case "PUT /v1/me": {
        const { theme, base_version } = parsed(MeWrite, body);
        if (base_version !== state.me.version) throw new Refusal(refuse(409, "version_conflict"));
        state.me = { ...state.me, theme, version: ++clock };
        return state.me;
      }
      case "GET /v1/changes": {
        const since = Number(searchParams.get("since"));
        if (!Number.isInteger(since) || since < 0) throw new Refusal(refuse(400, "validation_failed"));
        const after = <R extends { version: number }>(rows: R[]) => rows.filter((row) => row.version > since).sort((a, b) => a.version - b.version);
        return {
          cursor: clock,
          me: state.me.version > since ? state.me : null,
          rides: after(state.rides),
          line_colors: after(state.lineColors),
          wallet: after(state.wallet),
          lines: after(state.lines),
          stops: after(state.stops),
          routes: after(state.routes),
          segments: after(state.segments),
          age_groups: after(state.ageGroups),
        };
      }
      case "PUT /v1/rides/:id":
        return putRide(id, body);
      case "DELETE /v1/rides/:id":
        return wipeRide(id, Number(searchParams.get("base_version")));
      case "PUT /v1/lines/:id":
        return putLine(id, body);
      case "PUT /v1/stops/:id":
        return putStop(id, body);
      case "PUT /v1/line-colors/:id":
        return putLineColor(id, body);
      default:
        throw new Refusal(refuse(404, "not_found"));
    }
  }

  return {
    state,
    calls,
    hooks,
    // Every write the page sent, as "PUT /v1/rides/…".
    writes: () => calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.url}`),
    handle(request: PlayedRequest): PlayedAnswer | "offline" {
      calls.push(request);
      const instead = hooks.before?.(request);
      if (instead !== undefined) return instead;
      let given: PlayedAnswer;
      try {
        given = { status: 200, body: answer(request) };
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        given = error.answer;
      }
      return hooks.after?.(request, given) ?? given;
    },
  };
}

export type PlayedApi = ReturnType<typeof playedApi>;

// The played API as the fetch of a page under test.
export function playedFetch(api: PlayedApi): typeof fetch {
  return async (input, init) => {
    const address = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const request = new Request(new URL(address, "http://turfer.invalid"), init);
    const { pathname, search } = new URL(request.url);
    const text = await request.text();
    const played = { method: request.method, url: `${pathname}${search}`, ...(text === "" ? {} : { body: JSON.parse(text) as unknown }) };
    await api.hooks.wait?.(played);
    const answer = api.handle(played);
    if (answer === "offline") throw new TypeError("Failed to fetch");
    if (answer.html) return new Response(String(answer.body), { status: answer.status, headers: { "content-type": "text/html" } });
    return Response.json(answer.body, { status: answer.status });
  };
}
