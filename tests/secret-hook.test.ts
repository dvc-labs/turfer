import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

// Git variables from a surrounding hook would point these commands at the real
// repository, and personal Git settings must not change the outcome.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

// Made-up values, assembled at runtime so that this file holds nothing that
// looks like a key.
const vendorShaped = ["ghp", "_", "q7RzK2mXv9Tb".repeat(3)].join("");
const randomShaped = ["q7RzK2mX", "v9TbN4wL", "c8PjH5sY"].join("");
const settingName = ["SESSION", "SECRET"].join("_");

let repo: string;

function git(...args: string[]) {
  return execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();
}

function commit(file: string, content: string) {
  writeFileSync(join(repo, file), content);
  git("add", file);
  const result = spawnSync("git", ["commit", "-m", "probe"], { cwd: repo, env, encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

function commitCount() {
  return git("rev-list", "--count", "--all");
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "turfer-hook-"));
  git("init", "--quiet");
  cpSync(join(root, ".githooks"), join(repo, ".githooks"), { recursive: true });

  // Install the hook the same way `npm install` does.
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    scripts: { prepare: string };
  };
  execFileSync("/bin/sh", ["-c", manifest.scripts.prepare], { cwd: repo, env });
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("pre-commit secret scan", () => {
  it("is installed by the prepare script", () => {
    expect(git("config", "core.hooksPath")).toBe(".githooks");
  });

  it("lets an ordinary commit through", () => {
    expect(commit("notes.txt", "A bus ride from here to there.\n").status).toBe(0);
    expect(commitCount()).toBe("1");
  });

  it.each([
    ["a key in a known format", `const value = "${vendorShaped}";\n`, vendorShaped],
    ["a random value for a secret setting", `${settingName}=${randomShaped}\n`, randomShaped],
  ])("refuses %s without printing it", (_name, content, value) => {
    const { status, output } = commit("config.txt", content);

    expect(status).not.toBe(0);
    expect(output).toContain("leaks found");
    expect(output).not.toContain(value);
    expect(commitCount()).toBe("0");
  });

  it("refuses to commit when gitleaks is missing", () => {
    const result = spawnSync("/bin/sh", [join(repo, ".githooks", "pre-commit")], {
      cwd: repo,
      env: { PATH: repo },
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("gitleaks is not installed");
  });
});
