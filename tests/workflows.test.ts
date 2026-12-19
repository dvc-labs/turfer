import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

interface Job {
  name?: string;
  needs?: string[];
  if?: string;
  environment?: string;
  concurrency?: { group: string; "cancel-in-progress": boolean };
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
    // deploy-staging is not a required check: it only runs on main.
    expect(Object.keys(workflow("ci.yml").jobs)).toEqual([
      "check",
      "secrets",
      "image",
      "e2e",
      "deploy-staging",
    ]);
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

    expect(checkouts).toHaveLength(5);
    for (const step of checkouts) {
      expect(step.with).toMatchObject({ "persist-credentials": false });
    }
  });

  it.each(files)("lets nothing fail quietly in %s", (file) => {
    const text = read(`${folder}/${file}`);

    expect(text).not.toContain("continue-on-error");
    expect(text).not.toContain("|| true");
  });

  it("uses secrets in the deployment to staging only", () => {
    for (const [id, job] of jobs()) {
      const text = JSON.stringify(id === "deploy-staging" ? { ...job, steps: [] } : job);

      expect(text, id).not.toContain("secrets.");
    }
  });

  it("stops a job that hangs", () => {
    for (const [id, job] of jobs()) {
      expect(job["timeout-minutes"], id).toBeLessThanOrEqual(10);
    }
  });

  // CI starts the test Postgres of compose.dev.yml with the command of local
  // work, so its version lives in one place and a Dependabot update of
  // compose.dev.yml is tested as it is.
  const startTestPostgres = "docker compose -f compose.dev.yml up --detach --wait postgres-test";
  const startsTestPostgres = (job: string) => {
    const steps = stepsOf("ci.yml", job);
    const start = steps.findIndex((step) => step.run === startTestPostgres);
    return { steps, start, env: workflow("ci.yml").jobs[job]?.env ?? {} };
  };

  // e2e too: the server starts only on a database with its migrations.
  it.each([
    ["check", "npm run check"],
    ["image", "npm run test:image"],
    ["e2e", "npm run test:e2e"],
  ])("runs %s against the test Postgres of compose.dev.yml", (job, command) => {
    const { steps, start, env } = startsTestPostgres(job);
    const run = steps.findIndex((step) => step.run?.includes(command));

    expect(start).toBeGreaterThanOrEqual(0);
    expect(run).toBeGreaterThan(start);
    // The address of CLAUDE.md. The database tests refuse any Postgres that
    // is not on the runner itself.
    expect(env["TEST_DATABASE_URL"]).toBe("postgres://turfer@127.0.0.1:5433/turfer");
    // Compose reads the whole file, also the local database that CI does not
    // start, and that one asks for a password.
    expect(steps[start]?.env).toEqual({ POSTGRES_PASSWORD: "unused-in-ci" });
  });

  it("declares no service containers of its own", () => {
    for (const [id, job] of jobs()) {
      expect(job.services, id).toBeUndefined();
    }
  });

  // A tag can be moved to another image later, a digest cannot.
  it("starts a Postgres pinned to a digest", () => {
    const { services } = parse(read("compose.dev.yml")) as Pick<Job, "services">;

    expect(services?.["postgres-test"]?.image).toMatch(/^postgres:18\.\d+-alpine[\d.]*@sha256:[0-9a-f]{64}$/);
  });

  it("gives both local databases the same Postgres", () => {
    const { services } = parse(read("compose.dev.yml")) as Pick<Job, "services">;

    expect(services?.["postgres-test"]?.image).toBe(services?.["postgres"]?.image);
  });

  it("looks for secrets in the whole history", () => {
    const [checkout] = stepsOf("ci.yml", "secrets");

    expect(checkout?.with).toMatchObject({ "fetch-depth": 0 });
  });

  it("builds, tries and scans the images of the app and the backup service", () => {
    const script = stepsOf("ci.yml", "image")
      .map((step) => step.run ?? "")
      .join("\n");

    expect(script).toContain("npm run test:image");
    expect(script).toContain("turfer-image-test-app");
    expect(script).toContain("turfer-backup-test-backup");
    // Only the backup image may skip known findings, and only those in its file.
    expect(script.match(/--ignorefile/g)).toHaveLength(1);
    expect(script).toContain(".github/trivy-ignore-backup.yaml:/ignore.yaml:ro");
    expect(script.indexOf("--ignorefile")).toBeGreaterThan(script.indexOf("docker save turfer-backup-test-backup"));
    expect(script).toContain("--scanners secret");
    expect(script).toContain("--scanners vuln");
    // A finding has to fail the job.
    expect(script).toContain("--exit-code 1");
    expect(script).not.toContain("--exit-code 0");
  });

  // A leak found after the last pull request is in the image that runs, so
  // the scan also runs every week. The other jobs test code that did not
  // change, and stay away then.
  it("scans the images every week as well, and only that", () => {
    const { on, jobs } = workflow("ci.yml");
    const condition = (id: string) => (jobs[id] as { if?: string } | undefined)?.if;

    expect(on["schedule"]).toEqual([{ cron: expect.stringMatching(/^\d+ \d+ \* \* \d$/) as string }]);
    expect(condition("image")).toBeUndefined();
    for (const id of ["check", "secrets", "e2e"]) {
      expect(condition(id), id).toBe("github.event_name != 'schedule'");
    }
    expect(condition("deploy-staging")).toContain("github.event_name == 'push'");
  });

  it("opens the pages in a real browser", () => {
    const script = stepsOf("ci.yml", "e2e")
      .map((step) => step.run ?? "")
      .join("\n");

    // Chromium, Firefox and WebKit, the engine of Safari.
    expect(script).toContain("npx playwright install --with-deps chromium firefox webkit");
    expect(script).toContain("npm run test:e2e");
  });

  it("analyzes the code and the workflows themselves", () => {
    const init = stepsOf("codeql.yml", "codeql").find((step) =>
      step.uses?.startsWith("github/codeql-action/init@"),
    );

    expect(init?.with?.["languages"]).toBe("javascript-typescript, actions");
  });
});

describe("deployment to staging", () => {
  const deploy = () => workflow("ci.yml").jobs["deploy-staging"];

  // Only a merged commit that passed every required check goes to staging.
  it("runs after the required checks, on a push to main only", () => {
    expect(deploy()?.needs).toEqual(["check", "secrets", "image", "e2e"]);
    expect(deploy()?.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/main'");
  });

  // The secrets live in a GitHub environment that only main can use.
  it("takes its secrets from the staging environment", () => {
    expect(deploy()?.environment).toBe("staging");
  });

  // GitHub keeps one waiting run per group. In a group of its own, the
  // weekly run cannot take the place of a merge that waits for its turn.
  it("keeps the weekly run out of the way of a push to main", () => {
    const { concurrency } = workflow("ci.yml") as unknown as { concurrency: { group: string } };

    expect(concurrency.group).toContain("github.event_name");
    expect(concurrency.group).toContain("github.ref");
  });

  // The logs of a public repository are public. On a failure curl would name
  // the host it could not reach, so its own messages stay unseen.
  it("shows nothing of curl when the deployment fails, and still fails the job", () => {
    const script = (deploy()?.steps ?? []).map((step) => step.run ?? "").join("\n");

    expect(script).toContain("--fail");
    expect(script).toContain("--silent");
    expect(script).not.toContain("--show-error");
    expect(script).not.toMatch(/--verbose|-v\b/);
    expect(script).toContain("2>/dev/null");
    expect(script).toMatch(/exit 1/);
  });

  it("never cancels a deployment that has started", () => {
    expect(deploy()?.concurrency).toEqual({ group: "deploy-staging", "cancel-in-progress": false });
  });

  it("checks out nothing and runs no action", () => {
    expect(deploy()?.steps.every((step) => step.uses === undefined)).toBe(true);
  });

  // Coolify takes both deployments at once and says nothing about when they
  // finish. The new app waits at its start until the database has its
  // migrations, so the order of the calls is all CI has to keep.
  it("asks for the migrations first, then for the app", () => {
    const steps = deploy()?.steps ?? [];

    expect(steps).toHaveLength(2);
    expect(steps[0]?.run).toContain('"$COOLIFY_STAGING_MIGRATE_WEBHOOK"');
    expect(steps[0]?.run).not.toContain('"$COOLIFY_STAGING_WEBHOOK"');
    expect(steps[1]?.run).toContain('"$COOLIFY_STAGING_WEBHOOK"');
    expect(steps[1]?.run).not.toContain("MIGRATE");
  });

  // A secret written into a script becomes part of the shell code. Passed as
  // an environment variable it stays data. Each step gets only the webhook
  // it calls.
  it("hands the secrets over as environment variables, never inside the script", () => {
    const steps = deploy()?.steps ?? [];

    expect(steps.map((step) => step.env)).toEqual([
      {
        COOLIFY_STAGING_MIGRATE_WEBHOOK: "${{ secrets.COOLIFY_STAGING_MIGRATE_WEBHOOK }}",
        COOLIFY_TOKEN: "${{ secrets.COOLIFY_TOKEN }}",
      },
      {
        COOLIFY_STAGING_WEBHOOK: "${{ secrets.COOLIFY_STAGING_WEBHOOK }}",
        COOLIFY_TOKEN: "${{ secrets.COOLIFY_TOKEN }}",
      },
    ]);
    for (const step of steps) {
      expect(step.run ?? "").not.toContain("${{");
    }
  });

  it("calls each webhook so that a failure fails the job and the token stays off the command line", () => {
    for (const step of deploy()?.steps ?? []) {
      const script = step.run ?? "";

      // Coolify answers a GET on its deploy endpoint with 405: it takes POST only.
      expect(script).toContain("--request POST");
      expect(script).toContain("--fail");
      expect(script).toContain("--silent");
      expect(script).toContain("--header @-");
      expect(script).toContain("--user-agent turferdvc");
      expect(script).toContain("2>/dev/null");
      expect(script).toMatch(/exit 1/);
      expect(script).not.toMatch(/--header ["']Authorization/);
      expect(script).not.toMatch(/--verbose|-v\b|--trace|--show-error/);
    }
  });
});
