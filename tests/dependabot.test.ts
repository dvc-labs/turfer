import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Update {
  "package-ecosystem": string;
  directory?: string;
  directories?: string[];
  cooldown?: { "default-days": number };
  ignore?: { "dependency-name": string; "update-types"?: string[] }[];
}

const { updates } = parse(
  readFileSync(new URL("../.github/dependabot.yml", import.meta.url), "utf8"),
) as { updates: Update[] };

const skipped = (ecosystem: string) =>
  updates.find((update) => update["package-ecosystem"] === ecosystem)?.ignore;

const update = (ecosystem: string) =>
  updates.find((entry) => entry["package-ecosystem"] === ecosystem);

describe("Dependabot", () => {
  it.each(["npm", "docker", "docker-compose", "github-actions"])(
    "follows %s and waits a week",
    (ecosystem) => {
      expect(update(ecosystem)?.cooldown).toEqual({ "default-days": 7 });
    },
  );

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
