// The only module that reads process.env. A new variable goes here, in
// .env.example and in compose.yaml.
//
// Three roles reach the database, each with a password of its own: the app as
// turfer_app (DATABASE_URL), Better Auth in the app as turfer_auth
// (AUTH_DATABASE_URL), and the migration job as turfer_migrate
// (MIGRATE_DATABASE_URL). The app never reads the last one.
import { z } from "zod";
import { parseProxyList } from "./http/client-ip.ts";

const text = z.string();
const databaseAddress = z.url({ protocol: /^postgres(ql)?$/ });

const port = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.int().min(1).max(65_535));

// A key for sign-in: a random value, such as 48 bytes in base64 from
// `openssl rand -base64 48`. Spaces or a short value mean it was typed by hand,
// and so do few different characters, such as one character over and over:
// a random key of 64 characters has about 40 (finding L11 of the D2 review of
// step 3.8b).
const fewestDifferent = 16;
const key = z
  .string()
  .regex(/^[A-Za-z0-9+/=_-]{32,512}$/)
  .refine((value) => new Set(value).size >= fewestDifferent);

// Keys with a version, as "1:<key>" or, while a new key takes over,
// "2:<new key>,1:<old key>". The highest version writes; every version listed
// reads, so that what an old key made stays readable until none is left. The
// keys that encrypt the notes of rides (NOTE_KEYS) and the pepper of the
// passwords (PASSWORD_PEPPERS) both come this way.
export interface VersionedKeys {
  current: number;
  keys: Map<number, string>;
}
export type NoteKeys = VersionedKeys;

const versionedKeys = z.string().transform((list, context): VersionedKeys => {
  const keys = new Map<number, string>();
  for (const entry of list.split(",")) {
    const match = /^([1-9]\d{0,5}):(.*)$/.exec(entry);
    const version = Number(match?.[1]);
    if (!match || keys.has(version) || !key.safeParse(match[2]).success) {
      context.addIssue({ code: "custom", message: "Not a list of version:key" });
      return z.NEVER;
    }
    keys.set(version, match[2] ?? "");
  }
  return { current: Math.max(...keys.keys()), keys };
});

// Google's name for one account (its "sub"): printable ASCII, at most 255.
const googleSub = z.string().regex(/^[\x21-\x7e]{1,255}$/);

// The proxies whose headers may name the visitor's address. Without the
// variable the app trusts no header at all.
const proxies = z
  .string()
  .default("")
  .transform((list, context) => {
    try {
      return parseProxyList(list);
    } catch {
      context.addIssue({ code: "custom", message: "Not a list of addresses and networks" });
      return z.NEVER;
    }
  });

// The port of the mail service that speaks TLS from the start: in
// production the only one, so that no mail, a code included, ever leaves
// without TLS and the certificate checked (accounts.md in turfer-ops, "Wat
// een buitenstaander uitlokt, is begrensd"). A rule on the field, so that it
// is named with every other problem at once.
export const mailPortWithTls = 465;

// One address, as the mail package takes a sender: the name beside it comes
// from the texts of the mails, never from here.
const mailAddress = z.string().max(254).pipe(z.email());

// Locally the app runs without TLS and Mailpit asks for no login. Production
// gets neither of those allowances.
function schemaFor(production: boolean) {
  const webAddress = z.url({ protocol: production ? /^https$/ : /^https?$/ });
  const mailLogin = production ? text : text.optional();
  const mailPort = production ? port.refine((value) => value === mailPortWithTls) : port;

  return z
    .object({
      NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
      DATABASE_URL: databaseAddress,
      AUTH_DATABASE_URL: databaseAddress,
      APP_URL: webAddress,
      ADMIN_URL: webAddress,
      SMTP_HOST: text,
      SMTP_PORT: mailPort,
      SMTP_USER: mailLogin,
      SMTP_PASSWORD: mailLogin,
      MAIL_FROM: mailAddress,
      GOOGLE_CLIENT_ID: text,
      GOOGLE_CLIENT_SECRET: text,
      // While registration is closed, only this Google account gets in.
      GOOGLE_ALLOWED_SUB: googleSub,
      // Optional: a second Google account that gets in as well, so that two
      // accounts can be tried against each other on staging. Production leaves
      // it empty. It goes, with GOOGLE_ALLOWED_SUB, once registration opens.
      GOOGLE_ALLOWED_SUB_TWO: googleSub.optional(),
      // Signs the session cookies and encrypts what Better Auth encrypts.
      AUTH_SERVER_SECRET: key,
      // Hashes the codes and identifiers that Better Auth stores, with HMAC.
      AUTH_HMAC_KEY: key,
      // Encrypt the notes of rides.
      NOTE_KEYS: versionedKeys,
      // The pepper of the passwords: a secret that goes into every hash of a
      // password and is never in the database, so that whoever takes the
      // database or a backup alone cannot try passwords against it.
      PASSWORD_PEPPERS: versionedKeys,
      TRUSTED_PROXIES: proxies,
    })
    // A login to the mail service is a user and its password, also outside
    // production: one alone would send without a login, or ask one without
    // a password (the second external review of turfer#117).
    .refine((config) => config.SMTP_USER !== undefined || config.SMTP_PASSWORD === undefined, {
      path: ["SMTP_USER"],
      message: "A mail password without a user",
    })
    .refine((config) => config.SMTP_PASSWORD !== undefined || config.SMTP_USER === undefined, {
      path: ["SMTP_PASSWORD"],
      message: "A mail user without a password",
    })
    // A second account that is the first one is a mistake.
    .refine((config) => config.GOOGLE_ALLOWED_SUB_TWO !== config.GOOGLE_ALLOWED_SUB, {
      path: ["GOOGLE_ALLOWED_SUB_TWO"],
      message: "Equal to GOOGLE_ALLOWED_SUB",
    })
    // Each key has one job, so that replacing one leaves the other's work alone.
    .refine((config) => config.AUTH_HMAC_KEY !== config.AUTH_SERVER_SECRET, {
      path: ["AUTH_HMAC_KEY"],
      message: "Equal to AUTH_SERVER_SECRET",
    })
    .refine(
      (config) => [...config.NOTE_KEYS.keys.values()].every((value) => value !== config.AUTH_SERVER_SECRET && value !== config.AUTH_HMAC_KEY),
      { path: ["NOTE_KEYS"], message: "Equal to a key of sign-in" },
    )
    .refine(
      (config) =>
        [...config.PASSWORD_PEPPERS.keys.values()].every(
          (value) => value !== config.AUTH_SERVER_SECRET && value !== config.AUTH_HMAC_KEY && ![...config.NOTE_KEYS.keys.values()].includes(value),
        ),
      { path: ["PASSWORD_PEPPERS"], message: "Equal to another key" },
    );
}

export type Config = z.infer<ReturnType<typeof schemaFor>>;

export const variableNames: readonly string[] = Object.keys(schemaFor(true).shape);

// Carries names only, so that it is safe to log.
export class ConfigError extends Error {
  readonly missing: string[];
  readonly invalid: string[];

  constructor(missing: string[], invalid: string[]) {
    const problems = [
      missing.length > 0 ? `Missing: ${missing.join(", ")}.` : "",
      invalid.length > 0 ? `Invalid: ${invalid.join(", ")}.` : "",
    ];
    super(`The configuration is not usable. ${problems.filter(Boolean).join(" ")}`);
    this.name = "ConfigError";
    this.missing = missing;
    this.invalid = invalid;
  }
}

type Env = Record<string, string | undefined>;

// Every problem at once: what is missing, what is wrong, and the names that
// may not be set at all.
function parse<T>(schema: z.ZodType<T>, env: Env, refusedNames: readonly string[] = []): T {
  // .env.example and Compose both leave an unset variable as an empty string.
  const set = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ""),
  );

  const result = schema.safeParse(set);
  if (result.success && refusedNames.length === 0) {
    return result.data;
  }

  const failed = result.success ? [] : [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
  throw new ConfigError(
    failed.filter((name) => !(name in set)),
    [...failed.filter((name) => name in set), ...refusedNames],
  );
}

// Names the app never runs with. The error names only the variable, and a
// name counts as soon as it is set, also empty, so that the check with names
// only (migrations.md in turfer-ops) shows exactly what would stop the app.
const refused = [
  // Better Auth reads these by itself, past this module:
  // BETTER_AUTH_TELEMETRY switches its telemetry on whatever the code says,
  // and a secret or address there would replace Turfer's.
  /^BETTER_AUTH_/,
  /^AUTH_SECRET$/,
  // Better Auth takes any value but "false" for a test run, and then skips
  // its own checks, such as that of the secret. Vitest sets it in its own
  // process; no server runs with it (finding L11 of the D2 review of step
  // 3.8b, as are the names below).
  /^TEST$/,
  // Node acts on these before the app does: it loads code first or changes
  // its limits, stops checking certificates, or trusts more certificate
  // authorities, for every connection out, Google's included.
  /^NODE_OPTIONS$/,
  /^NODE_TLS_REJECT_UNAUTHORIZED$/,
  /^NODE_EXTRA_CA_CERTS$/,
  // The secrets of the resources migrate and backup. In the app's container
  // they mean Coolify hands it the variables of another resource.
  /^MIGRATE_DATABASE_URL$/,
  /^BACKUP_/,
];

export function loadConfig(env: Env = process.env): Config {
  const refusedNames = Object.keys(env).filter((name) => env[name] !== undefined && refused.some((pattern) => pattern.test(name)));
  return parse(schemaFor(env["NODE_ENV"] === "production"), env, refusedNames);
}

// Only the settings of the app out of a whole environment, for a process
// that starts the server from its own environment, such as the server of the
// end-to-end tests: what else that environment holds, a debugger's
// NODE_OPTIONS or a TEST in the shell, would stop the server.
export function settingsOf(env: Env): Record<string, string> {
  return Object.fromEntries(
    variableNames.flatMap((name) => {
      const value = env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
}

// The migration job: one short-lived container per rollout, before the app.
const migrationSchema = z.object({ MIGRATE_DATABASE_URL: databaseAddress });

export type MigrationConfig = z.infer<typeof migrationSchema>;

export const migrationVariableNames: readonly string[] = Object.keys(migrationSchema.shape);

export function loadMigrationConfig(env: Env = process.env): MigrationConfig {
  return parse(migrationSchema, env);
}
