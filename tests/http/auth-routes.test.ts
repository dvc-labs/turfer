// How Turfer passes an answer of Better Auth on: a code of its own, the
// cookies and the redirect of the library, and since step 4.1 the
// Retry-After of a 503, the refusal of a full limit on hashes.
import { type FastifyInstance, fastify } from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { addAuthRoutes } from "../../apps/server/src/auth/routes.ts";

const origin = "http://127.0.0.1:8080";
const answering = (response: () => Response) => ({ handler: () => Promise.resolve(response()) });
const apps: FastifyInstance[] = [];
afterAll(async () => {
  for (const app of apps) await app.close();
});

function served(response: () => Response) {
  const app = fastify();
  apps.push(app);
  addAuthRoutes(app, answering(response), origin);
  return app;
}

describe("an answer of the library", () => {
  it("passes a 503 on as server_busy, with its Retry-After", async () => {
    const app = served(() => Response.json({ code: "server_busy", message: "Too many passwords are hashed at once" }, { status: 503, headers: { "retry-after": "5" } }));

    const response = await app.inject({ method: "POST", url: "/v1/auth/sign-out", headers: { origin } });

    expect([response.statusCode, response.json()]).toEqual([503, { code: "server_busy" }]);
    expect(response.headers["retry-after"]).toBe("5");
  });

  it("passes no Retry-After on with any other answer", async () => {
    const app = served(() => Response.json({ code: "FORBIDDEN" }, { status: 403, headers: { "retry-after": "5" } }));

    const response = await app.inject({ method: "POST", url: "/v1/auth/sign-out", headers: { origin } });

    expect([response.statusCode, response.json()]).toEqual([403, { code: "forbidden" }]);
    expect(response.headers["retry-after"]).toBeUndefined();
  });
});

// The route of registration writes from warn up (L1 of the second external
// review of turfer#114): not Fastify's two lines for every request, which a
// wave of registrations doubled, but still a refusal of the library it
// warns about and every error. Fixed here, where its route is added, so no
// caller can add it without.
describe("the log of the route of registration", () => {
  it("keeps warnings and errors of the request, and drops the two lines of every request", async () => {
    const written: { level: number; msg: string }[] = [];
    const app = fastify({ logger: { level: "info", stream: { write: (line: string) => void written.push(JSON.parse(line) as { level: number; msg: string }) } } });
    apps.push(app);
    addAuthRoutes(app, answering(() => Response.json({})), origin, {
      "/sign-up/email": {
        handler: (request, reply) => {
          request.log.info("a line of the request");
          request.log.warn("a refusal of the library");
          request.log.error("an error");
          return reply.send({ next: "confirm_address" });
        },
      },
    });

    await app.inject({ method: "POST", url: "/v1/auth/sign-up/email", payload: {} });
    expect(written.map((line) => line.msg)).toEqual(["a refusal of the library", "an error"]);

    written.length = 0;
    await app.inject({ method: "POST", url: "/v1/auth/sign-out", payload: {} });
    expect(written.map((line) => line.msg)).toEqual(expect.arrayContaining(["incoming request", "request completed"]));
  });
});
