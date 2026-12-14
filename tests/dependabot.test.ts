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

  // The second folder holds the images of the tools that CI runs.
  it("watches both files with base images", () => {
    expect(update("docker")?.directories).toEqual(["/", "/.github"]);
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

  // The image tag names only the major version, so every proposal would be one.
  it("does not propose a new major version of Postgres", () => {
    expect(skipped("docker-compose")).toContainEqual({ "dependency-name": "postgres" });
  });
});
