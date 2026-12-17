// Builds the image the way compose.yaml does and tries it. Needs Docker, so it
// runs with `npm run test:image` and not with the other tests.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { variableNames } from "../apps/server/src/config.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const project = "turfer-image-test";
const image = `${project}-app`;

// Made-up settings. The marker must not turn up anywhere in the image.
const marker = "invented-marker";
const settings = {
  APP_URL: "https://turfer.example",
  ADMIN_URL: "https://admin.turfer.example",
  DATABASE_URL: `postgres://turfer:${marker}@db.invalid:5432/turfer`,
  SMTP_HOST: "mail.invalid",
  SMTP_PORT: "465",
  SMTP_USER: marker,
  SMTP_PASSWORD: marker,
  MAIL_FROM: "noreply@example.com",
  GOOGLE_CLIENT_ID: marker,
  GOOGLE_CLIENT_SECRET: marker,
  HOST_PORT: "18099",
};
const settingNames = variableNames.filter((name) => name !== "NODE_ENV");
// Without TRUSTED_PROXIES the server starts and trusts no proxy header.
const requiredNames = settingNames.filter((name) => name !== "TRUSTED_PROXIES");

function docker(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync("docker", args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: result.status, output: result.stdout + result.stderr, stdout: result.stdout };
}

// An empty env file keeps a developer's .env out of this.
const compose = (...args: string[]) =>
  docker(
    ["compose", "--env-file", "/dev/null", "--file", "compose.yaml", "--project-name", project].concat(
      args,
    ),
    settings,
  );

// A one-off container with the hardening of compose.yaml.
const run = (...command: string[]) => compose("run", "--rm", "--no-TTY", "app", ...command);

// compose.yaml also holds the backup service, which tests/backup.test.ts tries.
beforeAll(() => {
  const build = compose("build", "app");
  if (build.status !== 0) {
    throw new Error(build.output);
  }
});

afterAll(() => {
  compose("down", "--remove-orphans");
});

const address = `http://127.0.0.1:${settings.HOST_PORT}`;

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
