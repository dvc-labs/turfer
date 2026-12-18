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

  return z.object({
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
    TRUSTED_PROXIES: proxies,
  });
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

export function loadConfig(env: Env = process.env): Config {
  return parse(schemaFor(env["NODE_ENV"] === "production"), env);
}

// The migration job: one short-lived container per rollout, before the app.
const migrationSchema = z.object({ MIGRATE_DATABASE_URL: databaseAddress });

export type MigrationConfig = z.infer<typeof migrationSchema>;

export const migrationVariableNames: readonly string[] = Object.keys(migrationSchema.shape);

export function loadMigrationConfig(env: Env = process.env): MigrationConfig {
  return parse(migrationSchema, env);
}
