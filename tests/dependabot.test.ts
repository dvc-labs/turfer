import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Update {
  "package-ecosystem": string;
  ignore?: { "dependency-name": string; "update-types"?: string[] }[];
}

const { updates } = parse(
  readFileSync(new URL("../.github/dependabot.yml", import.meta.url), "utf8"),
) as { updates: Update[] };

const skipped = (ecosystem: string) =>
  updates.find((update) => update["package-ecosystem"] === ecosystem)?.ignore;

describe("Dependabot", () => {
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
