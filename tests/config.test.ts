import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { inventedEnv } from "./config-fixture.ts";
import {
  ConfigError,
  loadConfig,
  loadMigrationConfig,
  migrationVariableNames,
  settingsOf,
  variableNames,
} from "../apps/server/src/config.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

// Made-up settings. Nothing here reaches a real service.
const local: Record<string, string> = { ...inventedEnv };

const production = {
  ...local,
  NODE_ENV: "production",
  APP_URL: "https://turfer.example",
  ADMIN_URL: "https://admin.turfer.example",
  SMTP_HOST: "smtp.mail.example",
  SMTP_PORT: "465",
  SMTP_USER: "invented-user",
  SMTP_PASSWORD: "invented-password",
};

const without = (env: Record<string, string>, ...names: string[]) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));

function failureOf(env: Record<string, string>) {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) {
      return error;
    }
    throw error;
  }
  throw new Error("The configuration was accepted");
}

describe("configuration", () => {
  it("accepts a local setup without a mail login", () => {
    expect(loadConfig(local)).toMatchObject({
      NODE_ENV: "development",
      APP_URL: "http://127.0.0.1:8080",
      SMTP_PORT: 1025,
    });
  });

  it("accepts a production setup", () => {
    expect(loadConfig(production)).toMatchObject({ NODE_ENV: "production" });
  });

  it.each(Object.keys(local))("names %s when it is missing", (name) => {
    const failure = failureOf(without(local, name));

    expect(failure.missing).toEqual([name]);
    expect(failure.message).toContain(name);
  });

  it("counts an empty or blank value as missing", () => {
    const failure = failureOf({ ...local, MAIL_FROM: "", GOOGLE_CLIENT_ID: "  " });

    expect(failure.missing).toEqual(["MAIL_FROM", "GOOGLE_CLIENT_ID"]);
  });

  it("names every problem at once", () => {
    const failure = failureOf({ SMTP_PORT: "mail" });

    expect(failure.missing).toContain("DATABASE_URL");
    expect(failure.missing).toContain("GOOGLE_CLIENT_SECRET");
    expect(failure.invalid).toEqual(["SMTP_PORT"]);
  });

  it("wants the mail login in production", () => {
    const failure = failureOf(without(production, "SMTP_USER", "SMTP_PASSWORD"));

    expect(failure.missing).toEqual(["SMTP_USER", "SMTP_PASSWORD"]);
  });

  // A login to the mail service is a user and its password, also on a Mac:
  // one alone would send without a login, or ask one without a password
  // (the second external review of turfer#117).
  it.each([
    ["a password without a user", { SMTP_PASSWORD: "invented-password" }, "SMTP_USER"],
    ["a user without a password", { SMTP_USER: "invented-user" }, "SMTP_PASSWORD"],
  ])("refuses %s outside production, naming only the other", (_name, login, name) => {
    const failure = failureOf({ ...local, ...login });
    expect([failure.missing, failure.invalid]).toEqual([[name], []]);
    expect(failure.message).not.toContain("invented-password");
  });

  it("takes a whole login outside production", () => {
    expect(loadConfig({ ...local, SMTP_PORT: "587", SMTP_USER: "invented-user", SMTP_PASSWORD: "invented-password" })).toMatchObject({ SMTP_USER: "invented-user" });
  });

  // TLS from the start, with the certificate checked, on the port of the
  // mail service that speaks it: in production anything else is a setting
  // that would send mail, codes included, without TLS (accounts.md in
  // turfer-ops, "Wat een buitenstaander uitlokt, is begrensd").
  it.each(["587", "25", "1025", "2465"])("wants port 465 of the mail service in production, not %s", (port) => {
    expect(failureOf({ ...production, SMTP_PORT: port }).invalid).toEqual(["SMTP_PORT"]);
  });

  it("names the port of the mail service with every other problem at once", () => {
    const failure = failureOf(without({ ...production, SMTP_PORT: "587" }, "GOOGLE_CLIENT_ID"));
    expect([failure.missing, failure.invalid]).toEqual([["GOOGLE_CLIENT_ID"], ["SMTP_PORT"]]);
  });

  it("takes Mailpit on another port outside production", () => {
    expect(loadConfig({ ...local, SMTP_PORT: "1025" })).toMatchObject({ SMTP_PORT: 1025 });
  });

  it.each(["APP_URL", "ADMIN_URL"])("wants https for %s in production", (name) => {
    const failure = failureOf({ ...production, [name]: "http://turfer.example" });

    expect(failure.invalid).toEqual([name]);
  });

  it.each([
    ["NODE_ENV", "prod"],
    ["DATABASE_URL", "127.0.0.1:5432"],
    ["DATABASE_URL", "http://127.0.0.1:5432"],
    ["AUTH_DATABASE_URL", "http://127.0.0.1:5432"],
    ["APP_URL", "turfer.example"],
    ["SMTP_PORT", "0"],
    ["SMTP_PORT", "70000"],
    ["SMTP_PORT", "25.5"],
    // The sender is one address: the name comes from the texts of the mails.
    ["MAIL_FROM", "Turfer <noreply@example.com>"],
    ["MAIL_FROM", "noreply"],
    ["MAIL_FROM", "noreply@example.com\r\nBcc: someone@example.com"],
  ])("rejects %s=%s", (name, value) => {
    expect(failureOf({ ...local, [name]: value }).invalid).toEqual([name]);
  });

  // The two keys of sign-in are random values of at least 32 characters, and
  // each has one job: the same value in both is a mistake.
  it.each([
    ["AUTH_SERVER_SECRET", "too-short"],
    ["AUTH_SERVER_SECRET", "has spaces in it, so it was not generated at random"],
    ["AUTH_HMAC_KEY", "too-short"],
    ["GOOGLE_ALLOWED_SUB", "has a space"],
    ["GOOGLE_ALLOWED_SUB", "1".repeat(256)],
  ])("rejects %s=%s", (name, value) => {
    expect(failureOf({ ...local, [name]: value }).invalid).toEqual([name]);
  });

  it("refuses the same value for the server secret and the HMAC key", () => {
    const failure = failureOf({ ...local, AUTH_HMAC_KEY: local["AUTH_SERVER_SECRET"] ?? "" });

    expect(failure.invalid).toEqual(["AUTH_HMAC_KEY"]);
    expect(failure.message).not.toContain(local["AUTH_SERVER_SECRET"]);
  });

  // Step 3.5c: a second Google account may get in while registration is
  // closed. Coolify hands the variable over empty when it has no value.
  describe("GOOGLE_ALLOWED_SUB_TWO", () => {
    it.each([
      ["absent", undefined],
      ["empty", ""],
      ["blank", "  "],
    ])("means no second account when it is %s", (_, value) => {
      const env = value === undefined ? local : { ...local, GOOGLE_ALLOWED_SUB_TWO: value };

      expect(loadConfig(env).GOOGLE_ALLOWED_SUB_TWO).toBeUndefined();
    });

    it("takes a second account", () => {
      expect(loadConfig({ ...local, GOOGLE_ALLOWED_SUB_TWO: "100000000000000000002" }).GOOGLE_ALLOWED_SUB_TWO).toBe(
        "100000000000000000002",
      );
    });

    it.each([
      ["a space", "has a space"],
      ["256 characters", "1".repeat(256)],
    ])("rejects a value with %s", (_, value) => {
      expect(failureOf({ ...local, GOOGLE_ALLOWED_SUB_TWO: value }).invalid).toEqual(["GOOGLE_ALLOWED_SUB_TWO"]);
    });

    // The same account twice is a mistake: the second was meant to be another.
    it("refuses the same account as GOOGLE_ALLOWED_SUB, without naming it", () => {
      const sub = local["GOOGLE_ALLOWED_SUB"] ?? "";
      const failure = failureOf({ ...local, GOOGLE_ALLOWED_SUB_TWO: sub });

      expect(failure.invalid).toEqual(["GOOGLE_ALLOWED_SUB_TWO"]);
      expect(failure.message).not.toContain(sub);
    });
  });

  // The key of the notes is a list of versions, so that a new key can join
  // while the notes written with the old one stay readable.
  describe("NOTE_KEYS", () => {
    const one = "invented-note-key-0123456789abcdefghijklmnopq";
    const two = "invented-second-note-key-0123456789abcdefghij";

    it("takes one key with its version", () => {
      const { NOTE_KEYS } = loadConfig({ ...local, NOTE_KEYS: `1:${one}` });

      expect(NOTE_KEYS.current).toBe(1);
      expect([...NOTE_KEYS.keys]).toEqual([[1, one]]);
    });

    it("takes several, and writes with the highest version", () => {
      const { NOTE_KEYS } = loadConfig({ ...local, NOTE_KEYS: `1:${one},2:${two}` });

      expect(NOTE_KEYS.current).toBe(2);
      expect(NOTE_KEYS.keys.get(1)).toBe(one);
      expect(NOTE_KEYS.keys.get(2)).toBe(two);
    });

    it.each([
      ["a key without a version", one],
      ["version 0", `0:${one}`],
      ["a version that is no whole number", `1.5:${one}`],
      ["the same version twice", `1:${one},1:${two}`],
      ["a short key", "1:too-short"],
      ["a key with spaces", `1:${one} typed by hand`],
      ["an empty entry", `1:${one},`],
    ])("refuses %s, without showing the value", (_case, value) => {
      const failure = failureOf({ ...local, NOTE_KEYS: value });

      expect(failure.invalid).toEqual(["NOTE_KEYS"]);
      expect(failure.message).not.toContain(one);
    });

    it.each(["AUTH_SERVER_SECRET", "AUTH_HMAC_KEY"])("refuses a key that is also %s", (name) => {
      const failure = failureOf({ ...local, NOTE_KEYS: `1:${local[name] ?? ""}` });

      expect(failure.invalid).toEqual(["NOTE_KEYS"]);
      expect(failure.message).not.toContain(local[name]);
    });
  });

  // The pepper of the passwords: a key of its own that goes into every hash
  // and is never in the database, in versions as NOTE_KEYS, so that a new
  // pepper can join while every hash made with the old one still opens.
  describe("PASSWORD_PEPPERS", () => {
    const one = "invented-pepper-0123456789abcdefghijklmnopqrstu";
    const two = "invented-second-pepper-0123456789abcdefghijklm";

    it("takes one pepper with its version", () => {
      const { PASSWORD_PEPPERS } = loadConfig({ ...local, PASSWORD_PEPPERS: `1:${one}` });

      expect(PASSWORD_PEPPERS.current).toBe(1);
      expect([...PASSWORD_PEPPERS.keys]).toEqual([[1, one]]);
    });

    it("takes several, and hashes with the highest version", () => {
      const { PASSWORD_PEPPERS } = loadConfig({ ...local, PASSWORD_PEPPERS: `2:${two},1:${one}` });

      expect(PASSWORD_PEPPERS.current).toBe(2);
      expect(PASSWORD_PEPPERS.keys.get(1)).toBe(one);
    });

    it.each([
      ["a pepper without a version", one],
      ["the same version twice", `1:${one},1:${two}`],
      ["a short pepper", "1:too-short"],
      ["a pepper with few different characters", `1:${"0123456789abcde".repeat(3)}`],
    ])("refuses %s, without showing the value", (_case, value) => {
      const failure = failureOf({ ...local, PASSWORD_PEPPERS: value });

      expect(failure.invalid).toEqual(["PASSWORD_PEPPERS"]);
      expect(failure.message).not.toContain(one);
    });

    // Each key has one job: a pepper that is another key would have to be
    // replaced with it, and every password with it.
    it.each(["AUTH_SERVER_SECRET", "AUTH_HMAC_KEY"])("refuses a pepper that is also %s", (name) => {
      const failure = failureOf({ ...local, PASSWORD_PEPPERS: `1:${local[name] ?? ""}` });

      expect(failure.invalid).toEqual(["PASSWORD_PEPPERS"]);
      expect(failure.message).not.toContain(local[name]);
    });

    it("refuses a pepper that is also a key of the notes", () => {
      const note = (local["NOTE_KEYS"] ?? "").slice(2);
      const failure = failureOf({ ...local, PASSWORD_PEPPERS: `1:${note}` });

      expect(failure.invalid).toEqual(["PASSWORD_PEPPERS"]);
      expect(failure.message).not.toContain(note);
    });
  });

  // The library also reads names of its own from the environment. Turfer's
  // names differ, so only config.ts decides what Better Auth gets.
  it("uses no name that Better Auth reads by itself", () => {
    expect(variableNames.filter((name) => /^(BETTER_)?AUTH_(SECRETS?|URL)$|^BETTER_AUTH_/.test(name))).toEqual([]);
  });

  // Better Auth reads these itself, past config.ts: BETTER_AUTH_TELEMETRY
  // would switch telemetry on, and a secret or address there would replace
  // Turfer's. The server does not start while one is set.
  it.each(["BETTER_AUTH_TELEMETRY", "BETTER_AUTH_SECRET", "BETTER_AUTH_SECRETS", "BETTER_AUTH_URL", "AUTH_SECRET"])(
    "refuses to start with %s set",
    (name) => {
      const failure = failureOf({ ...local, [name]: "1" });

      expect(failure.invalid).toEqual([name]);
    },
  );

  // Finding L11 of the D2 review of step 3.8b: names the app never runs
  // with. Each is refused as soon as it is set, also empty, and the error
  // names only the variable, so that the check with names only
  // (migrations.md) shows exactly what would stop the app.
  describe("names the app refuses", () => {
    const value = "invented-value-that-must-not-show";

    it.each([
      // Better Auth takes any value but "false" for a test run, and then
      // skips its own checks of the Origin and of the secret.
      "TEST",
      // Node acts on these before the app does: it loads code first, stops
      // checking certificates, or trusts more certificate authorities.
      "NODE_OPTIONS",
      "NODE_TLS_REJECT_UNAUTHORIZED",
      "NODE_EXTRA_CA_CERTS",
      // Secrets of the resources migrate and backup: in the app's container
      // they mean Coolify hands it the variables of another resource.
      "MIGRATE_DATABASE_URL",
      "BACKUP_DATABASE_URL",
      "BACKUP_S3_SECRET_ACCESS_KEY",
      "BACKUP_INVENTED",
    ])("refuses %s, naming only the variable", (name) => {
      const failure = failureOf({ ...local, [name]: value });

      expect([failure.missing, failure.invalid]).toEqual([[], [name]]);
      expect(failure.message).not.toContain(value);
    });

    it.each(["", "false", "0"])("refuses TEST also when it is %j", (setting) => {
      expect(failureOf({ ...local, TEST: setting }).invalid).toEqual(["TEST"]);
    });

    it("names each of them at once, next to a missing setting", () => {
      const failure = failureOf({ ...without(local, "APP_URL"), TEST: "true", NODE_OPTIONS: "", BACKUP_PREFIX: value });

      expect(failure.invalid.sort()).toEqual(["BACKUP_PREFIX", "NODE_OPTIONS", "TEST"]);
      expect(failure.missing).toEqual(["APP_URL"]);
      expect(failure.message).not.toContain(value);
    });

    // Names that the app's container, the end-to-end tests or a shell hold
    // by right: only the listed names, and names that start with BACKUP_,
    // count.
    it.each([
      "TEST_DATABASE_URL",
      "TESTING",
      "VITEST",
      "NODE_VERSION",
      "NODE_USE_SYSTEM_CA",
      "BACKUPS",
      "MY_BACKUP_PREFIX",
      "HOST_PORT",
      "HOSTNAME",
      "PATH",
      "SOURCE_COMMIT",
      "APPLE_TEAM_ID",
    ])("lets %s through", (name) => {
      expect(loadConfig({ ...local, [name]: "1" })).toMatchObject({ APP_URL: local["APP_URL"] });
    });

    // The end-to-end tests start the real server from the environment of
    // whoever runs Playwright: a debugger's NODE_OPTIONS or a TEST in the
    // shell would stop it. It gets only its own settings.
    it("leaves only the settings of the server in a whole environment", () => {
      const environment = { ...local, TEST: "true", NODE_OPTIONS: "--inspect", PATH: "/usr/bin", BACKUP_PREFIX: value };

      expect(settingsOf(environment)).toEqual(local);
      expect(loadConfig(settingsOf(environment))).toMatchObject({ APP_URL: local["APP_URL"] });
    });

    it("hands the server of the end-to-end tests only its own settings", () => {
      const source = read("e2e/server.ts");

      expect(source).toContain("...settingsOf(process.env)");
      expect(source).not.toMatch(/\.\.\.\s*process\.env\b/);
    });
  });

  // A key made at random has many different characters: one from
  // `openssl rand -base64 48` has about 40 of its 64. Fewer than 16 means it
  // was typed or made up, such as one character over and over (L11).
  describe("keys with few different characters", () => {
    const fifteen = "0123456789abcde".repeat(3);
    const sixteen = "0123456789abcdef".repeat(2);

    it.each(["AUTH_SERVER_SECRET", "AUTH_HMAC_KEY"])("refuse %s, without showing it", (name) => {
      for (const key of ["a".repeat(64), fifteen]) {
        const failure = failureOf({ ...local, [name]: key });

        expect(failure.invalid).toEqual([name]);
        expect(failure.message).not.toContain(key);
      }
    });

    it.each(["AUTH_SERVER_SECRET", "AUTH_HMAC_KEY"])("leave %s with 16 different characters alone", (name) => {
      expect(loadConfig({ ...local, [name]: sixteen })).toMatchObject({ [name]: sixteen });
    });

    it("refuse every key of NOTE_KEYS that has too few, without showing it", () => {
      const note = (local["NOTE_KEYS"] ?? "").slice(2);

      for (const list of [`1:${fifteen}`, `1:${note},2:${"b".repeat(40)}`]) {
        const failure = failureOf({ ...local, NOTE_KEYS: list });

        expect(failure.invalid).toEqual(["NOTE_KEYS"]);
        expect(failure.message).not.toContain(fifteen);
      }
      expect(loadConfig({ ...local, NOTE_KEYS: `1:${note},2:${sixteen}` }).NOTE_KEYS.keys.get(2)).toBe(sixteen);
    });
  });

  it("trusts no proxy unless TRUSTED_PROXIES names one", () => {
    expect(loadConfig(local).TRUSTED_PROXIES.check("172.18.0.1")).toBe(false);

    const config = loadConfig({ ...local, TRUSTED_PROXIES: "172.18.0.1, fd00::/8" });
    expect(config.TRUSTED_PROXIES.check("172.18.0.1")).toBe(true);
    expect(config.TRUSTED_PROXIES.check("fd00::5", "ipv6")).toBe(true);
    expect(config.TRUSTED_PROXIES.check("172.18.0.2")).toBe(false);
  });

  it.each(["172.18.0.300", "172.18.0.0/40", "localhost"])("refuses TRUSTED_PROXIES=%s", (value) => {
    expect(failureOf({ ...local, TRUSTED_PROXIES: value }).invalid).toEqual(["TRUSTED_PROXIES"]);
  });

  it("never repeats a value in the error", () => {
    const values = {
      NODE_ENV: "shipping-it",
      DATABASE_URL: "not-a-database-address",
      APP_URL: "not-a-web-address",
      SMTP_PORT: "not-a-port",
      GOOGLE_CLIENT_SECRET: "invented-client-secret",
      AUTH_SERVER_SECRET: "invented but far too short",
    };
    const { message } = failureOf(values);

    for (const value of Object.values(values)) {
      expect(message).not.toContain(value);
    }
  });
});

// The migration job reads one setting of its own, and the app never reads it:
// the password of turfer_migrate may change every table.
describe("configuration of the migration job", () => {
  const migrationUrl = "postgres://turfer_migrate:invented-migrate@127.0.0.1:5432/turfer";

  it("takes MIGRATE_DATABASE_URL", () => {
    expect(loadMigrationConfig({ MIGRATE_DATABASE_URL: migrationUrl })).toEqual({
      MIGRATE_DATABASE_URL: migrationUrl,
    });
  });

  it("names MIGRATE_DATABASE_URL when it is missing or blank, without values", () => {
    for (const env of [{}, { MIGRATE_DATABASE_URL: "  " }, { ...local }]) {
      const error = (() => {
        try {
          loadMigrationConfig(env);
        } catch (caught) {
          return caught;
        }
        throw new Error("The configuration was accepted");
      })();

      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).missing).toEqual(["MIGRATE_DATABASE_URL"]);
      expect((error as ConfigError).message).not.toContain("invented");
    }
  });

  it("refuses an address that is not Postgres", () => {
    expect(() => loadMigrationConfig({ MIGRATE_DATABASE_URL: "http://127.0.0.1:5432" })).toThrow(
      "Invalid: MIGRATE_DATABASE_URL.",
    );
  });

  // Since finding L11 the app refuses to start with it: in the app's
  // container it means Coolify hands the app the variables of migrate.
  it("is no setting of the app, which refuses to start with it", () => {
    expect(migrationVariableNames).toEqual(["MIGRATE_DATABASE_URL"]);
    expect(variableNames).not.toContain("MIGRATE_DATABASE_URL");

    const failure = failureOf({ ...local, MIGRATE_DATABASE_URL: migrationUrl });
    expect(failure.invalid).toEqual(["MIGRATE_DATABASE_URL"]);
    expect(failure.message).not.toContain("invented-migrate");
  });
});

describe("starting the server", () => {
  // A server that gets past its configuration waits minutes for a database
  // that is not there: stopped after 20 seconds, it fails the test instead.
  const start = (env: Record<string, string>) => {
    const result = spawnSync(process.execPath, ["apps/server/src/index.ts"], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 20_000,
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };

  // Starting with a complete setup needs a database with its migrations:
  // see tests/database/server-start.test.ts.
  it("stops on a refused name, saying only the name", () => {
    const { status, output } = start({ ...local, TEST: "invented-test-value" });

    expect(status).toBe(1);
    expect(output).toContain("TEST");
    expect(output).not.toContain("invented-test-value");
  });

  it("fails with the name of a missing variable, and no values", () => {
    const env = without(local, "DATABASE_URL");
    const { status, output } = start(env);

    expect(status).toBe(1);
    expect(output).toContain("DATABASE_URL");
    for (const value of Object.values(env).filter((value) => value.length > 8)) {
      expect(output).not.toContain(value);
    }
  });
});

describe("variable names", () => {
  // These two are read by the Compose files only, never by the app.
  const composeOnly = ["HOST_PORT", "POSTGRES_PASSWORD"];

  it("matches .env.example", () => {
    const listed = read(".env.example")
      .split("\n")
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => line.split("=")[0] ?? "")
      .filter((name) => !composeOnly.includes(name));

    // NODE_ENV is set by compose.yaml itself, so nobody has to fill it in.
    expect(listed.sort()).toEqual(
      [...variableNames.filter((name) => name !== "NODE_ENV"), ...migrationVariableNames].sort(),
    );
  });

  it("matches what compose.yaml hands to the app", () => {
    const { services } = parse(read("compose.yaml")) as {
      services: { app: { environment: Record<string, string> } };
    };

    expect(Object.keys(services.app.environment).sort()).toEqual([...variableNames].sort());
  });

  it("matches what compose.migrate.yaml hands to the migration job", () => {
    const { services } = parse(read("compose.migrate.yaml")) as {
      services: { migrate: { environment: Record<string, string> } };
    };

    expect(Object.keys(services.migrate.environment).sort()).toEqual(
      ["NODE_ENV", ...migrationVariableNames].sort(),
    );
  });

  // The exception to the rule of four places: the BACKUP_ settings belong to
  // the backup service in compose.backup.yaml only, and keys.md in turfer-ops. The
  // app never reads them, so they are not in config.ts or .env.example.
  it("leaves the backup settings to the backup service", () => {
    expect(variableNames.filter((name) => name.startsWith("BACKUP_"))).toEqual([]);
  });
});
