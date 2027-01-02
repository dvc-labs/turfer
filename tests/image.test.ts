// Builds the image the way compose.yaml and compose.migrate.yaml do and tries
// it: the app first, against a database without its migrations, as when
// Coolify starts both resources at once. Needs Docker and the test Postgres
// of TEST_DATABASE_URL, so it runs with `npm run test:image` and not with the
// other tests.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationVariableNames, variableNames } from "../apps/server/src/config.ts";
import { type Env, freshDatabase } from "./database/harness.ts";
import { appPort, composeFiles, fromContainer } from "./docker-host.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
// The heap of the image, as the Dockerfile starts the server: a run of the
// server by hand below takes the same, so the two cannot drift apart.
const heapFlag = /--max-old-space-size=\d+/.exec(readFileSync(join(root, "Dockerfile"), "utf8"))?.[0] ?? "--max-old-space-size=missing";
// Two projects, as two resources in Coolify.
const project = "turfer-image-test";
const migrateProject = "turfer-image-test-migrate";
const image = `${project}-app`;

// Made-up settings. The marker must not turn up anywhere in the image.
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
  // A key must look random and long enough, so these carry the marker inside.
  AUTH_SERVER_SECRET: `${marker}-server-0123456789abcdefghij`,
  AUTH_HMAC_KEY: `${marker}-hmac-0123456789abcdefghijkl`,
  NOTE_KEYS: `1:${marker}-notes-0123456789abcdefghij`,
  PASSWORD_PEPPERS: `1:${marker}-pepper-0123456789abcdefghi`,
  HOST_PORT: "18099",
};
const settingNames = [...variableNames, ...migrationVariableNames].filter((name) => name !== "NODE_ENV");
// Without TRUSTED_PROXIES the server starts and trusts no proxy header;
// without GOOGLE_ALLOWED_SUB_TWO it lets no second account in.
const optionalNames = ["NODE_ENV", "TRUSTED_PROXIES", "GOOGLE_ALLOWED_SUB_TWO"];
const requiredNames = variableNames.filter((name) => !optionalNames.includes(name));

function docker(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync("docker", args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: result.status, output: result.stdout + result.stderr, stdout: result.stdout };
}

const migrateSettings: Record<string, string> = {};

let work: string;
let files: string[] = [];
let migrateFiles: string[] = [];

// An empty env file keeps a developer's .env out of this.
const compose = (...args: string[]) =>
  docker(["compose", "--env-file", "/dev/null", ...files, "--project-name", project, ...args], settings);
const migrateCompose = (...args: string[]) =>
  docker(
    ["compose", "--env-file", "/dev/null", ...migrateFiles, "--project-name", migrateProject, ...args],
    migrateSettings,
  );

// The migration job until it stops, with its exit code as the status.
const migrateJob = (...args: string[]) => migrateCompose("up", "--exit-code-from", "migrate", ...args, "migrate");

// A one-off container with the hardening of compose.yaml.
const run = (...command: string[]) => compose("run", "--rm", "--no-TTY", "app", ...command);

// The container of a service, also one that has stopped.
const inspect = (service: "app" | "migrate", format: string) => {
  const id = (service === "app" ? compose : migrateCompose)("ps", "--all", "--quiet", service).stdout.trim();
  return docker(["inspect", id, "--format", format]).stdout.trim();
};

const status = (path: string) =>
  fetch(`${address}${path}`).then(
    (response) => response.status,
    () => 0,
  );

// Asks again until the answer comes, for at most `seconds`.
async function until(seconds: number, ready: () => boolean | Promise<boolean>) {
  for (let i = 0; i < seconds * 4; i++) {
    if (await ready()) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const tablesIn = async (env: Env) =>
  (
    await env.owner.query<{ name: string }>(
      `select schemaname || '.' || tablename as name from pg_tables
       where schemaname in ('app', 'auth', 'migration') order by 1`,
    )
  ).rows.map((row) => row.name);

// The database the migration job migrates, as Coolify's staging would.
let database: Env;

// The backup service has a file of its own, which tests/backup.test.ts tries.
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "turfer-image-test-"));
  files = composeFiles("compose.yaml", work, "app");
  migrateFiles = composeFiles("compose.migrate.yaml", work, "migrate");
  database = await freshDatabase({ migrate: false });
  settings["DATABASE_URL"] = fromContainer(database.url("turfer_app"));
  settings["AUTH_DATABASE_URL"] = fromContainer(database.url("turfer_auth"));
  migrateSettings["MIGRATE_DATABASE_URL"] = fromContainer(database.url("turfer_migrate"));

  for (const build of [compose("build", "app"), migrateCompose("build", "migrate")]) {
    if (build.status !== 0) {
      throw new Error(build.output);
    }
  }
});

afterAll(async () => {
  compose("down", "--remove-orphans");
  migrateCompose("down", "--remove-orphans");
  await database.drop();
  rmSync(work, { recursive: true, force: true });
});

const address = `http://127.0.0.1:${appPort(settings["HOST_PORT"] ?? "")}`;

// Coolify starts both resources at once and does not wait for the one
// before the other. The app keeps the order itself.
describe("the app before its migrations", () => {
  it("waits at its start while the database lacks its migrations", async () => {
    const { status: started, output } = compose("up", "--detach", "app");

    expect(started, output).toBe(0);
    expect(await until(30, () => compose("logs", "app").output.includes("Waiting for the migration job"))).toBe(true);
    expect(inspect("app", "{{.State.Running}}")).toBe("true");
    expect(await status("/healthz")).toBe(0);
  });

  it("comes up by itself once the migration job ran, without a restart", async () => {
    const job = migrateJob();

    expect(job.status, job.output).toBe(0);
    expect(inspect("migrate", "{{.State.Status}} {{.State.ExitCode}}")).toBe("exited 0");
    // --wait returns once the health check of compose.yaml passes.
    const { status: healthy, output } = compose("up", "--detach", "--wait", "--wait-timeout", "60", "app");

    expect(healthy, output).toBe(0);
    expect(output).not.toContain("configuration is not usable");
    expect(await status("/healthz")).toBe(200);
    expect(inspect("app", "{{.RestartCount}}")).toBe("0");
    expect(compose("logs", "app").output).toContain("The database has the migrations of this version.");
    const started = Date.parse(inspect("app", "{{.State.StartedAt}}"));
    const finished = Date.parse(inspect("migrate", "{{.State.FinishedAt}}"));
    expect(started).toBeLessThan(finished);
  });
});

describe("the image", () => {
  it("serves the coming-soon page with its headers and its fonts", async () => {
    const page = await fetch(`${address}/`);
    const body = await page.text();
    const font = /\/assets\/barlow-condensed-700-[\w-]{8}\.woff2/.exec(body)?.[0];

    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("font-src 'self'");
    expect(page.headers.get("strict-transport-security")).not.toBeNull();
    expect(font).toBeDefined();
    expect((await fetch(`${address}${font ?? ""}`)).headers.get("content-type")).toBe("font/woff2");
  });

  it("runs as an ordinary user", () => {
    const { status, stdout } = run("node", "--eval", "process.stdout.write(`${process.getuid()}`)");

    expect(status).toBe(0);
    expect(stdout).toBe("1000");
  });

  // Production rules apply even when nothing sets NODE_ENV for the container.
  it("stops without its settings and names them", () => {
    const { status, output } = docker(["run", "--rm", image]);

    expect(status).toBe(1);
    for (const name of requiredNames) {
      expect(output).toContain(name);
    }
  });

  it("has no setting in its own environment", () => {
    const { stdout } = docker(["image", "inspect", image, "--format", "{{json .Config.Env}}"]);
    const names = (JSON.parse(stdout) as string[]).map((entry) => entry.split("=")[0]);

    expect(names.sort()).toEqual(["NODE_ENV", "NODE_VERSION", "PATH"]);
  });

  it("has no setting in the history of its layers", () => {
    const { status, stdout } = docker(["history", "--no-trunc", image]);

    expect(status).toBe(0);
    expect(stdout).not.toContain(marker);
    for (const name of settingNames) {
      expect(stdout).not.toContain(name);
    }
  });

  it("carries only what the server needs", () => {
    const { status, stdout } = run("find", "/app", "-not", "-path", "/app/node_modules/*");
    const files = stdout.split("\n");

    expect(status).toBe(0);
    expect(files).toContain("/app/apps/server/src/index.ts");
    expect(files).toContain("/app/packages/core/src/index.ts");
    expect(files).toContain("/app/apps/web/dist/index.html");
    expect(files.filter((file) => /^\/app\/apps\/web\/dist\/assets\/barlow-400-[\w-]{8}\.woff2$/.test(file))).toHaveLength(1);
    expect(files).toContain("/app/apps/web/dist/OFL.txt");
    // Only the build: no sources of the web app and none of its tools.
    expect(files.filter((file) => file.startsWith("/app/apps/web/src"))).toEqual([]);
    for (const unwanted of [/\.env/, /CLAUDE/, /\.git/, /\/reference/, /\/tests/, /compose/]) {
      expect(files.filter((file) => unwanted.test(file))).toEqual([]);
    }
  });

  it("has no package manager", () => {
    expect(run("sh", "-c", "command -v npm npx yarn").status).not.toBe(0);
  });
});

describe("the migration job", () => {
  it("ran as turfer_migrate", async () => {
    const tables = await tablesIn(database);
    const owners = await database.owner.query<{ owner: string }>(
      `select distinct tableowner as owner from pg_tables where schemaname in ('app', 'auth')`,
    );

    expect(tables).toContain("app.ride");
    expect(tables).toContain("migration.kysely_migration");
    expect(owners.rows).toEqual([{ owner: "turfer_migrate" }]);
  });

  // Each is a resource of its own: the app never sees the owner's password
  // or the keys of the backup.
  it("never hands the migration password to the app", () => {
    const names = (JSON.parse(inspect("app", "{{json .Config.Env}}")) as string[]).map(
      (entry) => entry.split("=")[0] ?? "",
    );

    expect(names).toContain("DATABASE_URL");
    expect(names.filter((name) => name.startsWith("MIGRATE_") || name.startsWith("BACKUP_"))).toEqual([]);
  });

  // As a rollout with a wrong password: the job runs as the app's own role,
  // which cannot create a table. It ends with an exit code and the database
  // stays as it was.
  it("fails and changes nothing when the migration fails", async () => {
    const other = await freshDatabase({ migrate: false });
    const own = migrateSettings["MIGRATE_DATABASE_URL"] ?? "";
    try {
      migrateSettings["MIGRATE_DATABASE_URL"] = fromContainer(other.url("turfer_app"));
      const job = migrateJob("--force-recreate");

      expect(job.status).not.toBe(0);
      expect(inspect("migrate", "{{.State.ExitCode}}")).toBe("1");
      expect(migrateCompose("logs", "migrate").output).toContain("42501");
      expect(await tablesIn(other)).toEqual([]);
    } finally {
      migrateSettings["MIGRATE_DATABASE_URL"] = own;
      await other.drop();
    }
  });
});

// After a migration there is no way back: an older image stops at once on
// a newer database, and Docker keeps trying it in vain (see migrations.md).
describe("an app older than its database", () => {
  it("stops at once and says why, without the address", async () => {
    const newer = await freshDatabase();
    const own = settings["DATABASE_URL"] ?? "";
    try {
      await newer.owner.query(
        `insert into migration.kysely_migration (name, "timestamp") values ('9999_newer', now()::text)`,
      );
      settings["DATABASE_URL"] = fromContainer(newer.url("turfer_app"));
      const started = Date.now();
      const { status: code, output } = run();

      expect(code).toBe(1);
      expect(Date.now() - started).toBeLessThan(30_000);
      expect(output).toContain("9999_newer");
      expect(output).toContain("older than the database");
      expect(output).not.toContain(new URL(newer.url("turfer_app")).password);
    } finally {
      settings["DATABASE_URL"] = own;
      await newer.drop();
    }
  });
});

// The command for a test mail (step 4.1, mail module) runs in the image as
// whoever sets up the mail service runs it, in the container of the app:
// with its settings, the address typed at its prompt. The mail service of
// these settings does not exist (mail.invalid), so the mail does not go, and
// the command says so without the address.
describe("the command for a test mail in the image", () => {
  it("runs with the settings of the app, says that the mail did not go, and prints no address", () => {
    const address = "invented.person@example.com";
    const { status, output } = run("sh", "-c", `echo ${address} | node apps/server/src/mail/send-test-mail.ts nl`);

    expect(status, output).toBe(1);
    expect(output).toContain("Send a test mail to:");
    expect(output).toContain("Not sent (failed)");
    expect(output).toMatch(/"error":"E[A-Z]+"/);
    expect(output).not.toContain(address);
  });
});

// The catalogue of the mails is for a developer's machine, as the gallery of
// the web app is: it is not in the image.
describe("the catalogue of the mails", () => {
  it("is not in the image", () => {
    const { status, output } = run("sh", "-c", "ls apps/server; ls apps/server/src/mail");

    expect(status, output).toBe(0);
    expect(output).toContain("src");
    expect(output).toContain("blocks.ts");
    expect(output).not.toMatch(/catalog/);
  });
});

// Passwords are hashed with Node's own Argon2id (step 4.1), in a container
// with the memory of compose.yaml: each hash takes some 19 MiB outside the
// heap, and the limit lets two run at once and eight wait. Here 60 at once
// in a one-off container with the hardening of compose.yaml: the placed ones
// hash and open, the rest are refused at once, and the process grows by no
// more than two hashes.
describe("passwords in the image", () => {
  const script = `
    import { passwordHashing } from "/app/apps/server/src/auth/passwords.ts";
    const peppers = { current: 1, keys: new Map([[1, "${marker}-pepper-0123456789abcdefghi"]]) };
    const hashing = passwordHashing({ peppers });
    const base = process.memoryUsage().rss;
    let peak = base;
    const sampler = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 2);
    const results = await Promise.allSettled(Array.from({ length: 60 }, (_, n) => hashing.hash("an invented password " + n)));
    clearInterval(sampler);
    const made = results.filter((result) => result.status === "fulfilled").map((result) => result.value);
    const busy = results.filter((result) => result.status === "rejected" && result.reason?.body?.code === "server_busy").length;
    const opens = await hashing.verify({ hash: made[0], password: "an invented password 0" });
    const wrong = await hashing.verify({ hash: made[0], password: "another invented password" });
    process.stdout.write(JSON.stringify({ made: made.length, busy, opens, wrong, kind: made[0].split("$").slice(0, 4).join("$"), grewMiB: (peak - base) / 1048576 }));
  `;

  it("hashes with Node's own Argon2id, two at once, within its memory", () => {
    const { status, stdout, output } = run("node", "--input-type=module", "--eval", script);

    expect(status, output).toBe(0);
    const result = JSON.parse(stdout) as { made: number; busy: number; opens: boolean; wrong: boolean; kind: string; grewMiB: number };
    expect(result).toMatchObject({ made: 10, busy: 50, opens: true, wrong: false, kind: "$argon2id$v=19$m=19456,t=2,p=1,k=1" });
    expect(result.grewMiB).toBeLessThan(2 * 19 + 24);
  });

  // The app itself, with the memory of compose.yaml, under 50 registrations
  // at once: each gets an answer, the health check stays 200, and Docker
  // stops nothing for memory. No call leaves the machine: the check of
  // breaches is answered by no-calls-out.ts, loaded before the server, as in
  // the database tests. The app of the tests above makes way for it.
  it("keeps answering 50 registrations at once, each with its answer", async () => {
    const wave = `${project}-wave`;
    // Open, so that every registration hashes.
    await database.owner.query(`insert into app.setting (key, value) values ('registration', '"open"') on conflict (key) do update set value = excluded.value`);
    compose("stop", "app");
    const started = compose(
      "run",
      "--detach",
      "--service-ports",
      "--name",
      wave,
      "--volume",
      `${join(root, "tests/database/no-calls-out.ts")}:/app/no-calls-out.ts:ro`,
      "app",
      "node",
      heapFlag,
      "--import",
      "./no-calls-out.ts",
      "apps/server/src/index.ts",
    );
    try {
      expect(started.status, started.output).toBe(0);
      expect(await until(60, async () => (await status("/healthz")) === 200), docker(["logs", wave]).output).toBe(true);
      const body = (n: number) =>
        JSON.stringify({ email: `wave.${String(n)}@example.test`, password: `an invented password ${String(n)}`, locale: "nl", accepted_terms: true, at_least_13: true });
      const health: number[] = [];
      const watching = (async () => {
        for (let i = 0; i < 10; i++) {
          health.push(await status("/healthz"));
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      })();

      const answers = await Promise.all(
        Array.from({ length: 50 }, (_, n) =>
          fetch(`${address}/v1/auth/sign-up/email`, {
            method: "POST",
            headers: { origin: settings["APP_URL"] ?? "", "content-type": "application/json" },
            body: body(n),
          }).then(
            (response) => response.status,
            () => 0,
          ),
        ),
      );
      await watching;

      expect([...new Set(answers)].filter((answer) => ![200, 503].includes(answer)), docker(["logs", wave]).output).toEqual([]);
      expect(answers.filter((answer) => answer === 200).length).toBeGreaterThanOrEqual(10);
      expect(new Set(health)).toEqual(new Set([200]));
      expect(docker(["inspect", wave, "--format", "{{.State.Running}} {{.State.OOMKilled}}"]).stdout.trim()).toBe("true false");
    } finally {
      docker(["rm", "--force", wave]);
    }
  });
});

