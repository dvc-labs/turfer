import { describe, expect, it } from "vitest";
import { createLogger } from "../apps/server/src/logger.ts";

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
