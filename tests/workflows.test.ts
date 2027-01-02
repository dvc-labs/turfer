import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  name?: string;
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
    expect(files.sort()).toEqual(["ci.yml", "codeql.yml", "releases.yml"]);
    // deploy-staging is not a required check: it only runs on main; nor is
    // memory, which only runs every week.
    expect(Object.keys(workflow("ci.yml").jobs)).toEqual([
      "check",
      "secrets",
      "image",
      "memory",
      "e2e-part",
      "e2e",
      "deploy-staging",
    ]);
    expect(Object.keys(workflow("codeql.yml").jobs)).toEqual(["codeql"]);
    // A matrix gives its jobs other names. Only the halves of the pages have
    // one: they are not required, the check e2e that waits for them is.
    for (const [id, job] of jobs()) {
      expect(job.name, id).toBeUndefined();
      if (id !== "e2e-part") expect(job.strategy, id).toBeUndefined();
    }
  });

  // With a filter on paths or branches a required check can stay away.
  // Except the weekly look for releases, which must never hold up a merge
  // (tests/releases.test.ts).
  it.each(files.filter((file) => file !== "releases.yml"))("runs %s on every pull request and on main", (file) => {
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

    expect(checkouts).toHaveLength(7);
    for (const step of checkouts) {
      expect(step.with).toMatchObject({ "persist-credentials": false });
    }
  });

  it.each(files)("lets nothing fail quietly in %s", (file) => {
    const text = read(`${folder}/${file}`);

    expect(text).not.toContain("continue-on-error");
    expect(text).not.toContain("|| true");
  });

  // And the two addresses of the weekly look for releases, which must stay
  // out of its public log (tests/releases.test.ts).
  it("uses secrets in the deployment to staging only", () => {
    for (const [id, job] of jobs()) {
      const text = JSON.stringify(id === "deploy-staging" || id === "releases" ? { ...job, steps: [] } : job);

      expect(text, id).not.toContain("secrets.");
    }
  });

  // Ten minutes for every job but the halves that open the pages in every
  // browser and on every phone: those get twenty, for a slow mirror.
  it("stops a job that hangs", () => {
    for (const [id, job] of jobs()) {
      expect(job["timeout-minutes"], id).toBeGreaterThan(0);
      expect(job["timeout-minutes"], id).toBeLessThanOrEqual(id === "e2e-part" ? 20 : 10);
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

  // The tests of the mail module send to Mailpit of compose.dev.yml, as on
  // a Mac, and read what arrived through its API (tests/mail): the same
  // service, so that its version lives in one place. Only the check runs
  // them; nothing mails in the image test or the e2e.
  it("starts Mailpit of compose.dev.yml before the checks", () => {
    const steps = stepsOf("ci.yml", "check");
    const start = steps.findIndex((step) => step.run === "docker compose -f compose.dev.yml up --detach --wait mailpit");
    const run = steps.findIndex((step) => step.run === "npm run check");

    expect(start).toBeGreaterThanOrEqual(0);
    expect(run).toBeGreaterThan(start);
    expect(steps[start]?.env).toEqual({ POSTGRES_PASSWORD: "unused-in-ci" });
  });

  // e2e too: the server starts only on a database with its migrations.
  it.each([
    ["check", "npm run check"],
    ["image", "npm run test:image"],
    ["memory", "npm run test:memory"],
    ["e2e-part", "npm run test:e2e"],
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

  // gitleaks gives up when the git it runs writes to stderr, and still says
  // it found nothing and exits 0. An error in its log fails the job. The
  // script runs as the runner runs it, with a stand-in for docker that
  // writes the given log and exits with the given code.
  describe("the scan of the history", () => {
    const scan = (log: string, exit: number) => {
      const script = stepsOf("ci.yml", "secrets").find((step) => step.name === "Scan the whole history")?.run ?? "exit 99";
      const bin = mkdtempSync(join(tmpdir(), "turfer-ci-"));
      try {
        writeFileSync(join(bin, "docker"), `#!/bin/sh\nprintf '%s\\n' '${log}' >&2\nexit ${String(exit)}\n`, { mode: 0o755 });
        return spawnSync("bash", ["-e", "-c", script], {
          cwd: fileURLToPath(new URL("..", import.meta.url)),
          env: { PATH: `${bin}:/usr/bin:/bin` },
          encoding: "utf8",
        });
      } finally {
        rmSync(bin, { recursive: true });
      }
    };

    it("passes when gitleaks found nothing", () => {
      expect(scan("2:46AM INF no leaks found", 0).status).toBe(0);
    });

    it("fails when gitleaks found a leak", () => {
      expect(scan("2:46AM WRN leaks found: 1", 1).status).not.toBe(0);
    });

    it("fails when the scan stopped on an error, though gitleaks exits 0", () => {
      const result = scan(`2:46AM ERR error="stderr is not empty"\n2:46AM INF no leaks found`, 0);

      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain("The scan stopped on an error");
    });

    // Found in a review of the whole code: without options of its own,
    // gitleaks runs git log without the changes of a merge, so a key that
    // came in only while a conflict was solved, as in GitHub's editor, where
    // no hook runs, was never read. The script runs as the runner runs it,
    // with a stand-in for docker that runs the gitleaks of this machine with
    // the arguments after the image, on a repository whose only key is in
    // such a merge. The key is made here, never written in this file.
    it("finds a key that came in only in a merge that solved a conflict", () => {
      const script = stepsOf("ci.yml", "secrets").find((step) => step.name === "Scan the whole history")?.run ?? "exit 99";
      const gitleaks = execFileSync("/bin/sh", ["-c", "command -v gitleaks"], { encoding: "utf8" }).trim();
      const root = fileURLToPath(new URL("..", import.meta.url));
      const place = mkdtempSync(join(tmpdir(), "turfer-ci-merge-"));
      const [bin, repo] = [join(place, "bin"), join(place, "repo")];
      // A git of its own settings, so that the merge below is a real merge
      // also where git knows no name: without one, git merge stops before
      // the conflict, and an ordinary commit took its place.
      const settings = ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false"];
      const git = (...args: string[]) => execFileSync("git", [...settings, ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      try {
        mkdirSync(bin);
        mkdirSync(join(repo, ".github"), { recursive: true });
        // Run, --rm, --user, --volume and --env, then the image, then what
        // gitleaks gets, with /repo as the folder the scan runs in.
        writeFileSync(
          join(bin, "docker"),
          [
            "#!/bin/sh",
            'while [ "$#" -gt 0 ]; do',
            '  case "$1" in',
            '    run | --rm) shift ;;',
            '    --user | --volume) shift 2 ;;',
            '    --env) export "$2"; shift 2 ;;',
            "    *) shift; break ;;",
            "  esac",
            "done",
            "n=$#",
            'for argument in "$@"; do',
            '  case "$argument" in /repo*) argument="$PWD${argument#/repo}" ;; esac',
            '  set -- "$@" "$argument"',
            "done",
            'shift "$n"',
            `exec '${gitleaks}' "$@"`,
            "",
          ].join("\n"),
          { mode: 0o755 },
        );
        copyFileSync(join(root, ".gitleaks.toml"), join(repo, ".gitleaks.toml"));
        copyFileSync(join(root, ".github", "tools.Dockerfile"), join(repo, ".github", "tools.Dockerfile"));
        git("init", "--quiet", "--initial-branch=main");
        writeFileSync(join(repo, "settings.txt"), "a=1\n");
        git("add", "settings.txt");
        git("commit", "--quiet", "-m", "base");
        git("checkout", "--quiet", "-b", "side");
        writeFileSync(join(repo, "settings.txt"), "a=2\n");
        git("commit", "--quiet", "-am", "side");
        git("checkout", "--quiet", "main");
        writeFileSync(join(repo, "settings.txt"), "a=3\n");
        git("commit", "--quiet", "-am", "main");
        const merging = spawnSync("git", [...settings, "merge", "--quiet", "side"], { cwd: repo, encoding: "utf8" });
        expect(merging.status, `${merging.stdout}${merging.stderr}`).toBe(1);
        expect(merging.stdout).toContain("CONFLICT");
        const password = randomBytes(12).toString("hex");
        writeFileSync(join(repo, "settings.txt"), `a=4\nurl=postgres://turfer:${password}@db.example.test/turfer\n`);
        git("add", "settings.txt");
        git("commit", "--quiet", "-m", "merge");
        // A merge: the commit and its two parents.
        expect(git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ")).toHaveLength(3);

        const result = spawnSync("bash", ["-e", "-c", script], { cwd: repo, env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: "utf8" });

        expect(result.status, result.stdout).not.toBe(0);
        expect(result.stdout).toContain("leaks found: 1");
        expect(result.stdout).not.toContain(password.slice(0, 12));
      } finally {
        rmSync(place, { recursive: true });
      }
    });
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
  // change, and stay away then. The measurement of the memory runs only
  // then: it takes minutes (L2 of the second external review of
  // turfer#114, Beslissingen 2027-01-02).
  it("scans the images and measures the memory every week, and only that", () => {
    const { on, jobs } = workflow("ci.yml");
    const condition = (id: string) => (jobs[id] as { if?: string } | undefined)?.if;

    expect(on["schedule"]).toEqual([{ cron: expect.stringMatching(/^\d+ \d+ \* \* \d$/) as string }]);
    expect(condition("image")).toBeUndefined();
    expect(condition("memory")).toBe("github.event_name == 'schedule'");
    for (const id of ["check", "secrets", "e2e-part"]) {
      expect(condition(id), id).toBe("github.event_name != 'schedule'");
    }
    expect(condition("e2e")).toBe("${{ !cancelled() && github.event_name != 'schedule' }}");
    expect(condition("deploy-staging")).toContain("github.event_name == 'push'");
  });

  it("opens the pages in a real browser", () => {
    const script = stepsOf("ci.yml", "e2e-part")
      .map((step) => step.run ?? "")
      .join("\n");

    // Chromium, Firefox and WebKit, the engine of Safari.
    expect(script).toContain("npx playwright install-deps chromium firefox webkit");
    expect(script).toContain("npx playwright install chromium firefox webkit");
    expect(script).toContain("npm run test:e2e");
  });

  // The pages take most of the time, and more with every screen: two runners
  // each open half of them at once. Both halves run to the end, also when
  // one fails, so that a pull request shows every failing test.
  it("opens the pages in two halves at once", () => {
    const part = workflow("ci.yml").jobs["e2e-part"];
    const open = part?.steps.find((step) => step.run?.includes("npm run test:e2e"));

    expect(part?.strategy).toEqual({ "fail-fast": false, matrix: { part: [1, 2] } });
    expect(open?.env).toEqual({ INDEX: "${{ strategy.job-index }}", TOTAL: "${{ strategy.job-total }}" });
  });

  // The flag comes from the place of the job in the matrix and the number of
  // jobs in it, so that another runner is only another number in the matrix.
  it.each([
    ["0", "2", "--shard=1/2"],
    ["1", "2", "--shard=2/2"],
    ["0", "3", "--shard=1/3"],
    ["2", "3", "--shard=3/3"],
  ])("gives the job with index %s of %s the flag %s", (index, total, flag) => {
    const script = stepsOf("ci.yml", "e2e-part").find((step) => step.run?.includes("npm run test:e2e"))?.run ?? "exit 99";
    const bin = mkdtempSync(join(tmpdir(), "turfer-ci-"));
    try {
      writeFileSync(join(bin, "npm"), `#!/bin/sh\necho "$*" > "${bin}/args"\n`, { mode: 0o755 });
      const { status } = spawnSync("bash", ["-e", "-c", script], {
        env: { PATH: `${bin}:/usr/bin:/bin`, INDEX: index, TOTAL: total },
        encoding: "utf8",
      });

      expect(status).toBe(0);
      expect(readFileSync(join(bin, "args"), "utf8").trim()).toBe(`run test:e2e -- ${flag}`);
    } finally {
      rmSync(bin, { recursive: true });
    }
  });

  // The ruleset requires a check named e2e. The halves carry other names, so
  // a short job with that name waits for both and passes only when both
  // passed. It must also run when a half failed: a required check that was
  // skipped counts as passed.
  describe("the check e2e", () => {
    const check = () => workflow("ci.yml").jobs["e2e"];
    const verdict = (result: string) => {
      const step = check()?.steps[0];
      return spawnSync("bash", ["-e", "-c", step?.run ?? "exit 99"], {
        env: { PATH: "/usr/bin:/bin", RESULT: result },
        encoding: "utf8",
      }).status;
    };

    it("waits for both halves, and only reads their result", () => {
      expect(check()?.needs).toEqual(["e2e-part"]);
      expect(check()?.steps).toHaveLength(1);
      expect(check()?.steps[0]?.env).toEqual({ RESULT: "${{ needs.e2e-part.result }}" });
    });

    it("passes when both halves passed", () => {
      expect(verdict("success")).toBe(0);
    });

    it.each(["failure", "cancelled", "skipped", ""])("fails when the halves ended with %j", (result) => {
      expect(verdict(result)).not.toBe(0);
    });
  });

  it("analyzes the code and the workflows themselves", () => {
    const init = stepsOf("codeql.yml", "codeql").find((step) =>
      step.uses?.startsWith("github/codeql-action/init@"),
    );

    expect(init?.with?.["languages"]).toBe("javascript-typescript, actions");
  });
});

// A download that fails or crawls once must not fail a run on main: staging
// would silently miss that commit. These tests run the scripts of ci.yml as
// the runner does, with stand-ins that write down each call and fail the
// first times the download is asked for.
describe("downloads that get a second try", () => {
  function run(job: string, name: string, commands: string[], download: string, failures: number) {
    const script = stepsOf("ci.yml", job).find((step) => step.name === name)?.run ?? "exit 99";
    const bin = mkdtempSync(join(tmpdir(), "turfer-ci-"));
    try {
      for (const command of commands) {
        const standIn = `#!/bin/sh
echo "${command} $*" >> "${bin}/calls"
case "${command} $*" in
  *"${download}"*)
    echo x >> "${bin}/downloads"
    [ "$(wc -l < "${bin}/downloads")" -gt ${String(failures)} ] ;;
esac
`;
        writeFileSync(join(bin, command), standIn, { mode: 0o755 });
      }
      const { status } = spawnSync("bash", ["-e", "-c", script], {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: { PATH: `${bin}:/usr/bin:/bin`, RUNNER_TEMP: bin },
        encoding: "utf8",
      });
      const calls = readFileSync(join(bin, "calls"), "utf8").trim().split("\n");
      return { status, calls, downloads: calls.filter((call) => call.includes(download)) };
    } finally {
      rmSync(bin, { recursive: true });
    }
  }

  describe("the system packages of the browsers", () => {
    const install = (failures: number) =>
      run("e2e-part", "Install the system packages of the browsers", ["sudo"], "playwright install-deps", failures);
    const limitOf = (call: string | undefined) => Number(/timeout --kill-after=10 (\d+) /.exec(call ?? "")?.[1]);

    it("asks once when the nearby mirror answers in time", () => {
      const { status, calls } = install(0);

      expect(status).toBe(0);
      expect(calls).toHaveLength(1);
    });

    // The same mirror would be as slow the second time.
    it("skips the nearby mirror the second time", () => {
      const { status, calls, downloads } = install(1);

      expect(status).toBe(0);
      expect(downloads).toHaveLength(2);
      const skipped = calls.findIndex((call) => call.includes("priority:1") && call.includes("/etc/apt/apt-mirrors.txt"));
      expect(skipped).toBeGreaterThan(calls.indexOf(downloads[0] ?? ""));
      expect(skipped).toBeLessThan(calls.lastIndexOf(downloads[1] ?? ""));
    });

    it("fails the job when the second try fails too", () => {
      const { status, downloads } = install(2);

      expect(status).not.toBe(0);
      expect(downloads).toHaveLength(2);
    });

    // The rest of the job takes about ten minutes: one to set up, and the
    // pages took seven and a half with 747 tests on one runner, before they
    // were split in two halves. With two minutes it was once reckoned, and a
    // slow mirror then ran the job out of time.
    it("leaves the job time for the pages after two slow tries", () => {
      const { downloads } = install(1);
      const seconds = downloads.map(limitOf).reduce((sum, limit) => sum + limit, 0);

      expect(seconds).toBeGreaterThan(0);
      expect(seconds + 600).toBeLessThanOrEqual((workflow("ci.yml").jobs["e2e-part"]?.["timeout-minutes"] ?? 0) * 60);
    });
  });

  describe("the image scanner", () => {
    const scan = (failures: number) => run("image", "Scan the images", ["docker", "sleep"], "docker pull", failures);

    it("is asked for once when the registry answers", () => {
      const { status, calls, downloads } = scan(0);

      expect(status).toBe(0);
      expect(downloads).toHaveLength(1);
      expect(downloads[0]).toMatch(/aquasec\/trivy:[\d.]+@sha256:[0-9a-f]{64}$/);
      expect(calls.some((call) => call.startsWith("sleep"))).toBe(false);
    });

    it("is asked for again after a while when the registry refuses, and then scans", () => {
      const { status, calls, downloads } = scan(1);

      expect(status).toBe(0);
      expect(downloads).toHaveLength(2);
      expect(calls.filter((call) => call.startsWith("sleep"))).toHaveLength(1);
      expect(calls.filter((call) => call.startsWith("docker run"))).toHaveLength(4);
    });

    it("fails the job when the registry refuses twice, without a scan", () => {
      const { status, calls } = scan(2);

      expect(status).not.toBe(0);
      expect(calls.some((call) => call.startsWith("docker run"))).toBe(false);
    });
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
