import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}

interface Job {
  name?: string;
  strategy?: unknown;
  "timeout-minutes"?: number;
  permissions?: Record<string, string>;
  services?: Record<string, { image: string }>;
  env?: Record<string, string>;
  steps: Step[];
}

interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const folder = ".github/workflows";
const files = readdirSync(new URL(`../${folder}`, import.meta.url));
const workflow = (file: string) => parse(read(`${folder}/${file}`)) as Workflow;
const jobs = () => files.flatMap((file) => Object.entries(workflow(file).jobs));
const stepsOf = (file: string, job: string) => workflow(file).jobs[job]?.steps ?? [];

describe("GitHub workflows", () => {
  // The ruleset on main requires these checks by name. A renamed job would
  // leave a pull request waiting for a check that never comes.
  it("has the jobs that the ruleset requires", () => {
    expect(files.sort()).toEqual(["ci.yml", "codeql.yml"]);
    expect(Object.keys(workflow("ci.yml").jobs)).toEqual(["check", "secrets", "image"]);
    expect(Object.keys(workflow("codeql.yml").jobs)).toEqual(["codeql"]);
    for (const [id, job] of jobs()) {
      expect(job.name, id).toBeUndefined();
      expect(job.strategy, id).toBeUndefined();
    }
  });

  // With a filter on paths or branches a required check can stay away.
  it.each(files)("runs %s on every pull request and on main", (file) => {
    const { on } = workflow(file);

    expect(on).toHaveProperty("pull_request", null);
    expect(on).toHaveProperty("push", { branches: ["main"] });
    expect(on).not.toHaveProperty("pull_request_target");
  });

  it("gives the token read access only, apart from reporting code scanning", () => {
    for (const file of files) {
      expect(workflow(file).permissions, file).toEqual({ contents: "read" });
    }
    for (const [id, job] of jobs()) {
      const wanted =
        id === "codeql" ? { contents: "read", "security-events": "write" } : undefined;

      expect(job.permissions, id).toEqual(wanted);
    }
  });

  it("pins every action to a commit, with its version next to it", () => {
    const uses = files.flatMap((file) =>
      read(`${folder}/${file}`)
        .split("\n")
        .filter((line) => line.includes("uses:")),
    );

    expect(uses).not.toHaveLength(0);
    for (const line of uses) {
      expect(line).toMatch(/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  });

  it("does not leave the token behind after a checkout", () => {
    const checkouts = jobs()
      .flatMap(([, job]) => job.steps)
      .filter((step) => step.uses?.startsWith("actions/checkout@"));

    expect(checkouts).toHaveLength(4);
    for (const step of checkouts) {
      expect(step.with).toMatchObject({ "persist-credentials": false });
    }
  });

  it.each(files)("uses no secret and lets nothing fail quietly in %s", (file) => {
    const text = read(`${folder}/${file}`);

    expect(text).not.toContain("secrets.");
    expect(text).not.toContain("continue-on-error");
    expect(text).not.toContain("|| true");
  });

  it("stops a job that hangs", () => {
    for (const [id, job] of jobs()) {
      expect(job["timeout-minutes"], id).toBeLessThanOrEqual(10);
    }
  });

  it("runs lint, types and tests against the Postgres of local development", () => {
    const { services } = parse(read("compose.dev.yml")) as Pick<Job, "services">;
    const check = workflow("ci.yml").jobs["check"];

    expect(check?.services?.["postgres"]?.image).toBe(services?.["postgres"]?.image);
    expect(check?.steps.map((step) => step.run)).toContain("npm run check");
    // The database tests refuse any Postgres that is not on the runner itself.
    expect(new URL(check?.env?.["TEST_DATABASE_URL"] ?? "").hostname).toBe("127.0.0.1");
  });

  it("looks for secrets in the whole history", () => {
    const [checkout] = stepsOf("ci.yml", "secrets");

    expect(checkout?.with).toMatchObject({ "fetch-depth": 0 });
  });

  it("builds, tries and scans the image", () => {
    const script = stepsOf("ci.yml", "image")
      .map((step) => step.run ?? "")
      .join("\n");

    expect(script).toContain("npm run test:image");
    expect(script).toContain("--scanners secret");
    expect(script).toContain("--scanners vuln");
    // A finding has to fail the job.
    expect(script).toContain("--exit-code 1");
    expect(script).not.toContain("--exit-code 0");
  });

  it("analyzes the code and the workflows themselves", () => {
    const init = stepsOf("codeql.yml", "codeql").find((step) =>
      step.uses?.startsWith("github/codeql-action/init@"),
    );

    expect(init?.with?.["languages"]).toBe("javascript-typescript, actions");
  });
});
