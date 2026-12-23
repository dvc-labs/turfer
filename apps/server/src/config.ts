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
// `openssl rand -base64 48`. Spaces or a short value mean it was typed by hand.
const key = z.string().regex(/^[A-Za-z0-9+/=_-]{32,512}$/);

// The keys that encrypt the notes of rides, each with its version, as
// "1:<key>" or, while a new key takes over, "2:<new key>,1:<old key>". The
// highest version writes; every version listed reads, so that the notes of an
// old key stay readable until none is left.
export interface NoteKeys {
  current: number;
  keys: Map<number, string>;
}

const noteKeys = z.string().transform((list, context): NoteKeys => {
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

// Locally the app runs without TLS and Mailpit asks for no login. Production
// gets neither of those allowances.
function schemaFor(production: boolean) {
  const webAddress = z.url({ protocol: production ? /^https$/ : /^https?$/ });
  const mailLogin = production ? text : text.optional();

  return z
    .object({
      NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
      DATABASE_URL: databaseAddress,
      AUTH_DATABASE_URL: databaseAddress,
      APP_URL: webAddress,
      ADMIN_URL: webAddress,
      SMTP_HOST: text,
      SMTP_PORT: port,
      SMTP_USER: mailLogin,
      SMTP_PASSWORD: mailLogin,
      MAIL_FROM: text,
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
      NOTE_KEYS: noteKeys,
      TRUSTED_PROXIES: proxies,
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

function parse<T>(schema: z.ZodType<T>, env: Env): T {
  // .env.example and Compose both leave an unset variable as an empty string.
  const set = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ""),
  );

  const result = schema.safeParse(set);
  if (result.success) {
    return result.data;
  }

  const failed = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
  throw new ConfigError(
    failed.filter((name) => !(name in set)),
    failed.filter((name) => name in set),
  );
}

// Names that Better Auth reads from the environment by itself, past this
// module: BETTER_AUTH_TELEMETRY switches its telemetry on whatever the code
// says, and a secret or address there would replace Turfer's.
const readByTheLibrary = /^BETTER_AUTH_|^AUTH_SECRET$/;

export function loadConfig(env: Env = process.env): Config {
  const bypass = Object.keys(env).filter((name) => readByTheLibrary.test(name) && env[name] !== undefined);
  if (bypass.length > 0) {
    throw new ConfigError([], bypass);
  }
  return parse(schemaFor(env["NODE_ENV"] === "production"), env);
}

// The migration job: one short-lived container per rollout, before the app.
const migrationSchema = z.object({ MIGRATE_DATABASE_URL: databaseAddress });

export type MigrationConfig = z.infer<typeof migrationSchema>;

export const migrationVariableNames: readonly string[] = Object.keys(migrationSchema.shape);

export function loadMigrationConfig(env: Env = process.env): MigrationConfig {
  return parse(migrationSchema, env);
}
