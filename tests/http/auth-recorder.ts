// A recorder around the handler of Better Auth: it keeps every request that
// Turfer hands to the library, as the library gets it. buildApp takes its
// watch as watchAuth. Turfer builds what the library gets, whatever the
// browser sent: the body comes from a schema of Turfer with only the fields
// a route needs, and a POST goes without a query, because the library reads
// names such as callbackURL from the query too and would follow them. The
// recorder shows what really went through, not what a test hopes.
import { expect } from "vitest";
import type { Auth } from "../../apps/server/src/auth/auth.ts";

type Handler = Auth["handler"];

export interface Recorded {
  method: string;
  url: URL;
  // The body as JSON, or undefined for a request without one.
  body: unknown;
}

export function authRecorder() {
  const requests: Recorded[] = [];
  const watch =
    (handler: Handler): Handler =>
    async (request) => {
      // A copy: the library reads the body of the request itself.
      const text = await request.clone().text();
      requests.push({ method: request.method, url: new URL(request.url), body: text === "" ? undefined : JSON.parse(text) });
      return handler(request);
    };
  return { requests, watch };
}

// Every POST the library got: no query, and a body with exactly the fields
// of its route, by the path under /v1/auth. A POST to a route that is not
// named fails as well.
export function expectPostsBuiltByTurfer(requests: readonly Recorded[], fields: Readonly<Record<string, readonly string[]>>): void {
  const posts = requests.filter((request) => request.method === "POST");
  expect(posts.length, "a POST to the library").toBeGreaterThan(0);
  for (const { url, body } of posts) {
    const path = url.pathname.replace(/^\/v1\/auth/, "");
    expect(url.search, `the query of POST ${path}`).toBe("");
    expect(Object.keys(fields), `a route named for POST ${path}`).toContain(path);
    const keys = typeof body === "object" && body !== null ? Object.keys(body).sort() : [];
    expect(keys, `the fields of POST ${path}`).toEqual([...(fields[path] ?? [])].sort());
  }
}
