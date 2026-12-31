import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { fastify } from "fastify";
import { describe, expect, it } from "vitest";
import { createLogger } from "../apps/server/src/logger.ts";
import { expectCleanLog } from "./http/log-catcher.ts";

// Made-up values, assembled at runtime where they would look like a key.
const hidden = ["not", "for", "logs"].join("-");
const address = "jan.peeters+bus@example.com";
const signedToken = ["eyJ" + "hbGciOiJub25lIn0", "eyJzdWIiOiIxIn0", "c2ln"].join(".");

function capture() {
  const lines: string[] = [];
  const logger = createLogger({ write: (line) => void lines.push(line) });
  return { logger, lines, output: () => lines.join("") };
}

describe("logger: secrets under a telling name", () => {
  it.each([
    "authorization",
    "Authorization",
    "cookie",
    "set-cookie",
    "password",
    "SMTP_PASSWORD",
    "client_secret",
    "clientSecret",
    "token",
    "accessToken",
    "refresh_token",
    "id_token",
    "apiKey",
    "x-api-key",
    "otp",
  ])("masks the value of %s", (key) => {
    const { logger, output } = capture();

    logger.info({ [key]: hidden }, "request");

    expect(output()).not.toContain(hidden);
    expect(output()).toContain("[redacted]");
  });

  it("masks them at any depth, lists and objects included", () => {
    const { logger, output } = capture();

    logger.info({ req: { headers: { "set-cookie": [hidden, hidden] } } });
    logger.info({ account: [{ token: { value: hidden } }] });

    expect(output()).not.toContain(hidden);
  });

  it("masks them in the bindings of a child logger", () => {
    const { logger, output } = capture();

    logger.child({ cookie: hidden }).info("request");

    expect(output()).not.toContain(hidden);
  });
});

describe("logger: e-mail addresses", () => {
  it.each<[string, (logger: ReturnType<typeof createLogger>) => void]>([
    ["the message", (logger) => logger.info(`mail sent to ${address}`)],
    ["a formatted message", (logger) => logger.info("mail sent to %s", address)],
    ["a field", (logger) => logger.info({ recipient: address })],
    ["a list", (logger) => logger.info({ recipients: [address] })],
    ["a property name", (logger) => logger.info({ counts: { [address]: 1 } })],
    ["an error", (logger) => logger.error(new Error(`rejected: ${address}`))],
    ["a child logger", (logger) => logger.child({ user: address }).info("signed in")],
  ])("masks an address in %s", (_name, log) => {
    const { logger, output } = capture();

    log(logger);

    expect(output()).not.toContain("jan.peeters");
    expect(output()).toContain("[email]");
  });

  it("masks an address that is encoded in a link", () => {
    const { logger, output } = capture();

    logger.info({ url: "/v1/probe?address=jan%40example.com" });

    expect(output()).not.toContain("jan%40example.com");
  });
});

describe("logger: tokens inside text", () => {
  it.each([
    ["a bearer token", `upstream refused Bearer ${hidden}`],
    ["a signed token", `could not read ${signedToken}`],
    ["a token in a link", `GET /v1/probe?token=${hidden}&page=2`],
    ["a sign-in code in a link", `GET /v1/probe?state=1&code=${hidden}`],
    ["a longer parameter name", `GET /v1/probe?client_secret=${hidden}&apikey=${hidden}`],
    ["an object written out as text", `headers {"set-cookie":["${hidden}"],"host":"app"}`],
    ["a cookie header", `bad header: cookie: session=${hidden}; theme=dark`],
    ["a host cookie", `could not parse __Host-turfer.session=${hidden}`],
    ["a password in an address", `connect postgres://turfer:${hidden}@127.0.0.1:5432/turfer`],
  ])("masks %s", (_name, message) => {
    const { logger, output } = capture();

    logger.info(message);

    expect(output()).not.toContain(hidden);
    expect(output()).not.toContain(signedToken);
  });

  it.each(["%o", "%j"] as const)("masks secrets in an object formatted with %s", (format) => {
    const { logger, output } = capture();

    logger.info(`request ${format}`, { authorization: hidden, password: hidden });

    expect(output()).not.toContain(hidden);
  });
});

// What sign-in handles: codes, backup codes, sessions, keys and password
// hashes. Found readable in the security review of step 2.7 (D2-L4).
describe("logger: what sign-in handles", () => {
  // Put together at runtime, so that the file itself holds no key.
  const marker = (edge: string) => ["-----", edge, " PRIVATE ", "KEY-----"].join("");
  const pem = [marker("BEGIN"), "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49", hidden, marker("END")].join("\n");

  it.each<[string, Record<string, unknown>]>([
    ["a sign-in code", { code: "834201" }],
    ["a code from Google", { code: `4/0Ab${hidden}` }],
    ["backup codes", { backupCodes: [hidden, hidden] }],
    ["a session", { session: { id: "1", token: hidden } }],
    ["a session token by another name", { sessionToken: hidden }],
    ["a private key", { privateKey: hidden }],
    ["the key of Apple", { APPLE_PRIVATE_KEY: hidden }],
  ])("masks %s", (_name, fields) => {
    const { logger, output } = capture();

    logger.info(fields, "sign-in");

    expect(output()).not.toContain(hidden);
    expect(output()).not.toContain("834201");
  });

  it.each([
    ["a key in PEM", `could not import ${pem}`],
    ["a PEM block without its end", `could not import ${pem.split("\n").slice(0, 3).join("\n")}`],
    ["an argon2 hash", `stored $argon2id$v=19$m=65536,t=3,p=4$${hidden}$c2lnbmF0dXJl`],
    ["a bcrypt hash", `stored $2b$10$${"N9qo8uLOickgx2ZMRZoMye".padEnd(53, "a")}`],
    ["a scrypt hash", `stored ${"0123456789abcdef".repeat(2)}:${"fedcba9876543210".repeat(8)}`],
    ["a password in text", `login failed for password=${hidden}`],
    ["a basic login", `header Authorization: Basic ${hidden}`],
    ["a secret in the path of an address", `POST https://hooks.example/api/webhooks/1234/${"Ab3".repeat(12)}${hidden}`],
  ])("masks %s inside text", (_name, message) => {
    const { logger, output } = capture();

    logger.info(message);

    expect(output()).not.toContain(hidden);
    expect(output()).not.toContain("fedcba9876543210");
    expect(output()).not.toContain("N9qo8uLOickgx2ZMRZoMye");
    expect(output()).not.toContain("Ab3Ab3Ab3Ab3");
  });

  // Error codes help to find a fault: Turfer's own, those of Node and of
  // Postgres stay readable.
  it.each(["not_found", "origin_not_allowed", "ECONNREFUSED", "23505", "42P01"])("keeps the code %s", (code) => {
    const { logger, lines } = capture();

    logger.warn({ code }, "refused");

    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ code });
  });

  it("keeps an id in the path of an address", () => {
    const { logger, output } = capture();
    const id = "0b9e2d4c-8f1a-4c3e-9b7d-2a6f5e4d3c21";

    logger.info(`GET /v1/rides/${id}`);

    expect(output()).toContain(id);
  });
});

describe("logger: everything else", () => {
  it("leaves ordinary fields alone", () => {
    const { logger, lines } = capture();
    const fields = {
      line: "34",
      rides: 2,
      code: "ECONNREFUSED",
      path: "/app/node_modules/@fastify/static/index.js",
      workspace: "@turfer/server@0.1.0",
    };

    logger.info(fields, "Basic tokens are fine to mention");

    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      ...fields,
      msg: "Basic tokens are fine to mention",
    });
  });

  it("writes one JSON object per line", () => {
    const { logger, lines } = capture();

    logger.info("one");
    logger.warn({ recipient: address }, "two");

    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.endsWith("\n")).toBe(true);
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    }
  });

  // A visitor controls what ends up in a log, so masking must not get slower
  // than the text gets longer.
  it("stays fast on a very long value", { timeout: 5_000 }, () => {
    const { logger, lines } = capture();

    logger.info({
      a: "a".repeat(200_000),
      b: "-eyJ".repeat(50_000),
      c: "a@b.".repeat(50_000),
      d: "://" + "a:".repeat(100_000),
      e: '"token":['.repeat(20_000),
    });

    expect(lines).toHaveLength(1);
  });

  it("leaves the name of the machine out", () => {
    const { logger, lines } = capture();

    logger.info("one");

    expect(JSON.parse(lines[0] ?? "")).not.toHaveProperty("hostname");
  });
});

// Every secret of keys.md, made up at runtime in the shape of the real thing
// (finding L10 of the D2 review of step 3.8b, with L31). Each is masked by
// its name, as a field or as a settings line, and the keys whose shape is
// their own also without a name. Masking is a safety net, never a permission
// to log such a value.
describe("logger: the secrets of keys.md", () => {
  const base64 = (bytes: number) => randomBytes(bytes).toString("base64");
  const hex = (bytes: number) => randomBytes(bytes).toString("hex");
  const pick = (alphabet: string, length: number) => Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join("");
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const alphanumeric = `${letters}${letters.toUpperCase()}0123456789`;
  const bech32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l".toUpperCase();
  const marker = (edge: string) => ["-----", edge, " PRIVATE ", "KEY-----"].join("");
  const database = (role: string, password: string) => ["postgresql", "://", role, ":", password, "@db:5432/turfer"].join("");

  // The name, a value in its real shape, and what must not show of it.
  const secrets: [string, () => { value: string; secret: string }][] = [
    ["AUTH_SERVER_SECRET", () => ({ value: base64(48), secret: "" })],
    ["AUTH_HMAC_KEY", () => ({ value: base64(48), secret: "" })],
    ["NOTE_KEYS", () => {
      const [one, two] = [base64(48), base64(48)];
      return { value: `2:${two},1:${one}`, secret: `${one} ${two}` };
    }],
    ["PASSWORD_PEPPERS", () => {
      const [one, two] = [base64(48), base64(48)];
      return { value: `2:${two},1:${one}`, secret: `${one} ${two}` };
    }],
    ["APP_KEY", () => ({ value: ["base64", ":", base64(32)].join(""), secret: "" })],
    ["SMTP_PASSWORD", () => ({ value: randomUUID(), secret: "" })],
    ["GOOGLE_CLIENT_SECRET", () => ({ value: ["GOC", "SPX-", pick(alphanumeric, 28)].join(""), secret: "" })],
    ["APPLE_PRIVATE_KEY", () => {
      const line = base64(48);
      return { value: [marker("BEGIN"), line, marker("END")].join("\n"), secret: line };
    }],
    ["POSTGRES_PASSWORD", () => ({ value: hex(32), secret: "" })],
    ["DATABASE_URL", () => {
      const password = hex(32);
      return { value: database("turfer_app", password), secret: password };
    }],
    ["AUTH_DATABASE_URL", () => {
      const password = hex(32);
      return { value: database("turfer_auth", password), secret: password };
    }],
    ["MIGRATE_DATABASE_URL", () => {
      const password = hex(32);
      return { value: database("turfer_migrate", password), secret: password };
    }],
    ["BACKUP_DATABASE_URL", () => {
      const password = hex(32);
      return { value: database("turfer_backup", password), secret: password };
    }],
    ["BACKUP_S3_ACCESS_KEY_ID", () => ({ value: hex(16), secret: "" })],
    ["BACKUP_S3_SECRET_ACCESS_KEY", () => ({ value: hex(32), secret: "" })],
    ["COOLIFY_TOKEN", () => ({ value: [String(randomInt(1, 999)), "|", pick(alphanumeric, 40)].join(""), secret: "" })],
    ["COOLIFY_STAGING_WEBHOOK", () => {
      const uuid = pick(letters, 24);
      return { value: ["https", "://coolify.example.test/api/v1/deploy?uuid=", uuid].join(""), secret: uuid };
    }],
    ["COOLIFY_STAGING_MIGRATE_WEBHOOK", () => {
      const uuid = pick(letters, 24);
      return { value: ["https", "://coolify.example.test/api/v1/deploy?uuid=", uuid].join(""), secret: uuid };
    }],
  ];
  // What must not show, by every piece of 12 characters: another pattern
  // that masks part of a random value by chance must not pass for this one.
  const shown = (made: { value: string; secret: string }) => (made.secret === "" ? [made.value] : made.secret.split(" "));

  it.each(secrets)("masks %s as a field", (name, make) => {
    const { logger, lines } = capture();
    const made = make();

    logger.info({ [name]: made.value }, "settings");

    expectCleanLog(lines, { tokens: shown(made) });
  });

  it.each(secrets)("masks %s in a settings line", (name, make) => {
    const { logger, lines } = capture();
    const made = make();

    logger.info(`${name}=${made.value}`);
    logger.info(`${name}: '${made.value}'`);

    expectCleanLog(lines, { tokens: shown(made) });
  });

  it.each([
    ["the private key of age", () => ["AGE-SECRET-KEY-", "1", pick(bech32, 58)].join("")],
    ["the post-quantum private key of age", () => ["AGE-SECRET-KEY-", "PQ-1", pick(bech32, 58)].join("")],
    ["the private key of age in small letters", () => ["age-secret-key-", "pq-1", pick(bech32, 58).toLowerCase()].join("")],
    ["the APP_KEY of Coolify", () => ["base64", ":", base64(32)].join("")],
  ])("masks %s without its name", (_name, make) => {
    const { logger, output } = capture();
    const key = make();

    logger.info(`restored with ${key} after the move`);

    expect(output()).not.toContain(key.slice(-58));
    expect(output()).toContain("after the move");
  });

  // L31: a password in the way Node writes out an object, in a shell, in
  // JSON with other quotes, and in SQL, as the tests set the passwords of
  // the roles.
  it.each([
    ["an object written out by Node", (password: string) => `{ user: 'turfer_app', password: '${password}' }`],
    ["single quotes", (password: string) => `password='${password}'`],
    ["double quotes after a colon", (password: string) => `password: "${password}"`],
    ["double quotes after an equals sign", (password: string) => `password = "${password}"`],
    ["a quoted name", (password: string) => `{"password":'${password}'}`],
    ["SQL", (password: string) => `alter role turfer_app password '${password}'`],
    ["the name of a setting", (password: string) => `SMTP_PASSWORD=${password}`],
    ["the name of a setting with a colon", (password: string) => `POSTGRES_PASSWORD: ${password}`],
    // A quote inside the value does not end it: SQL doubles it, other text
    // puts a backslash before it.
    ["SQL with a doubled quote in it", (password: string) => `alter role turfer_app password 'pre''${password}'`],
    ["double quotes with an escaped quote in them", (password: string) => `password="pre\\"${password}"`],
    ["single quotes with an escaped quote in them", (password: string) => `password: 'pre\\'${password}'`],
  ])("masks a password in %s", (_name, written) => {
    const { logger, output } = capture();
    const password = hex(24);

    logger.info(written(password));

    expect(output()).not.toContain(password);
    expect(output()).toContain("[redacted]");
  });

  it.each([
    ["a doubled quote", (key: string) => `AUTH_HMAC_KEY='pre''${key}'`],
    ["an escaped double quote", (key: string) => `NOTE_KEYS="1:pre\\"${key}"`],
    ["an escaped single quote", (key: string) => `APP_KEY: 'pre\\'${key}'`],
  ])("masks a quoted setting with %s in it, to its end", (_name, written) => {
    const { logger, lines } = capture();
    // Without a /, so that no pattern for a secret in a path masks part of
    // it by chance.
    const key = randomBytes(48).toString("base64url");

    logger.info(written(key));

    expectCleanLog(lines, { tokens: [key] });
  });

  // The key of a stop or a piece of route, the version of the key of a
  // note, or the name of a setting: plain words that look like a secret's.
  it("leaves a plain key readable", () => {
    const { logger, lines } = capture();
    const fields = {
      key: "teststad sint jan",
      stopKey: "teststad station",
      segment_key: "0190c8a0-0000-7000-8000-000000000001|0190c8a0-0000-7000-8000-000000000002",
      note_key_version: 2,
      setting: "rides_per_day",
      monkey: "stays",
    };

    logger.info(fields, "a key, a password reset and a token of thanks");

    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ ...fields, msg: "a key, a password reset and a token of thanks" });
  });
});

// Finding L30 of the D2 review of step 3.8b: the address of a request goes
// into the log cut to 2 KiB, before the masking. A visitor chooses the
// address, Node takes up to 16 KiB of headers, and masking runs every pattern
// over the whole line. The cut falls on a /, ?, & or #, so that no piece of a
// value stays behind: half a secret escapes the patterns that know its shape.
describe("logger: the address of a request", () => {
  async function logged(url: string) {
    const { logger, lines } = capture();
    const app = fastify({ loggerInstance: logger });
    app.get("/x", (_request, reply) => reply.send({ ok: true }));
    await app.inject({ method: "GET", url });
    await app.close();
    const incoming = lines.map((line) => JSON.parse(line) as { msg?: string; req?: { url?: string } }).find((line) => line.msg === "incoming request");
    return { address: incoming?.req?.url ?? "", output: lines.join("") };
  }

  it("is cut to 2 KiB, at the end of a part", async () => {
    const { address } = await logged(`/x?${"name=value&".repeat(400)}`);

    expect(address.length).toBeLessThanOrEqual(2048 + "[cut]".length);
    expect(address).toMatch(/&\[cut\]$/);
    expect(address.startsWith("/x?name=value&")).toBe(true);
  });

  it("keeps no piece of a value that the cut would halve", async () => {
    // A value without a separator that runs past 2 KiB.
    const half = randomBytes(1600).toString("hex");
    const { address, output } = await logged(`/x?a=1&secret=${half}&b=2`);

    expect(address).toBe("/x?a=1&[cut]");
    expect(output).not.toContain(half.slice(0, 12));
  });

  // In the query the cut falls only between two parameters: a value may
  // hold a /, as a key in base64 does, and a piece of it would escape the
  // pattern that knows the whole key. Just under 2 KiB the key stays whole,
  // and its pattern masks it.
  it.each([1993, 1980])("keeps no piece of a key in base64 whose / falls near the cut (%i characters before it)", async (padding) => {
    const key = ["base64", ":", "Ab3cD4eF5gH6iJ7k", "/", "L".repeat(25), "A", "="].join("");
    const { address, output } = await logged(`/x?p=${"a".repeat(padding)}&v=${key}`);

    expect(address.length).toBeLessThanOrEqual(2048 + "[cut]".length);
    expectCleanLog([output], { tokens: [key.slice("base64:".length)] });
  });

  it("is cut in the path at the end of a part", async () => {
    const { address } = await logged(`/x/${"part/".repeat(500)}`);

    expect(address).toMatch(/^\/x\/(part\/)+\[cut\]$/);
    expect(address.length).toBeLessThanOrEqual(2048 + "[cut]".length);
  });

  it("drops what comes after 2 KiB, a secret included", async () => {
    const { output } = await logged(`/x?${"a".repeat(2100)}=1&token=invented-token-after-the-cut`);

    expect(output).not.toContain("invented-token-after-the-cut");
  });

  it("stays whole under 2 KiB, masked as before", async () => {
    const { address, output } = await logged("/x?page=2&token=invented-token-in-the-address");

    expect(address).toBe("/x?page=2&token=[redacted]");
    expect(output).not.toContain("invented-token-in-the-address");
  });

  // No line holds an IP address (accounts.md in turfer-ops). Behind the
  // proxy the address of the connection is the proxy's, but locally, or
  // after a change to the proxy, it would be the visitor's own: it never
  // goes into the line, nor its port.
  it("keeps the method and the host next to it, and never the address or port of the connection", async () => {
    const { logger, lines } = capture();
    const app = fastify({ loggerInstance: logger });
    app.get("/x", (_request, reply) => reply.send({ ok: true }));
    await app.inject({ method: "GET", url: "/x", headers: { host: "turfer.example.test" }, remoteAddress: "198.51.100.23" });
    await app.close();

    const incoming = JSON.parse(lines[0] ?? "") as { req?: Record<string, unknown> };
    expect(incoming).toMatchObject({ msg: "incoming request", req: { method: "GET", url: "/x", host: "turfer.example.test" } });
    expect(Object.keys(incoming.req ?? {}).sort()).toEqual(["host", "method", "url"]);
    expect(lines.join("")).not.toContain("198.51.100.23");
  });
});
