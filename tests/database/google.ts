// Sign-in with Google in a test: Google's token endpoint is played here, so no
// request leaves the machine. The browser is a cookie jar. Made-up accounts.
import { randomBytes } from "node:crypto";
import type { InjectOptions, LightMyRequestResponse } from "fastify";
import { inventedEnv } from "../config-fixture.ts";
import { expectHostCookies } from "../http/cookies.ts";

export const origin = inventedEnv.APP_URL;

// What Better Auth asks Google's token endpoint: a code for tokens. Google's
// addresses live in the library, so the stand-in knows the request by its
// content and answers every call the server makes.
export const isTokenRequest = (body: string) => new URLSearchParams(body).get("grant_type") === "authorization_code";

export interface Identity {
  sub: string;
  email: string;
  name: string;
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

// Answers a code that it handed out with tokens for that identity, as Google
// does. The ID token is not signed: in this flow the server gets it straight
// from Google over TLS, and Better Auth only reads it.
export function fakeGoogle() {
  const identities = new Map<string, Identity>();
  const requests: Request[] = [];

  const base: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const body = await request.text();
    if (request.method !== "POST" || !isTokenRequest(body)) return new Response("Not a token request", { status: 500 });
    const code = new URLSearchParams(body).get("code") ?? "";
    const identity = identities.get(code);
    if (!identity) return Response.json({ error: "invalid_grant" }, { status: 400 });
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      aud: inventedEnv.GOOGLE_CLIENT_ID,
      sub: identity.sub,
      email: identity.email,
      email_verified: true,
      name: identity.name,
      picture: "https://pictures.invalid/profile.png",
      iat: now,
      exp: now + 3600,
    };
    return Response.json({
      access_token: "invented-access-token",
      refresh_token: "invented-refresh-token",
      expires_in: 3599,
      scope: "openid email profile",
      token_type: "Bearer",
      id_token: `${part({ alg: "RS256", kid: "invented" })}.${part(claims)}.c2lnbmF0dXJl`,
    });
  };

  return {
    base,
    requests,
    codeFor(identity: Identity) {
      const code = randomBytes(12).toString("hex");
      identities.set(code, identity);
      return code;
    },
  };
}

export type FakeGoogle = ReturnType<typeof fakeGoogle>;

// A browser: it keeps the cookies it gets and sends them back.
export class Browser {
  readonly jar = new Map<string, string>();

  headers(extra: Record<string, string> = {}): Record<string, string> {
    if (this.jar.size === 0) return extra;
    return { cookie: [...this.jar].map(([name, value]) => `${name}=${value}`).join("; "), ...extra };
  }

  take(response: LightMyRequestResponse): void {
    for (const cookie of response.cookies) {
      const gone = cookie.value === "" || cookie.maxAge === 0 || (cookie.expires !== undefined && cookie.expires <= new Date());
      if (gone) this.jar.delete(cookie.name);
      else this.jar.set(cookie.name, cookie.value);
    }
  }
}

interface Injector {
  inject(options: InjectOptions): Promise<LightMyRequestResponse>;
}

// The two yeses of a registration, which a first sign-in needs to make an
// account (step 4.1). The rounds below send them unless a test says
// otherwise: most tests start from an empty database.
export const agreement = { accepted_terms: true, at_least_13: true } as const;

// The whole round: the button, Google, and back to Turfer. The start of the
// sign-in sends a body as JSON, as the page sends the address to come back
// to; with the agreement unless the test passes agreed: false. Every cookie
// on the way goes through the one check of the cookies of sign-in.
export async function signIn(
  app: Injector,
  google: FakeGoogle,
  identity: Identity,
  browser = new Browser(),
  extra: Record<string, string> = {},
  body?: object,
  { agreed = true }: { agreed?: boolean } = {},
) {
  const sent = agreed ? { ...agreement, ...body } : body;
  const start = await app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/social",
    headers: browser.headers({ origin, ...extra, ...(sent ? { "content-type": "application/json" } : {}) }),
    ...(sent ? { payload: sent } : {}),
  });
  browser.take(start);
  const authorize = new URL(start.json<{ url: string }>().url);
  const state = authorize.searchParams.get("state") ?? "";
  const code = google.codeFor(identity);
  const back = await app.inject({
    method: "GET",
    url: `/v1/auth/callback/google?code=${code}&state=${encodeURIComponent(state)}`,
    headers: browser.headers(extra),
  });
  browser.take(back);
  expectHostCookies(start, back);
  return { start, back, browser, authorize, code };
}

// Signing out, as the page does it, through the same check of the cookies.
export async function signOut(app: Injector, browser: Browser): Promise<LightMyRequestResponse> {
  const out = await app.inject({ method: "POST", url: "/v1/auth/sign-out", headers: browser.headers({ origin }) });
  browser.take(out);
  expectHostCookies(out);
  return out;
}

export async function signedIn(app: Injector, browser: Browser): Promise<boolean> {
  const response = await app.inject({ method: "GET", url: "/v1/session", headers: browser.headers() });
  browser.take(response);
  return response.json<{ signed_in: boolean }>().signed_in;
}
