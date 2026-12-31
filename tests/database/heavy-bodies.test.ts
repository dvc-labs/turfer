// The real server, started as in the container with the heap of the
// Dockerfile, under the bodies that stopped it in the security review of
// phase 3 (H1): a few requests of 5 MiB full of {}, sent with a made-up
// session cookie by someone without an account, took more memory than the
// server has, and the process died. Now every such request is refused or
// answered, one large body is read at a time, and the server keeps
// answering. Since step 4.1 also under a wave of registrations, each of which
// hashes a password outside the heap.
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { importBodyLimit } from "../../apps/server/src/api/openapi.ts";
import { signUpBodyLimit } from "../../apps/server/src/auth/sign-up.ts";
import { defaultBodyLimit } from "../../apps/server/src/http/limits.ts";
import { type Env, freshDatabase } from "./harness.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const appUrl = "http://127.0.0.1:8080";

// Made-up settings, apart from the database. Nothing here reaches a real service.
const settings = {
  APP_URL: appUrl,
  ADMIN_URL: "http://127.0.0.1:8081",
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "1025",
  MAIL_FROM: "noreply@example.com",
  GOOGLE_CLIENT_ID: "invented-client-id",
  GOOGLE_CLIENT_SECRET: "invented-client-secret",
  GOOGLE_ALLOWED_SUB: "100000000000000000001",
  AUTH_SERVER_SECRET: "invented-server-secret-0123456789abcdefghijklmnop",
  AUTH_HMAC_KEY: "invented-hmac-key-0123456789abcdefghijklmnopqrstu",
  NOTE_KEYS: "1:invented-note-key-0123456789abcdefghijklmnopq",
  PASSWORD_PEPPERS: "1:invented-pepper-0123456789abcdefghijklmnopqrstu",
};

// The heap the container gives the server, read from the Dockerfile.
const heapFlag = /--max-old-space-size=\d+/.exec(readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8"))?.[0];

// A session cookie of the right shape that no server signed.
const madeUpCookie = `__Host-turfer.session_token=x.${"A".repeat(43)}=`;
const headers = { origin: appUrl, "content-type": "application/json", cookie: madeUpCookie };

let env: Env | undefined;
let server: ChildProcess | undefined;
// A process that a signal stopped, as after running out of memory, has no
// exit code but a signal.
const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

afterEach(async () => {
  if (server && running(server)) {
    const exited = new Promise((resolve) => server?.once("exit", resolve));
    server.kill("SIGKILL");
    await exited;
  }
  server = undefined;
  await env?.drop();
  env = undefined;
});

async function start(database: Env) {
  // No call leaves the machine: the check of breaches is answered by
  // no-calls-out.ts, loaded before the server.
  const child = spawn(process.execPath, [heapFlag ?? "", "--import", "./tests/database/no-calls-out.ts", "apps/server/src/index.ts"], {
    cwd: root,
    env: { ...settings, DATABASE_URL: database.url("turfer_app"), AUTH_DATABASE_URL: database.url("turfer_auth") },
  });
  server = child;
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  for (let waited = 0; !output.includes("Server listening at"); waited += 50) {
    if (!running(child) || waited > 30_000) throw new Error(`The server did not start:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { child, output: () => output };
}

// The status of each answer, or the error of a request that got none.
async function send(count: number, method: string, path: string, body: string): Promise<string[]> {
  return Promise.all(
    Array.from({ length: count }, () =>
      fetch(`${appUrl}${path}`, { method, headers, body }).then(
        async (response) => {
          await response.arrayBuffer();
          return String(response.status);
        },
        (error: unknown) => `failed: ${String((error as { cause?: { code?: string } }).cause?.code ?? error)}`,
      ),
    ),
  );
}

type Started = Awaited<ReturnType<typeof start>>;

// The answers with this status that the server has logged.
function answersLogged(server: Started, status: number) {
  return server
    .output()
    .split("\n")
    .filter((line) => {
      try {
        const entry = JSON.parse(line) as { msg?: unknown; res?: { statusCode?: unknown } };
        return entry.msg === "request completed" && entry.res?.statusCode === status;
      } catch {
        return false;
      }
    }).length;
}

// Bodies refused before all of them arrived. The server answers and closes
// the connection, since the sender may send more, and a sender that is still
// sending may meet the closed connection before it reads the answer; no
// sender is sure to read it. So each request ends in the refusal or in that
// closed connection, and the server's own log shows that it answered each.
async function expectRefusedEarly(server: Started, status: number, sending: () => Promise<string[]>) {
  const before = answersLogged(server, status);
  const outcomes = await sending();
  expect(outcomes.filter((outcome) => ![String(status), "failed: EPIPE", "failed: ECONNRESET"].includes(outcome))).toEqual([]);
  for (let waited = 0; answersLogged(server, status) - before < outcomes.length && waited < 5_000; waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(answersLogged(server, status) - before, server.output()).toBe(outcomes.length);
}

// Each {} counts twice: as an object and for its comma.
const emptyObjects = (count: number) => Array.from({ length: count }, () => "{}").join(",");
// A body of the given size: its own text, padded with a long text field.
const padded = (start: string, end: string, bytes: number) => `${start}"pad":"${"x".repeat(bytes - start.length - end.length - 9)}",${end}`;

describe("the real server under heavy bodies", () => {
  it("keeps answering, and answers every request", async () => {
    expect(heapFlag).toBeDefined();
    env = await freshDatabase();
    const s = await start(env);
    const alive = async () => {
      expect(running(s.child), s.output()).toBe(true);
      expect((await fetch(`${appUrl}/healthz`)).status).toBe(200);
    };

    const fullOfObjects = `{"keep_file":[],"file":[${emptyObjects(Math.floor((importBodyLimit.bytes - 30) / 3))}]}`;
    const oneLongText = `{"keep_file":[],"file":"${"x".repeat(importBodyLimit.bytes - 40)}"}`;
    const asManyObjectsAsAllowed = padded(`{"keep_file":[],"file":[${emptyObjects(Math.floor(importBodyLimit.values / 2) - 10)}],`, `"x":0}`, importBodyLimit.bytes - 10);
    const ordinaryAtItsLimits = padded(`{"theme":"dark","base_version":0,"junk":[${emptyObjects(Math.floor(defaultBodyLimit.values / 2) - 10)}],`, `"x":0}`, defaultBodyLimit.bytes - 10);

    // An import asks for its session before a byte of its body is read
    // (http/limits.ts): the made-up cookie gets 401 for each kind, before the
    // body has arrived, so a sender may meet the closed connection first.
    await expectRefusedEarly(s, 401, () => send(6, "POST", "/v1/import/preview", fullOfObjects));
    await alive();
    await expectRefusedEarly(s, 401, () => send(6, "POST", "/v1/import/preview", oneLongText));
    await alive();
    await expectRefusedEarly(s, 401, () => send(6, "POST", "/v1/import", asManyObjectsAsAllowed));
    await alive();
    // Refused from its Content-Length alone, without being read.
    await expectRefusedEarly(s, 413, () => send(16, "PUT", "/v1/me", `{"junk":[${emptyObjects(349_500)}]}`));
    await alive();
    // As many at once as a Mac lets wait for a connection (128).
    expect(new Set(await send(100, "PUT", "/v1/me", ordinaryAtItsLimits))).toEqual(new Set(["401"]));
    await alive();
  }, 120_000);

  // A route without a session that hashes a password: a wave of
  // registrations at once, with a made-up session cookie, and bodies on
  // their limit. Registration is open here, so that every registration with
  // a valid body hashes: two work at once and eight wait; the rest get 503
  // at once. The server keeps answering, and every request gets an answer.
  it("keeps answering under a wave of registrations, each answered", async () => {
    env = await freshDatabase();
    await env.owner.query(`insert into app.setting (key, value) values ('registration', '"open"')`);
    const s = await start(env);
    const valid = (n: number) =>
      JSON.stringify({ email: `wave.${String(n)}@example.test`, password: `an invented password ${String(n)}`, locale: "nl", accepted_terms: true, at_least_13: true });
    const atItsLimit = padded(`{"email":"wave@example.test","password":"${"p".repeat(100)}","locale":"nl","accepted_terms":true,"at_least_13":true,`, `"x":0}`, signUpBodyLimit.bytes - 10);

    const health = (async () => {
      const seen: number[] = [];
      for (let i = 0; i < 20; i++) {
        seen.push((await fetch(`${appUrl}/healthz`)).status);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return seen;
    })();
    const answers = await Promise.all([
      ...Array.from({ length: 60 }, (_, n) =>
        fetch(`${appUrl}/v1/auth/sign-up/email`, { method: "POST", headers, body: valid(n) }).then((response) => response.status),
      ),
      ...Array.from({ length: 20 }, () =>
        fetch(`${appUrl}/v1/auth/sign-up/email`, { method: "POST", headers, body: atItsLimit }).then((response) => response.status),
      ),
    ]);

    expect(running(s.child), s.output()).toBe(true);
    expect(new Set(await health)).toEqual(new Set([200]));
    expect([...new Set(answers)].filter((status) => ![200, 400, 503].includes(status))).toEqual([]);
    expect(answers.filter((status) => status === 200).length).toBeGreaterThanOrEqual(10);
    expect(answers.filter((status) => status === 503).length).toBeGreaterThan(0);
    expect((await fetch(`${appUrl}/healthz`)).status).toBe(200);
  }, 120_000);
});
