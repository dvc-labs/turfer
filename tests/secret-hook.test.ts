import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomInt, randomUUID } from "node:crypto";
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // See "starts no Git maintenance after a commit".
  git("config", "maintenance.auto", "false");
  cpSync(join(root, ".githooks"), join(repo, ".githooks"), { recursive: true });
  copyFileSync(join(root, ".gitleaks.toml"), join(repo, ".gitleaks.toml"));

  // Install the hook the same way `npm install` does.
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    scripts: { prepare: string };
  };
  execFileSync("/bin/sh", ["-c", manifest.scripts.prepare], { cwd: repo, env });
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("the repository of these tests", () => {
  // A commit starts Git's maintenance in the background, unless the
  // repository turns it off. After a commit of many new objects, such as the
  // history test makes, it may repack them, and it then writes into .git
  // while afterEach removes the repository, which fails with ENOTEMPTY.
  it("starts no Git maintenance after a commit", () => {
    writeFileSync(join(repo, "notes.txt"), "A bus ride from here to there.\n");
    git("add", "notes.txt");
    const traced = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", "probe"], {
      cwd: repo,
      env: { ...env, GIT_TRACE: "1" },
      encoding: "utf8",
    });

    expect(traced.status).toBe(0);
    expect(traced.stderr).toContain("built-in: git commit");
    expect(traced.stderr).not.toContain("maintenance");
  });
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

  // gitleaks gives up when the git it runs writes to stderr, as git does
  // with a trace on, and still says it found nothing and exits 0. So the
  // hook runs git without traces, and refuses when the scan stops on an
  // error.
  it.each(["GIT_TRACE", "GIT_TRACE2", "GIT_TRACE2_EVENT", "GIT_TRACE2_PERF", "GIT_TRACE_PERFORMANCE", "GIT_TRACE_REFS"])(
    "refuses a key while %s is on",
    (name) => {
      writeFileSync(join(repo, "config.txt"), `const value = "${vendorShaped}";\n`);
      git("add", "config.txt");
      const result = spawnSync("git", ["commit", "-m", "probe"], { cwd: repo, env: { ...env, [name]: "1" }, encoding: "utf8" });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/leaks found: 1/);
      expect(result.stdout + result.stderr).toContain("config.txt");
      expect(commitCount()).toBe("0");
    },
  );

  it("lets an ordinary commit through while a trace is on", () => {
    writeFileSync(join(repo, "notes.txt"), "A bus ride from here to there.\n");
    git("add", "notes.txt");
    const result = spawnSync("git", ["commit", "-m", "probe"], { cwd: repo, env: { ...env, GIT_TRACE: "1" }, encoding: "utf8" });

    expect(result.status).toBe(0);
    expect(commitCount()).toBe("1");
  });

  it("refuses to commit when the scan stops on an error", () => {
    // A git that writes a line to stderr first, as git does for a warning.
    // The hook runs on its own: a hook that git runs finds the folder of
    // git's own programs first on its PATH.
    const realGit = execFileSync("/bin/sh", ["-c", "command -v git"], { env, encoding: "utf8" }).trim();
    const bin = mkdtempSync(join(tmpdir(), "turfer-bin-"));
    try {
      writeFileSync(join(bin, "git"), `#!/bin/sh\necho "warning: made up for a test" >&2\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
      writeFileSync(join(repo, "notes.txt"), "A bus ride from here to there.\n");
      git("add", "notes.txt");
      const result = spawnSync("/bin/sh", [join(repo, ".githooks", "pre-commit")], {
        cwd: repo,
        env: { ...env, PATH: `${bin}:${process.env["PATH"] ?? ""}` },
        encoding: "utf8",
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("[git] warning: made up for a test");
      expect(result.stderr).toContain("the scan stopped on an error");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });
});

// Every kind of key in keys.md, made up at runtime: random bytes in the shape
// of the real thing. The default rules of gitleaks know few of these shapes,
// and not the private key of age that opens every backup (finding M9 of the
// D2 review of step 3.8b). Each needs a rule of its own in .gitleaks.toml.
const base64 = (bytes: number) => randomBytes(bytes).toString("base64");
const hex = (bytes: number) => randomBytes(bytes).toString("hex");
const pick = (alphabet: string, length: number) => Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join("");
const letters = "abcdefghijklmnopqrstuvwxyz";
const alphanumeric = `${letters}${letters.toUpperCase()}0123456789`;
const urlSafe = `${alphanumeric}-_`;
const bech32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l".toUpperCase();
const joined = (...parts: string[]) => parts.join("");

const shapes: [string, string, () => string][] = [
  ["a database address with a password", "DATABASE_URL", () => joined("postgres", "://turfer_app:", pick(alphanumeric, 32), "@db.example.test:5432/turfer")],
  ["a key of the sign-in", "AUTH_SERVER_SECRET", () => base64(48)],
  ["one key for notes", "NOTE_KEYS", () => joined("1:", base64(48))],
  // config.ts takes a key from 32 characters on, also in base64url: each
  // alone, so that the case fails whenever that key is missed.
  ["one shorter key for notes", "NOTE_KEYS", () => joined("1:", base64(32))],
  ["the shortest key for notes", "NOTE_KEYS", () => joined("1:", base64(24))],
  ["a key for notes in base64url", "NOTE_KEYS", () => joined("1:", randomBytes(32).toString("base64url"))],
  // config.ts takes versions up to six digits, and padding counts in the 32.
  ["a key for notes with a high version", "NOTE_KEYS", () => joined("1000:", base64(32))],
  ["a key for notes of 32 characters with padding", "NOTE_KEYS", () => joined("1:", base64(23))],
  // The edges config.ts takes: a version of six digits, and 30 characters
  // with two = of padding.
  ["a key for notes with a version of six digits", "NOTE_KEYS", () => joined("999999:", base64(32))],
  ["a key for notes of 30 characters and two = of padding", "NOTE_KEYS", () => joined("1:", base64(22))],
  // The pepper of the passwords has the shape of the keys for notes, version
  // and all: the same rule finds it.
  ["a pepper for passwords", "PASSWORD_PEPPERS", () => joined("1:", base64(48))],
  ["a new pepper next to the old one", "PASSWORD_PEPPERS", () => joined("2:", base64(48), ",1:", base64(48))],
  ["a secret of R2", "BACKUP_S3_SECRET_ACCESS_KEY", () => hex(32)],
  ["the private key of age", "AGE_IDENTITY", () => joined("AGE-SECRET-KEY-", "PQ-1", pick(bech32, 58))],
  ["a token of Coolify", "COOLIFY_TOKEN", () => joined(String(randomInt(1, 999)), "|", pick(alphanumeric, 40))],
  ["a token of Coolify with its checksum", "COOLIFY_TOKEN", () => joined(String(randomInt(1, 999)), "|", pick(alphanumeric, 40), hex(4))],
  ["a webhook of Coolify", "COOLIFY_STAGING_WEBHOOK", () => joined("https", "://coolify.example.test/api/v1/deploy?uuid=", pick(letters, 24), "&force=false")],
  ["a webhook of Discord", "DISCORD_WEBHOOK", () => joined("https", "://discord.com/api/webhooks/", String(randomInt(1e9, 9e9)), String(randomInt(1e8, 9e8)), "/", pick(urlSafe, 68))],
  ["the APP_KEY of Coolify", "APP_KEY", () => joined("base64", ":", base64(32))],
  ["the client secret of Google", "GOOGLE_CLIENT_SECRET", () => joined("GOC", "SPX-", pick(urlSafe, 28))],
  [
    "the private key of Apple",
    "APPLE_PRIVATE_KEY",
    () => generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString().trim(),
  ],
];

// Where a key ends up by accident: a settings line, code, a handbook, a table,
// a command and JSON. Half of them leave the name of the setting out.
const contexts: [string, string, (name: string, value: string) => string][] = [
  ["a settings line", "values.txt", (name, value) => `${name}=${value}\n`],
  ["code", "fixture.ts", (_name, value) => `export const value = ${JSON.stringify(value)};\n`],
  ["a sentence in Markdown", "notes.md", (name, value) => `Set \`${name}\` to \`${value}\` in Coolify.\n`],
  // A bar inside a cell is written \| in Markdown, as in a token of Coolify.
  ["a row of a Markdown table", "table.md", (name, value) => `| Name | Value |\n| --- | --- |\n| ${name} | ${value.replaceAll("|", "\\|")} |\n`],
  ["a command", "run.sh", (name, value) => `export ${name}='${value}'\n`],
  ["JSON", "data.json", (_name, value) => `${JSON.stringify({ value })}\n`],
];

// Two keys have the shape of ordinary data: the password of the mail
// service is a UUID, as every id in Turfer is, and the key id of R2 is 32 hex
// digits. Only next to their name can a scan tell them apart, so they are
// tried there, in every kind of file.
const uuid = () => randomUUID();
const named: [string, string, () => string][] = [
  ["the password of the mail service", "SMTP_PASSWORD", uuid],
  ["the key id of R2", "BACKUP_S3_ACCESS_KEY_ID", () => hex(16)],
];
const namedContexts: [string, string, (name: string, value: string) => string][] = [
  ...contexts.filter(([context]) => !["code", "JSON"].includes(context)),
  ["code", "fixture.ts", (name, value) => `export const ${name} = ${JSON.stringify(value)};\n`],
  ["JSON", "data.json", (name, value) => `${JSON.stringify({ [name]: value })}\n`],
];

const caseOf = (shape: string, name: string, make: () => string, [context, file, write]: (typeof contexts)[number]) => {
  const value = make();
  return [shape, context, file, write(name, value), value] as const;
};
// A key of the sign-in that starts with the given character: about 1 key in
// 32 starts with + and 1 in 32 with /, where no word boundary marks its start.
const keyStarting = (first: string) => `${first}${base64(48).slice(1)}`;
// 64 letters and digits, as a long identifier.
const identifier = () => `x${base64(48).replace(/[+/]/g, "A").slice(1)}`;
// The entropy of a value, as gitleaks computes it for a secret.
const entropyOf = (value: string) => {
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  return [...counts.values()].reduce((sum, count) => sum - (count / value.length) * Math.log2(count / value.length), 0);
};
const firsts = ["+", "/", "k"];
const separators: [string, string][] = [
  [" ", "a space"],
  [",", "a comma"],
  [";", "a semicolon"],
  ["\t", "a tab"],
  ["\n", "a new line"],
  ["_", "an underscore"],
];
const afterADigest: [string, string][] = firsts.flatMap((first) => [
  ...separators.map(([between, name]): [string, string] => [
    `a key starting with ${first} right after a digest and ${name}`,
    `sha256:${hex(32)}${between}${keyStarting(first)}\n`,
  ]),
  [`a key starting with ${first} right after a digest in a compact table`, `|sha256:${hex(32)}|${keyStarting(first)}|\n`],
]);

const cases = [
  ...shapes.flatMap(([shape, name, make]) => contexts.map((context) => caseOf(shape, name, make, context))),
  ...named.flatMap(([shape, name, make]) => namedContexts.map((context) => caseOf(shape, name, make, context))),
];

// A piece from the middle of a value, long enough to be no accident.
const pieceOf = (value: string) => value.slice(Math.floor(value.length / 3), Math.floor(value.length / 3) + 12);

// Attributes in the tree could mark a file as binary or without a diff, and
// git would then show gitleaks no text of it. The hook and the job secrets
// give git an empty tree to read attributes from instead.
const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const withoutTreeAttributes = {
  GIT_CONFIG_COUNT: "3",
  GIT_CONFIG_KEY_0: "attr.tree",
  GIT_CONFIG_VALUE_0: emptyTree,
  GIT_CONFIG_KEY_1: "core.attributesFile",
  GIT_CONFIG_VALUE_1: "/dev/null",
  GIT_CONFIG_KEY_2: "color.diff",
  GIT_CONFIG_VALUE_2: "never",
};

describe("the rules of .gitleaks.toml", () => {
  // The hook names the rule, the file and the line, and prints no part of
  // the key: what a hook prints ends up in a terminal, a log or a chat.
  it.each(cases)("refuse %s in %s, and print no part of it", (_shape, _context, file, content, value) => {
    const { status, output } = commit(file, content);

    expect(status).not.toBe(0);
    expect(output).toContain("leaks found");
    expect(output).toContain(file);
    expect(output).not.toContain(pieceOf(value));
    expect(commitCount()).toBe("0");
  });

  // The same files in a history, read the way the job secrets reads it,
  // also when the tree marks every file as one without a diff.
  it("find each of them in the history too", () => {
    writeFileSync(join(repo, ".gitattributes"), "* -diff\n*.md binary\n");
    for (const [index, [, , file, content]] of cases.entries()) writeFileSync(join(repo, `${String(index)}-${file}`), content);
    git("add", "--all");
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", "history"], { cwd: repo, env });
    const report = join(repo, "..", `${repo.split("/").pop() ?? "repo"}-report.json`);
    const result = spawnSync(
      "gitleaks",
      ["git", "--redact", "--no-banner", "--config", join(repo, ".gitleaks.toml"), "--ignore-gitleaks-allow", "--report-path", report, repo],
      { env: { ...env, ...withoutTreeAttributes }, encoding: "utf8" },
    );
    const found = new Set((JSON.parse(readFileSync(report, "utf8")) as { File: string }[]).map((leak) => leak.File));
    rmSync(report, { force: true });

    expect(result.status).toBe(1);
    expect(cases.map(([, , file], index) => `${String(index)}-${file}`).filter((file) => !found.has(file))).toEqual([]);
  });

  // An exception lets through a whole placeholder, or a digest named as
  // such, never a key that merely stands beside such a word.
  it.each([
    ["a user name that says password", joined("postgres", "://password_user:", pick(alphanumeric, 32), "@db.example.test/turfer")],
    ["a password with a placeholder word in it", joined("postgres", "://turfer_app:", pick(alphanumeric, 12), "invented", pick(alphanumeric, 12), "@db.example.test/turfer")],
    ["a key right after the = of a setting with a plain name", `VALUE=${base64(48)}\n`],
    ["a value beside the word checksum", `const backup = "${hex(32)}"; // checksum of nothing\n`],
    ["a value on the line of a digest", `sha256:${"0".repeat(64)} backup ${hex(32)}\n`],
    ["a value after a plain colon", `backup:${hex(32)}\n`],
    ["a value right after a digest and a comma", `sha256:${hex(32)},${hex(32)}\n`],
    ["a value right after a digest and a space", `sha256:${hex(32)} ${hex(32)}\n`],
    ["a value on the line after a digest", `digest: sha256:${hex(32)}\n${hex(32)}\n`],
    ...afterADigest,
    // 40 hex digits between slashes are a commit only after the word that
    // names one in a link; in a value of their own they are no exception.
    ["a value that holds 40 hex digits between slashes", `${joined("aBcDeFgHiJkLmNoPqRsTuV/", "0123456789abcdef0123456789abcdef01234567", "/")}\n`],
    // The end of the rule for hex takes an underscore, so that a hex key
    // right before one is found.
    ["a hex key right before an underscore", `${hex(32)}_backup\n`],
    ["a second value on a line that computes a digest", `expect(createHash("sha256").update(text).digest("hex")).toBe("${hex(32)}"); const backup = "${hex(32)}";`],
    ["a password with a placeholder after it", joined("postgres", "://turfer_app:", pick(alphanumeric, 24), "${suffix}@db.example.test/turfer")],
  ])("refuse %s", (_name, content) => {
    const { status } = commit("values.txt", content);

    expect(status).not.toBe(0);
    expect(commitCount()).toBe("0");
  });

  it.each([
    ["the placeholder of the handbooks", joined("postgres", "://turfer_app:WACHTWOORD@db.example.test/turfer")],
    // An address with a port and a long path, or a place in a stack trace,
    // looks like a version and a key to a careless rule.
    ["an address of the gallery", joined("http", "://127.0.0.1:5173/gallery/components/date-picker")],
    ["an address in a test", `await page.goto("${joined("http", "://127.0.0.1:5173/gallery/screens/ride-form-landscape")}");`],
    ["a callback on this machine", joined("http", "://127.0.0.1:8080/v1/auth/callback/google-staging")],
    ["the database of a test", joined("postgres", "://turfer@127.0.0.1:5433/turfer_e2e_import_export_roundtrip")],
    ["a place in a stack trace", "    at someLongFunctionName (apps/web/src/ride-form.ts:12:someLongIdentifierThatGoesOnAndOnAndOn)"],
    // A hash of 64 bytes in base64, with padding, as npm writes it: no 64
    // characters of it count as a key, also when a + stands right before its
    // last 64, where a key may start at a word boundary.
    ["the integrity of a package", `"integrity": "sha512-${((hash) => `${hash.slice(0, 21)}+A${hash.slice(23)}`)(base64(64))}"`],
    // A link to a commit, or to a file at a commit: its path and the 40 hex
    // digits of the commit can make 64 characters of high entropy. Each hash
    // is fixed, so that a missing exception always shows.
    ["a link to a commit", `Fixed in ${joined("https", "://git.example.test/acme/turfer/pull/100/commits/0123456789abcdef0123456789abcdef01234567")}.`],
    ["a link to a file at a commit", `See ${joined("https", "://git.example.test/acme/turfer/blob/89abcdef0123456789abcdef0123456789abcdef/README.md")}.`],
    ["a link to a file at a commit after a dash", `See ${joined("https", "://git.example.test/acme/a-/blob/9f3c2a1b7d4e5f60a1b2c3d4e5f60718293a4b5c/sloivrtxamzxqzeqy.ts")}.`],
    // The rules after an underscore reach a link with one in its path; and
    // a long path after the commit leaves its 40 hex digits at the start.
    ["a link to a commit with an underscore in its path", `See ${joined("https", "://git.example.test/acme/my_aBcDeFgHiJkLmNo/commits/0123456789abcdef0123456789abcdef01234567")}`],
    ["a link to a file deep in a commit", `See ${joined("https", "://git.example.test/acme/turfer/blob/89abcdef0123456789abcdef0123456789abcdef/apps/web/src/signInPage.ts")}.`],
    ["a link to a file deep in a commit, from the slash before it", `See ${joined("https", "://git.example.test/acme/turfer/blob/89abcdef0123456789abcdef0123456789abcdef/apps/web/src/RideFormX.ts")}.`],
    ["a made-up password that says so", joined("postgres", "://turfer:invented-auth@127.0.0.1:5432/turfer")],
    ["a variable in its place", joined("postgres", "://turfer_app:${POSTGRES_PASSWORD}@db.example.test/turfer")],
    ["a placeholder between brackets", joined("postgres", "://turfer_backup:<WACHTWOORD>@db.example.test/turfer")],
    ["code that builds the password", joined("postgres", "://turfer_backup:${first}${encodeURIComponent(second)}@db.example.test/turfer")],
    ["a digest that a test computes", `expect(createHash("sha256").update(text).digest("hex")).toBe("${hex(32)}");`],
    ["the digest of an image", `FROM node:26.15.1-alpine@sha256:${hex(32)} AS web`],
    ["a digest named as such", `checksum sha256:${hex(32)}`],
  ])("let %s through", (_name, content) => {
    expect(commit("values.txt", `${content}\n`).status).toBe(0);
  });

  // What the rules find in one file, read from gitleaks' report: what each
  // rule matched, and the secret in it.
  function leaksIn(content: string): { RuleID: string; Match: string; Secret: string }[] {
    const folder = mkdtempSync(join(tmpdir(), "turfer-row-"));
    try {
      writeFileSync(join(folder, "values.txt"), content);
      const result = spawnSync("gitleaks", ["dir", "--no-banner", "--config", join(root, ".gitleaks.toml"), "--report-format", "json", "--report-path", "-", folder], {
        env,
        encoding: "utf8",
      });
      return JSON.parse(result.stdout) as { RuleID: string; Match: string; Secret: string }[];
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  const secretsIn = (content: string) => new Set(leaksIn(content).map((leak) => leak.Secret));

  // A rule may take the character on either side of a value, to know where
  // it starts and ends, but never a piece of the value next to it: a report
  // of the match would show that one too. Two keys on one line, and a key
  // after other values.
  it.each([" ", ",", ", ", ";", "\t", "_"].flatMap((between) => firsts.map((first) => [between, first] as const)))(
    "take nothing of another value in a match, with %j between the values, the keys starting with %s",
    (between, first) => {
      const rows = [
        [keyStarting(first), keyStarting(first)].join(between),
        [hex(32), keyStarting(first)].join(between),
        [hex(32).toUpperCase(), keyStarting(first), keyStarting(first)].join(between),
        ["a", hex(32).toUpperCase(), keyStarting(first)].join(between),
      ];
      const leaks = leaksIn(`${rows.join("\n")}\n`);

      expect(leaks.length).toBeGreaterThan(0);
      for (const leak of leaks) {
        // The match without one character before and one after the value.
        const value = leak.Match.replace(/^[^A-Za-z0-9+/]/, "").replace(/[^A-Za-z0-9+/=]$/, "");
        expect(value, leak.RuleID).toBe(leak.Secret);
      }
    },
  );

  // A key right after an underscore, after another value or a key: the value
  // before takes the underscore along, and leaves no word boundary where the
  // key starts.
  it.each(
    [
      ["a digest", (key: string) => `${hex(32)}_${key}`],
      ["a key", (key: string) => `${keyStarting("Q")}_${key}`],
      ["a name and a digest", (key: string) => `X=${hex(32)}_${key}`],
      ["two keys", (key: string) => `${keyStarting("Q")}_${keyStarting("Q")}_${key}`],
      // Here the value before comes after an underscore itself: two rules
      // take it with the underscores on either side of it.
      ["a word, an underscore and 64 hex digits in capitals", (key: string) => `a_${hex(32).toUpperCase()}_${key}`],
      ["a name, an underscore and 64 hex digits in capitals, in the middle of a line", (key: string) => `x A_${hex(32).toUpperCase()}_${key} y`],
      ["a word, an underscore and an identifier of 64 characters", (key: string) => `x_${identifier()}_${key}`],
      ["a word, an underscore and a key", (key: string) => `X_${keyStarting("Q")}_${key}`],
    ].flatMap(([name, write]) => firsts.map((first) => [name, first, write] as const)),
  )("find a key after %s and an underscore, starting with %s", (_name, first, write) => {
    const key = keyStarting(first);

    expect(secretsIn(`${(write as (key: string) => string)(key)}\n`).has(key)).toBe(true);
  });

  // A key between two other values joined by underscores: the rule for a key
  // after an underscore takes the underscore after it too, so the key itself
  // is what the test looks for.
  it.each(
    [
      ["64 hex digits in capitals", () => hex(32).toUpperCase()],
      ["keys", () => keyStarting("Q")],
    ].flatMap(([name, value]) => firsts.map((first) => [name, first, value] as const)),
  )("find a key between %s, joined by underscores, starting with %s", (_name, first, value) => {
    const key = keyStarting(first);
    const other = value as () => string;

    expect(secretsIn(`${other()}_${key}_${other()}\n`).has(key)).toBe(true);
  });

  // The exception for links holds only for the word of a commit right after
  // a slash (or at the start of the match), its 40 hex digits and their end,
  // in each rule that has it: a made-up value that holds a piece of a link
  // is still found. Each value is fixed, has an entropy above 4.5, and only
  // the rule named reaches it.
  const commitHash = "0123456789abcdef0123456789abcdef01234567";
  it.each([
    ["the word glued to the letters before it", "turfer-base64-key", (value: string) => `x ${value} y`, `aBcDeFgHiJkLmNoPqRtree/${commitHash}/`],
    ["the 40 hex digits followed by more letters", "turfer-base64-key", (value: string) => `x ${value} y`, `Gh/tree/${commitHash}IjKlMnOpQrStUvWx`],
    ["a value that starts with + right after a slash", "turfer-base64-key-starting-with-a-sign", (value: string) => `x /${value} y`, `+BcDeFgHiJkLmNoPqRtree/${commitHash}/`],
    [
      "a value between underscores after 64 hex digits",
      "turfer-base64-key-after-an-underscore",
      (value: string) => `${hex(32).toUpperCase()}_${value}_x`,
      `aBcDeFgHiJkLmNoPqRtree/${commitHash}/`,
    ],
    [
      "the last value of a row joined by underscores",
      "turfer-base64-key-last-in-a-row-of-underscores",
      (value: string) => `x_${hex(32).toUpperCase()}_${value}`,
      `aBcDeFgHiJkLmNoPqRtree/${commitHash}/`,
    ],
    // The end of the exception, in each rule that has it.
    ["the 40 hex digits followed by more letters, after a + right after a slash", "turfer-base64-key-starting-with-a-sign", (value: string) => `x /${value} y`, `+B/tree/${commitHash}IjKlMnOpQrStUvWx`],
    [
      "the 40 hex digits followed by more letters, between underscores after 64 hex digits",
      "turfer-base64-key-after-an-underscore",
      (value: string) => `${hex(32).toUpperCase()}_${value}_x`,
      `Gh/tree/${commitHash}IjKlMnOpQrStUvWx`,
    ],
    [
      "the 40 hex digits followed by more letters, last in a row joined by underscores",
      "turfer-base64-key-last-in-a-row-of-underscores",
      (value: string) => `x_${hex(32).toUpperCase()}_${value}`,
      `Gh/tree/${commitHash}IjKlMnOpQrStUvWx`,
    ],
  ])("refuse a made-up value that holds a piece of a link: %s", (_name, rule, write, value) => {
    expect(entropyOf(value)).toBeGreaterThan(4.5);
    const leaks = leaksIn(`${write(value)}\n`);

    expect(leaks.filter((leak) => leak.Secret === value).map((leak) => leak.RuleID)).toEqual([rule]);
  });

  // The exception for a link to a commit holds for the link alone: a key on
  // the same line, or in the query of the link, is still found.
  it.each(
    [
      ["on the line of a link to a file at a commit", (key: string) => `See ${joined("https", "://git.example.test/acme/turfer/blob/89abcdef0123456789abcdef0123456789abcdef/README.md")} and ${key}`],
      ["in the query of a link to a file at a commit", (key: string) => joined("https", "://git.example.test/acme/turfer/blob/89abcdef0123456789abcdef0123456789abcdef/README.md?token=", key)],
      ["on the line of a link to a commit", (key: string) => `${joined("https", "://git.example.test/acme/turfer/commit/0123456789abcdef0123456789abcdef01234567")} ${key}`],
      // The same for the two rules after an underscore.
      [
        "between underscores on the line of a link to a file at a commit",
        (key: string) => `${joined("https", "://git.example.test/acme/turfer/blob/89abcdef0123456789abcdef0123456789abcdef/README.md")} and ${hex(32).toUpperCase()}_${key}_x`,
      ],
      [
        "last in a row of underscores on the line of a link to a file at a commit",
        (key: string) => `${joined("https", "://git.example.test/acme/turfer/blob/89abcdef0123456789abcdef0123456789abcdef/README.md")} and X_${hex(32).toUpperCase()}_${key}`,
      ],
    ].flatMap(([name, write]) => firsts.map((first) => [name, first, write] as const)),
  )("find a key %s, starting with %s", (_name, first, write) => {
    const key = keyStarting(first);

    expect(secretsIn(`${(write as (key: string) => string)(key)}\n`).has(key)).toBe(true);
  });

  // A key right after other values, each taking only its own characters:
  // three values in a row (a long digest, a short one in capitals, a key),
  // and three keys side by side. Every key is found, also one that starts
  // with + or /, where no word boundary marks its start.
  it.each(
    [...separators.map(([between]) => between), ", ", "|"].flatMap((between) => firsts.map((first) => [between, first] as const)),
  )("find every key among values in a row, with %j between them, the keys starting with %s", (between, first) => {
    const keys = [keyStarting(first), keyStarting(first), keyStarting(first), keyStarting(first)];
    const rows = [[hex(64), hex(32).toUpperCase(), keys[0]].join(between), keys.slice(1).join(between)];
    const found = secretsIn(`${rows.join("\n")}\n`);

    expect(keys.filter((key) => !found.has(key))).toEqual([]);
  });

  // In a string of JSON or code a key on a line of its own comes right after
  // the letter of an escape (\n, \t, \r), which is a base64 character too.
  it.each([
    ["JSON", (keys: string[]) => JSON.stringify({ content: `# keys\n${keys.join("\n")}\n` })],
    ["a string with a tab", (keys: string[]) => `const row = "AUTH_SERVER_SECRET\\t${keys.join("\\t")}";`],
    ["a string with a return", (keys: string[]) => `const row = "a\\r\\n${keys.join("\\r\\n")}";`],
    ["a string with a return alone", (keys: string[]) => `const row = "a\\r${keys.join("\\r")}";`],
  ])("find every key after an escape in %s", (_name, write) => {
    const keys = [keyStarting("k"), keyStarting("Q"), keyStarting("7")];
    const found = secretsIn(`${write(keys)}\n`);

    expect(keys.filter((key) => !found.has(key))).toEqual([]);
  });

  // config.ts reads a list as version:key pairs: each key is found, also
  // short ones that only the rule for keys for notes can see.
  it("find both keys of a list of keys for notes", () => {
    const keys = [base64(24), base64(23)];
    const found = secretsIn(`NOTE_KEYS=2:${keys[0] ?? ""},1:${keys[1] ?? ""}\n`);

    expect(keys.filter((key) => !found.has(key))).toEqual([]);
  });

  it("print no piece of two keys on lines that follow each other", () => {
    const keys = [base64(48), base64(48)];
    const { status, output } = commit("values.txt", `${keys.join("\n")}\n`);

    expect(status).not.toBe(0);
    for (const key of keys) expect(output).not.toContain(pieceOf(key));
  });

  // A random key of 32 characters, the least config.ts takes, can fall to
  // an entropy near 3.8. This one has about 3.56.
  it("refuse a key for notes of low entropy", () => {
    const value = `${"ABCDEFGHIJKL".repeat(2)}ABCDEFGH`;

    expect(commit("values.txt", `export const value = "1:${value}";\n`).status).not.toBe(0);
  });

  // About 1 in 4,600 random hex keys has an entropy under 3.5; none of a
  // million fell under 3.0. The rule must not miss such a key.
  it("refuse a hex key of low entropy", () => {
    // Ten digits evenly: an entropy of about 3.3.
    const value = `${"0123456789".repeat(6)}0123`;

    expect(commit("values.txt", `const backup = "${value}";\n`).status).not.toBe(0);
  });
});

// An allow marker on a line, a .gitleaksignore or a config of its own
// would switch the scan off for whatever it names, in the hook and in CI at
// once (finding L6 of the D2 review of step 3.8b). The hook and the job name
// the config of the repository and ignore such lines; a .gitleaksignore is
// read wherever it lies, so none may exist.
describe("ways around the scan", () => {
  const allowMarker = ["gitleaks", "allow"].join(":");

  it("refuses a key on a line that asks to be allowed", () => {
    const { status } = commit("fixture.ts", `export const value = "${vendorShaped}"; // ${allowMarker}\n`);

    expect(status).not.toBe(0);
    expect(commitCount()).toBe("0");
  });

  it("scans a file that the tree marks as binary or without a diff", () => {
    writeFileSync(join(repo, ".gitattributes"), "*.txt -diff\n*.md binary\n");
    git("add", ".gitattributes");
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", "attributes"], { cwd: repo, env });

    for (const file of ["values.txt", "notes.md"]) {
      const { status } = commit(file, `AGE_IDENTITY=${joined("AGE-SECRET-KEY-", "PQ-1", pick(bech32, 58))}\n`);
      expect(status, file).not.toBe(0);
      git("reset", "--quiet");
    }
    expect(commitCount()).toBe("1");
  });

  // Personal settings of git reach the diff that gitleaks reads too: an
  // attributes file of one's own, or colours in the diff. The hook sets both
  // aside, and refuses while the clone has attributes of its own.
  it.each([
    ["an attributes file of one's own", (folder: string) => `[core]\n\tattributesFile = ${join(folder, "attributes")}\n`],
    ["colours in every diff", () => "[color]\n\tdiff = always\n\tui = always\n"],
  ])("scans what personal settings would hide: %s", (_name, settings) => {
    const folder = mkdtempSync(join(tmpdir(), "turfer-git-"));
    try {
      writeFileSync(join(folder, "attributes"), "*.txt binary\n");
      writeFileSync(join(folder, "config"), settings(folder));
      writeFileSync(join(repo, "values.txt"), `AGE_IDENTITY=${joined("AGE-SECRET-KEY-", "PQ-1", pick(bech32, 58))}\n`);
      git("add", "values.txt");
      const probe = spawnSync("git", ["commit", "-m", "probe"], { cwd: repo, env: { ...env, GIT_CONFIG_GLOBAL: join(folder, "config") }, encoding: "utf8" });

      expect(probe.status).not.toBe(0);
      expect(commitCount()).toBe("0");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("refuses to commit while the clone has attributes of its own", () => {
    writeFileSync(join(repo, ".git", "info", "attributes"), "*.txt binary\n");
    const { status, output } = commit("notes.txt", "A bus ride from here to there.\n");

    expect(status).not.toBe(0);
    expect(output).toContain("info/attributes");
    expect(commitCount()).toBe("0");
  });

  // gitleaks reads a .gitleaksignore in the folder it scans whatever its
  // flags say, so the hook refuses while there is one, staged or not.
  it("refuses to commit while a .gitleaksignore exists", () => {
    writeFileSync(join(repo, ".gitleaksignore"), "anything:values.txt:generic-api-key:1\n");
    const { status, output } = commit("notes.txt", "A bus ride from here to there.\n");

    expect(status).not.toBe(0);
    expect(output).toContain(".gitleaksignore");
    expect(commitCount()).toBe("0");
  });

  it("refuses to commit without the config", () => {
    rmSync(join(repo, ".gitleaks.toml"));

    expect(commit("notes.txt", "A bus ride from here to there.\n").status).not.toBe(0);
    expect(commitCount()).toBe("0");
  });

  it("are not in the repository", () => {
    const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n");
    const marked = spawnSync("git", ["grep", "--ignore-case", "--files-with-matches", "--fixed-strings", allowMarker], { cwd: root, encoding: "utf8" });

    expect(tracked.filter((path) => path.split("/").pop() === ".gitleaksignore")).toEqual([]);
    // No attributes either: one could hide a file from the scan where git
    // does not use the empty tree that the hook and the job give it.
    expect(tracked.filter((path) => path.split("/").pop() === ".gitattributes")).toEqual([]);
    expect(tracked.filter((path) => /(^|\/)\.?gitleaks\.toml$/.test(path))).toEqual([".gitleaks.toml"]);
    expect(marked.stdout).toBe("");
  });

  // The default rules come with gitleaks' own list of paths it skips
  // (keys.md); this config adds no exception of its own by path.
  it("keeps the default rules and adds no exception of its own by path", () => {
    const config = readFileSync(join(root, ".gitleaks.toml"), "utf8");
    const lines = config.split("\n").map((line) => line.trim());

    expect(lines).toContain("[extend]");
    expect(lines).toContain("useDefault = true");
    // Whatever the spelling (a table, an array of tables, a dotted or inline
    // key): outside comments the word allowlist stands only in the headers
    // of the eight narrow exceptions, and nothing skips paths, commits or
    // words.
    const code = config
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const named = code.split("\n").filter((line) => /allowlist/i.test(line));
    expect(named).toEqual(Array.from({ length: 8 }, () => "[[rules.allowlists]]"));
    expect(code).not.toMatch(/disabledRules|\bpaths\b|\bcommits\b|\bstopwords\b/i);
    // Each exception for links looks at the match alone, never at the whole
    // line, where a key may stand beside the link.
    const codeLines = code.split("\n");
    const forLinks = codeLines.flatMap((line, index) => (line.includes("(?:commit[s]?|blob|tree)") ? [codeLines[index - 1]] : []));
    expect(forLinks).toEqual(Array.from({ length: 4 }, () => 'regexTarget = "match"'));
    // A rule of its own with the id of a default rule would replace it.
    const ids = [...code.matchAll(/^id = "([^"]*)"$/gm)].map(([, id]) => id);
    expect(ids.length).toBeGreaterThan(10);
    expect(ids.filter((id) => !id?.startsWith("turfer-"))).toEqual([]);
  });

  it("is run with the config of the repository, without allow lines and attributes, in the hook and in CI", () => {
    const hook = readFileSync(join(root, ".githooks", "pre-commit"), "utf8");
    const ci = readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8");
    const attributes = Object.entries(withoutTreeAttributes);

    // Without colours, so that an error in the log is found.
    expect(hook).toMatch(/gitleaks git --pre-commit .*--no-color --config "\$top\/\.gitleaks\.toml" --ignore-gitleaks-allow/);
    for (const [name, value] of attributes) expect(hook).toContain(`${name}=${value}`);
    expect(hook).toContain(".gitleaksignore");
    expect(ci).toMatch(/git --redact --no-banner --no-color --config \/repo\/\.gitleaks\.toml --ignore-gitleaks-allow --log-opts="--all --full-history --diff-merges=first-parent" \/repo/);
    for (const [name, value] of attributes) expect(ci).toContain(`--env ${name}=${value}`);
    expect(ci).toContain("test ! -e .gitleaksignore");
  });
});
