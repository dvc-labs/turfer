import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Update {
  "package-ecosystem": string;
  directory?: string;
  directories?: string[];
  cooldown?: { "default-days": number };
  groups?: Record<string, { patterns?: string[]; "exclude-patterns"?: string[] }>;
  ignore?: { "dependency-name": string; "update-types"?: string[] }[];
}

const { updates } = parse(
  readFileSync(new URL("../.github/dependabot.yml", import.meta.url), "utf8"),
) as { updates: Update[] };

const skipped = (ecosystem: string) =>
  updates.find((update) => update["package-ecosystem"] === ecosystem)?.ignore;

const update = (ecosystem: string) =>
  updates.find((entry) => entry["package-ecosystem"] === ecosystem);

const serverDependencies = () =>
  (JSON.parse(readFileSync(new URL("../apps/server/package.json", import.meta.url), "utf8")) as {
    dependencies: Record<string, string>;
  }).dependencies;

describe("Dependabot", () => {
  it.each(["npm", "docker", "docker-compose", "github-actions"])(
    "follows %s and waits a week",
    (ecosystem) => {
      expect(update(ecosystem)?.cooldown).toEqual({ "default-days": 7 });
    },
  );

  // CodeQL refuses to run when its steps differ in version, so Dependabot
  // must propose every step of github/codeql-action in one pull request.
  it("updates all steps of CodeQL together", () => {
    const workflow = readFileSync(new URL("../.github/workflows/codeql.yml", import.meta.url), "utf8");
    const steps = [...workflow.matchAll(/uses: (github\/codeql-action\/[\w-]+)@/g)].map((match) => match[1] ?? "");
    const matches = (pattern: string, name: string) =>
      new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join(".*")}$`).test(name);
    const groups = Object.values(update("github-actions")?.groups ?? {});

    expect(steps).toEqual(["github/codeql-action/init", "github/codeql-action/analyze"]);
    expect(
      groups.some((group) => steps.every((step) => (group.patterns ?? []).some((pattern) => matches(pattern, step)))),
    ).toBe(true);
  });

  // The app, the images of the tools that CI runs, and the backup service.
  it("watches every file with base images", () => {
    expect(update("docker")?.directories).toEqual(["/", "/.github", "/backup"]);
  });

  it("does not propose a new major version of Node", () => {
    expect(skipped("docker")).toContainEqual({
      "dependency-name": "node",
      "update-types": ["version-update:semver-major"],
    });
  });

  it("does not propose a new major version of TypeScript", () => {
    expect(skipped("npm")).toContainEqual({
      "dependency-name": "typescript",
      "update-types": ["version-update:semver-major"],
    });
  });

  // The conditions for Better Auth: an update of the library is a pull request of
  // its own, read against its changelog, never part of a group. The same for
  // Kysely, which it uses: in 0.x a minor version may break. And for the mail
  // package, which sees the password of the mail service and every mail to
  // a Turfer (Beslissingen 2026-12-31: exact, a pull request of its own).
  it("proposes Better Auth, Kysely and the mail package each on their own", () => {
    const grouped = update("npm")?.groups?.["minor-and-patch"];

    expect(grouped?.["exclude-patterns"]).toEqual(["better-auth", "@better-auth/*", "kysely", "nodemailer"]);
  });

  it("finds Better Auth pinned to one exact version", () => {
    expect(serverDependencies()["better-auth"]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  // The lockfile names the same version, for the server and for what is
  // installed: after a rebase by Dependabot it once said ^ for the server,
  // and nothing failed.
  it("finds that same version of Better Auth in the lockfile", () => {
    const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")) as {
      packages: Record<string, { version?: string; dependencies?: Record<string, string> }>;
    };
    const pinned = serverDependencies()["better-auth"];

    expect(lock.packages["apps/server"]?.dependencies?.["better-auth"]).toBe(pinned);
    expect(lock.packages["node_modules/better-auth"]?.version).toBe(pinned);
  });

  it("finds the mail package pinned to one exact version, the same in the lockfile", () => {
    const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")) as {
      packages: Record<string, { version?: string; dependencies?: Record<string, string> }>;
    };
    const pinned = serverDependencies()["nodemailer"];

    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
    expect(lock.packages["apps/server"]?.dependencies?.["nodemailer"]).toBe(pinned);
    expect(lock.packages["node_modules/nodemailer"]?.version).toBe(pinned);
  });

  // The local and CI databases are pinned to a minor version and a digest, so
  // minor updates are welcome; a major version needs a planned migration.
  it("does not propose a new major version of Postgres", () => {
    expect(skipped("docker-compose")).toContainEqual({
      "dependency-name": "postgres",
      "update-types": ["version-update:semver-major"],
    });
  });

  // pg_dump in the backup image follows the major version of the databases.
  it("does not propose a new major version of Postgres for the backup image", () => {
    expect(skipped("docker")).toContainEqual({
      "dependency-name": "postgres",
      "update-types": ["version-update:semver-major"],
    });
  });
});
