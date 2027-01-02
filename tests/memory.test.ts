// The memory of the app under its heaviest work, in the production image
// (L2 of the second external review of turfer#114): the largest import,
// read, checked, planned and written, while registrations keep both places
// to hash a password and all eight waiting places full. The app runs with
// the memory of compose.yaml and the heap of the Dockerfile. Nothing may
// stop, the health check stays 200, and the peak of the container and the
// peak of the heap stay under 85 % of their limits: a limit that only says
// "not stopped" passes until the day it fails. It takes minutes, so it runs
// every week in CI (npm run test:memory), not on every pull request; the
// numbers of a run are in api/client.md of the handbooks.
//
// Needs Docker and the test Postgres of TEST_DATABASE_URL, as the image test.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { importBodyLimit } from "../apps/server/src/api/openapi.ts";
import { buildApp } from "../apps/server/src/app.ts";
import { createLogger } from "../apps/server/src/logger.ts";
import { testConfig } from "./config-fixture.ts";
import { fakeGoogle, signIn } from "./database/google.ts";
import { type Env, freshDatabase } from "./database/harness.ts";
import { appPort, composeFiles, fromContainer } from "./docker-host.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const project = "turfer-memory-test";
const container = `${project}-run`;
const heapFlag = /--max-old-space-size=\d+/.exec(readFileSync(join(root, "Dockerfile"), "utf8"))?.[0] ?? "--max-old-space-size=missing";
const memoryLimit = Number(/mem_limit: (\d+)m/.exec(readFileSync(join(root, "compose.yaml"), "utf8"))?.[1]) * 1024 * 1024;
// The share of a limit that a peak may reach.
const most = 0.85;

// Made-up settings, as in the image test.
const marker = "invented-marker";
const settings: Record<string, string> = {
  APP_URL: "https://turfer.example",
  ADMIN_URL: "https://admin.turfer.example",
  SMTP_HOST: "mail.invalid",
  SMTP_PORT: "465",
  SMTP_USER: marker,
  SMTP_PASSWORD: marker,
  MAIL_FROM: "noreply@example.com",
  GOOGLE_CLIENT_ID: marker,
  GOOGLE_CLIENT_SECRET: marker,
  GOOGLE_ALLOWED_SUB: marker,
  AUTH_SERVER_SECRET: `${marker}-server-0123456789abcdefghij`,
  AUTH_HMAC_KEY: `${marker}-hmac-0123456789abcdefghijkl`,
  NOTE_KEYS: `1:${marker}-notes-0123456789abcdefghij`,
  PASSWORD_PEPPERS: `1:${marker}-pepper-0123456789abcdefghi`,
  HOST_PORT: "18098",
};
const address = `http://127.0.0.1:${appPort(settings["HOST_PORT"] ?? "")}`;

function docker(args: string[]) {
  const result = spawnSync("docker", args, { cwd: root, env: { ...process.env, ...settings }, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, output: result.stdout + result.stderr, stdout: result.stdout.trim() };
}

let work: string;
let files: string[] = [];
let database: Env;
// An empty env file keeps a developer's .env out of this.
const compose = (...args: string[]) => docker(["compose", "--env-file", "/dev/null", ...files, "--project-name", project, ...args]);

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "turfer-memory-test-"));
  files = composeFiles("compose.yaml", work, "app");
  database = await freshDatabase();
  settings["DATABASE_URL"] = fromContainer(database.url("turfer_app"));
  settings["AUTH_DATABASE_URL"] = fromContainer(database.url("turfer_auth"));
  const build = compose("build", "app");
  if (build.status !== 0) throw new Error(build.output);
});

afterAll(async () => {
  docker(["rm", "--force", container]);
  compose("down", "--remove-orphans");
  await database.drop();
  rmSync(work, { recursive: true, force: true });
});

// A Turfer signed in with Google, by an app of this process on the same
// database and with the same secret as the container, so that the container
// takes its cookie. Google is played here; nothing leaves the machine.
async function signedInTurfer(): Promise<string> {
  const google = fakeGoogle();
  vi.stubGlobal("fetch", google.base);
  const app = buildApp({
    logger: createLogger({ write: () => undefined }),
    config: testConfig({
      DATABASE_URL: database.url("turfer_app"),
      AUTH_DATABASE_URL: database.url("turfer_auth"),
      GOOGLE_ALLOWED_SUB: marker,
      AUTH_SERVER_SECRET: settings["AUTH_SERVER_SECRET"] ?? "",
    }),
  });
  try {
    const { browser } = await signIn(app, google, { sub: marker, email: "memory.turfer@example.test", name: "Invented" });
    return browser.headers()["cookie"] ?? "";
  } finally {
    await app.close();
    vi.unstubAllGlobals();
  }
}

// The largest import a Turfer can send: an export of format version 1 as
// close to the limit of its body as it goes. 3,100 rides in December 2026,
// 100 on each day as the setting then allows, are written; all others are
// of 2025, before the first day of Turfer: read, checked and planned, never
// written. No two rides share a day and a time.
const writtenRides = 31 * 100;
function largestImport() {
  const base = JSON.parse(readFileSync(join(root, "tests/core/export-v1.json"), "utf8")) as { rides: Record<string, unknown>[] };
  const template = base.rides[0] ?? {};
  const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  const ride = (day: string, minute: number, note: string | null) => ({
    ...template,
    id: randomUUID(),
    service_date: day,
    planned_departure: time(minute),
    planned_arrival: time(minute + 3),
    note,
  });
  const dayOf = (start: string, offset: number) => new Date(Date.parse(start) + offset * 86_400_000).toISOString().slice(0, 10);
  const december = Array.from({ length: writtenRides }, (_, n) => ride(dayOf("2026-12-01", n % 31), 6 * 60 + 5 * Math.floor(n / 31), null));
  const old = (n: number) => ride(dayOf("2025-01-01", n % 365), 5 * Math.floor(n / 365), "Een rit uit een oud bestand");
  const file = { ...base, wallet: [], rides: december };
  const room = importBodyLimit.bytes - 4 * 1024 - JSON.stringify({ file, keep_file: [], base_cursor: 1_000_000 }).length;
  const each = JSON.stringify(old(0)).length + 1;
  file.rides = [...december, ...Array.from({ length: Math.floor(room / each) }, (_, n) => old(n))];
  return { file, oldRides: file.rides.length - writtenRides };
}

const request = (path: string, body: unknown, cookie = "") =>
  fetch(`${address}${path}`, {
    method: "POST",
    headers: { origin: settings["APP_URL"] ?? "", "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

const health = () =>
  fetch(`${address}/healthz`).then(
    (response) => response.status,
    () => 0,
  );

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("the memory of the app", () => {
  it(
    "carries the largest import while registrations hash, under 85 % of its memory and of its heap",
    async () => {
      await database.owner.query(
        `insert into app.setting (key, value) values ('registration', '"open"'), ('rides_per_day', '100')
         on conflict (key) do update set value = excluded.value`,
      );
      const cookie = await signedInTurfer();
      expect(cookie).toContain("session_token");
      const { file, oldRides } = largestImport();
      expect(JSON.stringify({ file, keep_file: [], base_cursor: 1_000_000 }).length).toBeLessThan(importBodyLimit.bytes);
      expect(JSON.stringify({ file, keep_file: [] }).length).toBeGreaterThan(importBodyLimit.bytes - 64 * 1024);

      const started = compose(
        "run",
        "--detach",
        "--service-ports",
        "--name",
        container,
        "--volume",
        `${join(root, "tests/database/no-calls-out.ts")}:/app/no-calls-out.ts:ro`,
        "--volume",
        `${join(root, "tests/memory-sampler.ts")}:/app/memory-sampler.ts:ro`,
        "app",
        "node",
        heapFlag,
        // V8 writes the heap before and after each collection: the size
        // before one is where the heap stood highest since the last, also
        // in the middle of work that holds the thread, where the sampler
        // below cannot look.
        "--trace-gc",
        "--import",
        "./no-calls-out.ts",
        "--import",
        "./memory-sampler.ts",
        "apps/server/src/index.ts",
      );
      expect(started.status, started.output).toBe(0);
      let up = false;
      for (let tries = 0; tries < 240 && !up; tries++) {
        up = (await health()) === 200;
        if (!up) await sleep(250);
      }
      expect(up, docker(["logs", container]).output).toBe(true);
      // The container has the memory of compose.yaml.
      expect(Number(docker(["inspect", container, "--format", "{{.HostConfig.Memory}}"]).stdout)).toBe(memoryLimit);

      // Registrations and the health check, until the import has its answer.
      // Twenty senders, each sending its next one as soon as the last is
      // answered: a registration leaves its place before its answer waits
      // for the floor of 600 ms, so twenty keep both places to hash and all
      // eight waiting places taken, and some are refused.
      let importing = true;
      const registered: number[] = [];
      let n = 0;
      const registering = Promise.all(
        Array.from({ length: 20 }, async () => {
          while (importing) {
            n++;
            const body = { email: `memory.${String(n)}@example.test`, password: `an invented password ${String(n)}`, locale: "nl", accepted_terms: true, at_least_13: true };
            registered.push(
              await request("/v1/auth/sign-up/email", body).then(
                (response) => response.status,
                () => 0,
              ),
            );
          }
        }),
      );
      const healthy: number[] = [];
      const watching = (async () => {
        while (importing) {
          healthy.push(await health());
          await sleep(250);
        }
      })();

      const beganAt = performance.now();
      let previewed: Response;
      let imported: Response;
      try {
        previewed = await request("/v1/import/preview", { file, keep_file: [] }, cookie);
        const { cursor } = (await previewed.clone().json()) as { cursor?: number };
        imported = await request("/v1/import", { file, keep_file: [], base_cursor: cursor }, cookie);
      } finally {
        importing = false;
        await Promise.all([registering, watching]);
      }
      const seconds = (performance.now() - beganAt) / 1000;

      const state = docker(["inspect", container, "--format", "{{.State.Running}} {{.State.OOMKilled}} {{.RestartCount}}"]).stdout;
      const peak = Number(docker(["exec", container, "cat", "/sys/fs/cgroup/memory.peak"]).stdout);
      const [sampled = Number.NaN, heapLimit = Number.NaN] = docker(["exec", container, "cat", "/tmp/heap"]).stdout.split(" ").map(Number);
      // Every kind V8 names: Scavenge, Mark-Compact, Mark-Sweep, with or
      // without a word before it, such as Incremental or Minor.
      const beforeCollections = [...docker(["logs", container]).output.matchAll(/ms: [A-Za-z ]*(?:Scavenge|Mark-Compact|Mark-Sweep)[^\d]*([\d.]+) \(/g)].map(
        ([, before]) => Number(before) * 1024 * 1024,
      );
      const kinds = new Set([...docker(["logs", container]).output.matchAll(/ms: ([A-Za-z -]+?) [\d(]/g)].map(([, kind]) => kind));
      const heapPeak = Math.max(sampled, ...beforeCollections);
      const mib = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MiB`;
      // The numbers of this run, for api/client.md.
      console.log(
        [
          `import of ${(JSON.stringify({ file, keep_file: [] }).length / 1024 / 1024).toFixed(1)} MiB: ${String(file.rides.length)} rides, ${String(writtenRides)} written; preview and import in ${seconds.toFixed(1)} s`,
          `registrations: ${String(registered.filter((status) => status === 200).length)} answered 200, ${String(registered.filter((status) => status === 503).length)} 503`,
          `container: peak ${mib(peak)} of ${mib(memoryLimit)} (${((100 * peak) / memoryLimit).toFixed(0)} %)`,
          `heap (${heapFlag}): peak ${mib(heapPeak)} of ${mib(heapLimit)} (${((100 * heapPeak) / heapLimit).toFixed(0)} %); ${String(beforeCollections.length)} collections (${[...kinds].join(", ")}), sampled at most ${mib(sampled)}`,
        ].join("\n"),
      );

      expect(state, docker(["logs", container]).output.slice(-4_000)).toBe("true false 0");
      expect([previewed.status, imported.status]).toEqual([200, 200]);
      const { counts } = (await imported.json()) as { counts: { rides: Record<string, number> } };
      expect(counts.rides).toMatchObject({ added: writtenRides, before_first_day: oldRides });
      expect(healthy.length).toBeGreaterThan(0);
      expect(healthy.every((status) => status === 200)).toBe(true);
      expect(registered.every((status) => status === 200 || status === 503)).toBe(true);
      expect(registered.filter((status) => status === 200).length).toBeGreaterThan(0);
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(most * memoryLimit);
      expect(beforeCollections.length).toBeGreaterThan(0);
      expect(heapPeak).toBeGreaterThan(0);
      expect(heapPeak).toBeLessThan(most * heapLimit);
    },
    600_000,
  );
});
