// Builds the image the way compose.yaml does and tries it, with the migration
// job before the app. Needs Docker and the test Postgres of TEST_DATABASE_URL,
// so it runs with `npm run test:image` and not with the other tests.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationVariableNames, variableNames } from "../apps/server/src/config.ts";
import { type Env, freshDatabase } from "./database/harness.ts";
import { composeFiles, fromContainer } from "./docker-host.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const project = "turfer-image-test";
const image = `${project}-app`;

// Made-up settings. The marker must not turn up anywhere in the image.
const marker = "invented-marker";
const settings: Record<string, string> = {
  APP_URL: "https://turfer.example",
  ADMIN_URL: "https://admin.turfer.example",
  DATABASE_URL: `postgres://turfer:${marker}@db.invalid:5432/turfer`,
  AUTH_DATABASE_URL: `postgres://turfer:${marker}@db.invalid:5432/turfer`,
  SMTP_HOST: "mail.invalid",
  SMTP_PORT: "465",
  SMTP_USER: marker,
  SMTP_PASSWORD: marker,
  MAIL_FROM: "noreply@example.com",
  GOOGLE_CLIENT_ID: marker,
  GOOGLE_CLIENT_SECRET: marker,
  HOST_PORT: "18099",
};
const settingNames = [...variableNames, ...migrationVariableNames].filter((name) => name !== "NODE_ENV");
// Without TRUSTED_PROXIES the server starts and trusts no proxy header.
const requiredNames = variableNames.filter((name) => name !== "NODE_ENV" && name !== "TRUSTED_PROXIES");

function docker(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync("docker", args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: result.status, output: result.stdout + result.stderr, stdout: result.stdout };
}

let work: string;
let files: string[] = [];

// An empty env file keeps a developer's .env out of this.
const compose = (...args: string[]) =>
  docker(["compose", "--env-file", "/dev/null", ...files, "--project-name", project, ...args], settings);

// A one-off container with the hardening of compose.yaml, without the
// migration job first.
const run = (...command: string[]) => compose("run", "--rm", "--no-deps", "--no-TTY", "app", ...command);

// The container of a service, also one that has stopped.
const container = (service: string) => compose("ps", "--all", "--quiet", service).stdout.trim();
const inspect = (service: string, format: string) =>
  docker(["inspect", container(service), "--format", format]).stdout.trim();

const tablesIn = async (env: Env) =>
  (
    await env.owner.query<{ name: string }>(
      `select schemaname || '.' || tablename as name from pg_tables
       where schemaname in ('app', 'auth', 'migration') order by 1`,
    )
  ).rows.map((row) => row.name);

// The database the migration job migrates, as Coolify's staging would.
let database: Env;

// compose.yaml also holds the backup service, which tests/backup.test.ts tries.
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "turfer-image-test-"));
  files = composeFiles(work, ["migrate"]);
  database = await freshDatabase({ migrate: false });
  settings["MIGRATE_DATABASE_URL"] = fromContainer(database.url("turfer_migrate"));

  const build = compose("build", "migrate", "app");
  if (build.status !== 0) {
    throw new Error(build.output);
  }
});

afterAll(async () => {
  compose("down", "--remove-orphans");
  await database.drop();
  rmSync(work, { recursive: true, force: true });
});

const address = `http://127.0.0.1:${settings["HOST_PORT"]}`;

describe("the image", () => {
  // --wait returns once the health check of compose.yaml passes.
  it("starts with its settings, under the hardening of compose.yaml, and becomes healthy", async () => {
    const { status, output } = compose("up", "--detach", "--wait", "--wait-timeout", "60", "app");

    expect(output).not.toContain("configuration is not usable");
    expect(status).toBe(0);
    expect((await fetch(`${address}/healthz`)).status).toBe(200);
  });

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

describe("the migrations before the app", () => {
  // The app above started only after this job ended well.
  it("ran as turfer_migrate, before the app started", async () => {
    const tables = await tablesIn(database);
    const owners = await database.owner.query<{ owner: string }>(
      `select distinct tableowner as owner from pg_tables where schemaname in ('app', 'auth')`,
    );

    expect(inspect("migrate", "{{.State.Status}} {{.State.ExitCode}}")).toBe("exited 0");
    expect(tables).toContain("app.ride");
    expect(tables).toContain("migration.kysely_migration");
    expect(owners.rows).toEqual([{ owner: "turfer_migrate" }]);
    const finished = Date.parse(inspect("migrate", "{{.State.FinishedAt}}"));
    const started = Date.parse(inspect("app", "{{.State.StartedAt}}"));
    expect(finished).toBeLessThanOrEqual(started);
  });

  it("never hands the migration password to the app", () => {
    const names = (JSON.parse(inspect("app", "{{json .Config.Env}}")) as string[]).map(
      (entry) => entry.split("=")[0],
    );

    expect(names).toContain("DATABASE_URL");
    expect(names).not.toContain("MIGRATE_DATABASE_URL");
  });

  // As a new rollout in Coolify: the job runs as the app's own role, which
  // cannot create a table. The rollout stops, the new app does not start,
  // and the database stays as it was.
  it("stops the rollout when the migration fails", async () => {
    const other = await freshDatabase({ migrate: false });
    try {
      settings["MIGRATE_DATABASE_URL"] = fromContainer(other.url("turfer_app"));
      const { status, output } = compose(
        "up", "--detach", "--force-recreate", "--wait", "--wait-timeout", "60", "app",
      );

      expect(status).not.toBe(0);
      expect(output).toContain('service "migrate" didn\'t complete successfully');
      expect(inspect("migrate", "{{.State.ExitCode}}")).toBe("1");
      expect(inspect("app", "{{.State.Running}}")).toBe("false");
      expect(compose("logs", "migrate").output).toContain("42501");
      expect(await tablesIn(other)).toEqual([]);
    } finally {
      settings["MIGRATE_DATABASE_URL"] = fromContainer(database.url("turfer_migrate"));
      await other.drop();
    }
  });
});
