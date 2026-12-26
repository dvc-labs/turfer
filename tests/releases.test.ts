// The weekly look for security releases of Node and Postgres (finding M8 of
// the D2 review of step 3.8b). The image scan sees neither the runtime of
// Node in the app image nor pg_dump in the backup image, and Dependabot waits
// a week before it proposes a new image.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  listAt,
  newerNodeSecurityReleases,
  newerPostgresReleases,
  newerReleases,
  pinnedNode,
  report,
  pinnedPostgres,
  versionsInRepository,
} from "../.github/releases.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

// Made-up release lists, in the shape that the two lists have.
const nodeReleases = [
  { version: "v27.1.0", security: true },
  { version: "v26.17.0-alpha.0.1.0", security: true },
  { version: "v26.16.1", security: false },
  { version: "v26.16.0", security: true },
  { version: "v26.15.1", security: false },
  { version: "v26.15.0", security: true },
  { version: "v26.2.0", security: true },
  { version: "v25.9.0", security: true },
];
const postgresReleases = [
  { major: "17", latestMinor: "12" },
  { major: "18", latestMinor: "8" },
  { major: "9.6", latestMinor: "24" },
];

describe("the versions in the repository", () => {
  it("reads the Node of the image and the Postgres of every image", () => {
    expect(pinnedNode("FROM node:26.15.1-alpine@sha256:abc AS dependencies\nFROM node:26.15.1-alpine@sha256:abc\n")).toBe("26.15.1");
    expect(pinnedPostgres("    image: postgres:18.7-alpine3.25@sha256:abc\n")).toEqual(["18.7"]);
    expect(pinnedPostgres("FROM postgres:18.10-alpine3.25@sha256:abc\n")).toEqual(["18.10"]);
  });

  it("refuses an image whose stages run different versions of Node", () => {
    expect(() => pinnedNode("FROM node:26.15.1-alpine\nFROM node:26.14.0-alpine\n")).toThrow(/one version/);
    expect(() => pinnedNode("FROM alpine\n")).toThrow(/one version/);
  });

  it("finds the Node of the image and a Postgres of 18", () => {
    const { node, postgres } = versionsInRepository((file) => read(file));

    expect(node).toMatch(/^26\.\d+\.\d+$/);
    expect(postgres.length).toBeGreaterThan(0);
    for (const version of postgres) expect(version).toMatch(/^18\.\d+$/);
  });

  // Dependabot updates the two in pull requests of their own: neither may
  // fail on the other, and each version is looked at on its own, also when
  // one image is a major version ahead.
  it("names every Postgres once when the images name different ones", () => {
    const files: Record<string, string> = {
      Dockerfile: "FROM node:26.15.1-alpine@sha256:abc\n",
      "backup/Dockerfile": "FROM postgres:19.1-alpine3.25@sha256:abc\n",
      "compose.dev.yml": "    image: postgres:18.9-alpine3.25@sha256:abc\n    image: postgres:18.9-alpine3.25@sha256:abc\n",
    };
    const lists = { node: nodeReleases, postgres: [{ major: "18", latestMinor: "10" }, { major: "19", latestMinor: "2" }] };
    const versions = versionsInRepository((file) => files[file] ?? "");

    expect(versions).toEqual({ node: "26.15.1", postgres: ["18.9", "19.1"] });
    expect(newerReleases(versions, lists)).toEqual({ node: ["26.16.0"], postgres: ["18.10", "19.2"] });
  });

  // keys.md: a failure names the secret, so that the owner knows which one
  // to look at, and never its address.
  it("names the secret of a list that has another shape", () => {
    const versions = { node: "26.15.1", postgres: ["18.7"] };

    expect(() => newerReleases(versions, { node: { releases: [] }, postgres: [] })).toThrow("NODE_RELEASES_URL does not have the expected shape.");
    expect(() => newerReleases(versions, { node: nodeReleases, postgres: { versions: [] } })).toThrow("POSTGRES_RELEASES_URL does not have the expected shape.");
  });
});

describe("a newer release", () => {
  it("of Node counts when it is a security release of the same major version", () => {
    expect(newerNodeSecurityReleases(nodeReleases, "26.15.1")).toEqual(["26.16.0"]);
    expect(newerNodeSecurityReleases(nodeReleases, "26.16.0")).toEqual([]);
    expect(newerNodeSecurityReleases(nodeReleases, "26.3.0")).toEqual(["26.16.0", "26.15.0"]);
  });

  it("of Postgres counts whenever it is a newer minor version: those carry the security fixes", () => {
    expect(newerPostgresReleases(postgresReleases, "18.7")).toEqual(["18.8"]);
    expect(newerPostgresReleases(postgresReleases, "18.8")).toEqual([]);
    expect(newerPostgresReleases(postgresReleases, "18.10")).toEqual([]);
  });

  it("refuses a list it cannot read rather than finding nothing", () => {
    expect(() => newerNodeSecurityReleases([{ name: "v26.16.0" }], "26.15.1")).toThrow(/release list/);
    expect(() => newerNodeSecurityReleases([], "26.15.1")).toThrow(/release list/);
    expect(() => newerPostgresReleases([{ major: "17", latestMinor: "12" }], "18.7")).toThrow(/release list/);
    for (const latestMinor of ["unknown", "", "8a", " 8"]) {
      expect(() => newerPostgresReleases([{ major: "18", latestMinor }], "18.7"), latestMinor).toThrow(/release list/);
    }
  });
});

// Node and Postgres are looked at apart: a list that fails stops neither
// the other look nor what it found from reaching the log.
describe("the report of a run", () => {
  const versions = { node: "26.15.1", postgres: ["18.7"] };
  const postgresList = [{ major: "18", latestMinor: "8" }];

  it("still names a newer Postgres when the list of Node cannot be read", async () => {
    const { lines, failed } = await report(versions, (variable) =>
      variable === "NODE_RELEASES_URL" ? Promise.reject(new Error("NODE_RELEASES_URL could not be read.")) : Promise.resolve(postgresList),
    );

    expect(failed).toBe(true);
    expect(lines).toContain("NODE_RELEASES_URL could not be read.");
    expect(lines.some((line) => line.includes("Newer releases: 18.8"))).toBe(true);
  });

  it("still names a security release of Node when the list of Postgres cannot be read", async () => {
    const { lines, failed } = await report(versions, (variable) =>
      variable === "POSTGRES_RELEASES_URL" ? Promise.reject(new Error("POSTGRES_RELEASES_URL could not be read.")) : Promise.resolve(nodeReleases),
    );

    expect(failed).toBe(true);
    expect(lines).toContain("POSTGRES_RELEASES_URL could not be read.");
    expect(lines.some((line) => line.startsWith("Update the images"))).toBe(true);
    expect(lines.some((line) => line.includes("Newer security releases: 26.16.0"))).toBe(true);
  });

  it("fails without advice to update when a list only could not be read", async () => {
    const { lines, failed } = await report({ node: "26.16.1", postgres: ["18.8"] }, (variable) =>
      variable === "NODE_RELEASES_URL" ? Promise.reject(new Error("NODE_RELEASES_URL could not be read.")) : Promise.resolve(postgresList),
    );

    expect(failed).toBe(true);
    expect(lines.some((line) => line.startsWith("Update the images"))).toBe(false);
  });

  it("passes when both lists are read and nothing is newer", async () => {
    const { failed } = await report({ node: "26.16.1", postgres: ["18.8"] }, (variable) =>
      Promise.resolve(variable === "NODE_RELEASES_URL" ? nodeReleases : postgresList),
    );

    expect(failed).toBe(false);
  });
});

// The run log of a public repository is public, and the addresses of the
// lists are secrets: a failure names the variable, never the address.
describe("reading a list", () => {
  const address = "https://releases.invented.invalid/index.json";
  const failing = (error: Error): typeof fetch => () => Promise.reject(error);

  it("says which variable it could not read, without its address", async () => {
    const lost = new TypeError("fetch failed", { cause: new Error(`getaddrinfo ENOTFOUND releases.invented.invalid (${address})`) });
    for (const get of [failing(lost), () => Promise.resolve(new Response("not json"))]) {
      const error = await listAt("NODE_RELEASES_URL", { NODE_RELEASES_URL: address }, get).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(Error);
      expect(String((error as Error).message)).toBe("NODE_RELEASES_URL could not be read.");
      expect(JSON.stringify(error)).not.toContain("invented");
      expect((error as Error).cause).toBeUndefined();
    }
  });

  it("names a refusal by its status only", async () => {
    const error = await listAt("NODE_RELEASES_URL", { NODE_RELEASES_URL: address }, () => Promise.resolve(new Response("", { status: 503 }))).catch(
      (caught: unknown) => caught,
    );

    expect((error as Error).message).toBe("NODE_RELEASES_URL answered 503.");
  });

  it("asks for the variable when it is not set", async () => {
    await expect(listAt("POSTGRES_RELEASES_URL", {}, failing(new Error("unused")))).rejects.toThrow(/POSTGRES_RELEASES_URL is not set/);
  });
});

interface Step {
  id?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, { "timeout-minutes"?: number; steps: Step[] }>;
}

describe("the workflow releases", () => {
  const workflow = parse(read(".github/workflows/releases.yml")) as Workflow;
  const steps = workflow.jobs["releases"]?.steps ?? [];

  it("runs every week and by hand, never on a pull request", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(workflow.on["schedule"]).toEqual([{ cron: expect.stringMatching(/^\d+ \d+ \* \* \d$/) as string }]);
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs["releases"]?.["timeout-minutes"]).toBeLessThanOrEqual(10);
  });

  // CLAUDE.md: no address of an external service in the repository, nor in
  // a log. GitHub shows a variable of the repository in the public log of a
  // run, and masks only a secret.
  it("takes the addresses of the lists from secrets of the repository, and nothing else", () => {
    const check = steps.find((step) => step.run?.includes(".github/releases.ts"));
    const text = read(".github/workflows/releases.yml");

    expect(check?.env).toEqual({
      NODE_RELEASES_URL: "${{ secrets.NODE_RELEASES_URL }}",
      POSTGRES_RELEASES_URL: "${{ secrets.POSTGRES_RELEASES_URL }}",
    });
    expect(text.match(/secrets\./g)).toHaveLength(2);
    expect(text).not.toContain("vars.");
  });
});

// CI tests the Node that the image runs, not whichever 26 the runner has.
describe("setup-node", () => {
  it.each(["ci.yml", "releases.yml"])("in %s takes the version of the Dockerfile", (file) => {
    const workflow = parse(read(`.github/workflows/${file}`)) as Workflow;
    for (const [name, job] of Object.entries(workflow.jobs)) {
      const setup = job.steps.findIndex((step) => step.uses?.startsWith("actions/setup-node@"));
      if (setup === -1) continue;
      const reader = job.steps.slice(0, setup).find((step) => step.id === "node");

      expect(reader?.run, name).toContain("Dockerfile");
      expect(job.steps[setup]?.with?.["node-version"], name).toBe("${{ steps.node.outputs.version }}");
    }
  });
});
