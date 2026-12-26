import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

let repo: string;

// Checked in an empty repository, so that personal and clone-local exclude
// files cannot hide a gap in .gitignore.
beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "turfer-ignore-"));
  execFileSync("git", ["init", "--quiet"], { cwd: repo });
  copyFileSync(join(root, ".gitignore"), join(repo, ".gitignore"));
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

function isIgnored(path: string) {
  const args = ["-c", "core.excludesFile=/dev/null", "check-ignore", "--quiet", "--no-index", path];
  const { status } = spawnSync("git", args, { cwd: repo });
  if (status !== 0 && status !== 1) {
    throw new Error(`git check-ignore failed for ${path}`);
  }
  return status === 0;
}

describe(".gitignore", () => {
  it.each([
    "CLAUDE.md",
    "apps/web/CLAUDE.md",
    "CLAUDE.local.md",
    ".claude/settings.json",
    ".claude/settings.local.json",
    ".mcp.json",
    ".env",
    ".env.local",
    "apps/server/.env",
    "reference/index.html",
    "AuthKey.p8",
    "origin.pem",
    "origin.key",
    "backup.dump",
    "turfer-2026-12-26T01-30-00Z.dump.age",
    "backup.sql.gz",
    "node_modules/pkg/index.js",
    "apps/web/dist/main.js",
    "coverage/index.html",
    "tsconfig.tsbuildinfo",
    "npm-debug.log",
    ".DS_Store",
  ])("ignores %s", (path) => {
    expect(isIgnored(path)).toBe(true);
  });

  it.each([
    ".env.example",
    ".github/dependabot.yml",
    ".githooks/pre-commit",
    "compose.yaml",
    "package-lock.json",
    "apps/server/src/index.ts",
    "apps/server/drizzle/0000_init.sql",
  ])("keeps %s", (path) => {
    expect(isIgnored(path)).toBe(false);
  });
});

describe(".dockerignore", () => {
  it.each([
    "**/.git",
    "**/CLAUDE.md",
    "**/CLAUDE.local.md",
    "**/.claude",
    "**/.mcp.json",
    "**/.env",
    "**/.env.*",
    "reference",
    "**/*.p8",
    "**/*.pem",
    "**/*.key",
    "**/*.age",
    "**/node_modules",
  ])("excludes %s", (pattern) => {
    const patterns = readFileSync(join(root, ".dockerignore"), "utf8").split("\n");

    expect(patterns).toContain(pattern);
  });
});
