// Builds the backup service the way compose.backup.yaml does and runs turfer-backup
// in it, as Coolify's scheduled task does, against the test Postgres and a
// fake S3 in this file. Needs Docker and TEST_DATABASE_URL, so it runs with
// `npm run test:image`. All data and keys are made up.
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { type AddressInfo, createServer as createTcpServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { type Env, freshDatabase } from "./database/harness.ts";
import { composeFiles, fromContainer, hostName, hostNetwork } from "./docker-host.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const project = "turfer-backup-test";
const image = `${project}-backup`;

interface Result {
  status: number | null;
  stdout: string;
  output: string;
}

// Asynchronous, so that the fake S3 below, in this same process, can answer
// while the container runs.
function docker(args: string[], options: { env?: Record<string, string>; input?: Buffer } = {}) {
  return new Promise<Result>((resolve, reject) => {
    const child = spawn("docker", args, { cwd: root, env: { ...process.env, ...options.env } });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      const out = Buffer.concat(stdout).toString("utf8");
      resolve({ status, stdout: out, output: out + Buffer.concat(stderr).toString("utf8") });
    });
    child.stdin.end(options.input);
  });
}

// The fake S3: it keeps what is put, answers the check that follows, and
// writes down every request.
interface Request {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}
const requests: Request[] = [];
// Every method the fake S3 ever saw, across all tests.
const methods = new Set<string>();
const objects = new Map<string, Buffer>();
let refuse = false;

const etag = (body: Buffer) => `"${createHash("md5").update(body).digest("hex")}"`;

const s3: Server = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    const { method = "", url = "", headers } = request;
    const key = decodeURIComponent(url.split("?")[0] ?? "");
    requests.push({ method, url: key, headers });
    methods.add(method);
    if (refuse) {
      response.writeHead(403, { "Content-Type": "application/xml" });
      response.end("<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>");
    } else if (method === "PUT") {
      const body = Buffer.concat(chunks);
      objects.set(key, body);
      response.writeHead(200, { ETag: etag(body) }).end();
    } else if (method === "HEAD" && objects.has(key)) {
      const body = objects.get(key) ?? Buffer.alloc(0);
      response.writeHead(200, {
        "Content-Length": body.length,
        ETag: etag(body),
        "Last-Modified": new Date().toUTCString(),
      });
      response.end();
    } else {
      response.writeHead(404).end();
    }
  });
});

const forget = () => {
  requests.length = 0;
  objects.clear();
  refuse = false;
};

// Made-up settings. Every value that must not show up in the output is long
// and unique.
const accessKeyId = `invented-key-id-${randomBytes(6).toString("hex")}`;
const secretAccessKey = `invented-secret-${randomBytes(12).toString("hex")}`;
const bucket = "invented-bucket";
const prefix = "test";
let settings: Record<string, string>;
let secrets: string[];

const compose = (...args: string[]) =>
  docker(["compose", "--env-file", "/dev/null", "--project-name", project, ...files, ...args], {
    env: settings,
  });
let files: string[] = [];
let work: string;

// Runs turfer-backup in the running service, as Coolify's scheduled task
// does. Extra arguments come before the command, for env -u and the like.
const backup = (env: Record<string, string> = {}, ...before: string[]) =>
  compose(
    "exec",
    "--no-TTY",
    ...Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
    "backup",
    ...before,
    "turfer-backup",
  );

// A one-off container of the backup image, for the tools the restore needs.
const tool = (script: string, input: Buffer, env: Record<string, string> = {}) =>
  docker(
    [
      "run", "--rm", "--interactive", ...hostNetwork,
      ...Object.keys(env).flatMap((name) => ["--env", name]),
      image, "sh", "-c", script,
    ],
    { env, input },
  );

async function newKey() {
  const { status, output } = await docker(["run", "--rm", image, "age-keygen"]);
  expect(status).toBe(0);
  const recipient = /age1[0-9a-z]+/.exec(output)?.[0];
  const identity = /AGE-SECRET-KEY-(PQ-)?1[0-9A-Z]+/.exec(output)?.[0];
  if (!recipient || !identity) throw new Error("age-keygen gave no key");
  return { recipient, identity };
}

// The count from backup.md: every table with its number of rows.
async function tablesAndCounts(pool: pg.Pool) {
  const { rows } = await pool.query<{ line: string }>(`
    select table_schema || '.' || table_name || ' ' ||
      (xpath('/row/n/text()', query_to_xml(
        format('select count(*) as n from %I.%I', table_schema, table_name), false, true, '')))[1]::text as line
    from information_schema.tables
    where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
    order by 1`);
  return rows.map((row) => row.line);
}

const ipAddress = /\b\d{1,3}(\.\d{1,3}){3}\b/;

function expectNoSecret(output: string) {
  for (const secret of secrets) {
    expect(output).not.toContain(secret);
  }
  expect(output).not.toMatch(ipAddress);
  expect(output).not.toContain("://");
}

let source: Env;
let key: { recipient: string; identity: string };

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "turfer-backup-test-"));
  files = composeFiles("compose.backup.yaml", work, "backup");

  await new Promise<void>((resolve) => s3.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://${hostName}:${(s3.address() as AddressInfo).port}`;

  source = await freshDatabase();
  const profile = await source.createProfile();
  await source.createProfile();
  const { line, stops } = await source.catalogue();
  await source.as(profile, (q) =>
    q(`insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id)
       values ($1, $2, '2026-12-14', $3, $4, $5)`, [randomUUID(), profile, line, stops[0], stops[1]]),
  );

  // The image goes first: the key comes from its age-keygen.
  settings = {};
  const build = await compose("build", "backup");
  if (build.status !== 0) throw new Error(build.output);
  key = await newKey();

  const databaseUrl = fromContainer(source.url("turfer_backup"));
  settings = {
    BACKUP_DATABASE_URL: databaseUrl,
    BACKUP_AGE_RECIPIENT: key.recipient,
    BACKUP_S3_ENDPOINT: endpoint,
    BACKUP_S3_BUCKET: bucket,
    BACKUP_S3_ACCESS_KEY_ID: accessKeyId,
    BACKUP_S3_SECRET_ACCESS_KEY: secretAccessKey,
    BACKUP_PREFIX: prefix,
  };
  const url = new URL(databaseUrl);
  secrets = [databaseUrl, url.password, url.host, endpoint, new URL(endpoint).host, accessKeyId, secretAccessKey];

  const up = await compose("up", "--detach", "--wait", "backup");
  if (up.status !== 0) throw new Error(up.output);
});

afterAll(async () => {
  await compose("down", "--remove-orphans", "--volumes");
  await new Promise((resolve) => s3.close(resolve));
  await source.drop();
  rmSync(work, { recursive: true, force: true });
});

describe("the backup service", () => {
  // Coolify starts a scheduled task only in a container that runs.
  it("keeps running between backups", async () => {
    const { stdout } = await compose("ps", "--format", "{{.State}}", "backup");

    expect(stdout.toString().trim()).toBe("running");
  });

  // Its health check starts pg_dump, age and rclone, under the limits of
  // compose.backup.yaml.
  it("is healthy", async () => {
    const id = (await compose("ps", "--quiet", "backup")).stdout.trim();
    const { stdout } = await docker(["inspect", id, "--format", "{{.State.Health.Status}}"]);

    expect(stdout.trim()).toBe("healthy");
  });

  it("runs as an ordinary user", async () => {
    const { status, stdout } = await compose("exec", "--no-TTY", "backup", "id", "-u");

    expect(status).toBe(0);
    expect(stdout.toString().trim()).not.toBe("0");
    expect(stdout.toString().trim()).toMatch(/^[1-9]\d*$/);
  });

  // The Postgres image asks for a volume at /var/lib/postgresql. A tmpfs
  // there keeps the container from getting writable disk space.
  it("has no volume and no writable disk", async () => {
    const id = (await compose("ps", "--quiet", "backup")).stdout.trim();
    const { stdout } = await docker(["inspect", id, "--format", "{{json .Mounts}} {{.HostConfig.ReadonlyRootfs}}"]);

    expect(stdout.toString().trim()).toBe("[] true");
  });
});

describe("turfer-backup", () => {
  let object: Buffer;
  let name: string;
  let output: string;

  beforeAll(async () => {
    forget();
    const run = await backup();
    output = run.output;
    if (run.status !== 0) throw new Error(output);
    [name = ""] = objects.keys();
    object = objects.get(name) ?? Buffer.alloc(0);
  });

  it("puts one file in the bucket, under the prefix, named after the time in UTC", () => {
    expect([...objects.keys()]).toHaveLength(1);
    expect(name).toMatch(
      new RegExp(`^/${bucket}/${prefix}/turfer-\\d{4}-\\d{2}-\\d{2}T\\d{6}Z\\.dump\\.age$`),
    );
  });

  it("names the file it wrote, and nothing secret", () => {
    expect(output).toContain(name.replace(`/${bucket}/`, ""));
    expectNoSecret(output);
  });

  it("signs with the token and calls itself turferdvc", () => {
    expect(requests).not.toHaveLength(0);
    for (const request of requests) {
      expect(request.headers["user-agent"]).toBe("turferdvc");
      expect(request.headers["authorization"]).toContain(`Credential=${accessKeyId}/`);
      expect(request.headers["authorization"]).not.toContain(secretAccessKey);
    }
  });

  it("uploads a file that age encrypted and pg_restore cannot read", async () => {
    const list = await tool("pg_restore --list", object);

    expect(object.subarray(0, 22).toString("latin1")).toBe("age-encryption.org/v1\n");
    expect(object.includes("PGDMP")).toBe(false);
    expect(list.status).not.toBe(0);
  });

  it("can be opened with the key and restored into an empty database, with the same tables and rows", async () => {
    const target = await freshDatabase({ migrate: false });
    try {
      const restore = await tool(
        'printf "%s\\n" "$IDENTITY" > /tmp/key && age -d -i /tmp/key | ' +
          'pg_restore -d "$TARGET" --clean --if-exists --single-transaction --exit-on-error',
        object,
        { IDENTITY: key.identity, TARGET: fromContainer(target.url()) },
      );
      expect(restore.status, restore.output).toBe(0);

      const before = await tablesAndCounts(source.owner);
      expect(before).toContain("app.profile 2");
      expect(before).toContain("app.ride 1");
      expect(await tablesAndCounts(target.owner)).toEqual(before);
    } finally {
      await target.drop();
    }
  });

  it("cannot be opened with another key", async () => {
    const other = await newKey();
    const open = await tool('printf "%s\\n" "$IDENTITY" > /tmp/key && age -d -i /tmp/key > /dev/null', object, {
      IDENTITY: other.identity,
    });

    expect(open.status).not.toBe(0);
    expect(open.output).toContain("no identity matched any of the recipients");
  });
});

describe("turfer-backup when something is wrong", () => {
  const names = [
    "BACKUP_DATABASE_URL",
    "BACKUP_AGE_RECIPIENT",
    "BACKUP_S3_ENDPOINT",
    "BACKUP_S3_BUCKET",
    "BACKUP_S3_ACCESS_KEY_ID",
    "BACKUP_S3_SECRET_ACCESS_KEY",
    "BACKUP_PREFIX",
  ];

  it.each(names)("stops without %s, names it, and uploads nothing", async (missing) => {
    forget();
    const { status, output } = await backup({}, "env", "-u", missing);

    expect(status).not.toBe(0);
    expect(output).toContain(missing);
    expect(requests).toEqual([]);
    expectNoSecret(output);
  });

  // The checks below read a value line by line, and so does the split of
  // the address: with a line break inside its password, a check passed on
  // one line, nothing was taken out, and the whole address, password and
  // all, went onto the command line of pg_dump (found in a review of the
  // whole code). A line break inside any setting is refused first.
  it.each(names)("refuses a line break inside %s, names it and shows nothing of it", async (name) => {
    forget();
    const rest = `invented${randomBytes(8).toString("hex")}`;
    const { status, output } = await backup({ [name]: `${settings[name] ?? ""}\n${rest}` });

    expect(status).not.toBe(0);
    expect(output).toContain(`${name} holds a line break`);
    expect(output).not.toContain(rest);
    expect(requests).toEqual([]);
    expectNoSecret(output);
  });

  it("refuses a line break in the middle of the password, and keeps it off the command line", async () => {
    forget();
    const [first, second] = [`invented${randomBytes(8).toString("hex")}`, `invented${randomBytes(8).toString("hex")}`];
    const url = new URL(settings["BACKUP_DATABASE_URL"] ?? "");
    const broken = `${first}\n${second}`;
    const { status, output } = await backup({ BACKUP_DATABASE_URL: `postgres://turfer_backup:${broken}@${url.host}/turfer` });

    expect(status).not.toBe(0);
    expect(output).toContain("BACKUP_DATABASE_URL holds a line break");
    expect(output).not.toContain(first);
    expect(output).not.toContain(second);
    expect(requests).toEqual([]);
  });

  // A secret store may add one at the end; that one does no harm.
  it("still makes a backup with a line break at the end of the address", async () => {
    forget();
    const { status, output } = await backup({ BACKUP_DATABASE_URL: `${settings["BACKUP_DATABASE_URL"] ?? ""}\n` });

    expect(status, output).toBe(0);
    expect(objects.size).toBe(1);
  });

  it("counts an empty or blank value as missing, and names them all at once", async () => {
    forget();
    const { status, output } = await backup({ BACKUP_PREFIX: "", BACKUP_S3_BUCKET: "  " });

    expect(status).not.toBe(0);
    expect(output).toContain("BACKUP_PREFIX");
    expect(output).toContain("BACKUP_S3_BUCKET");
    expect(requests).toEqual([]);
  });

  // A prefix with a slash or dots could write outside its own folder.
  it.each(["../production", "a/b", "Production"])("refuses the prefix %s", async (value) => {
    forget();
    const { status, output } = await backup({ BACKUP_PREFIX: value });

    expect(status).not.toBe(0);
    expect(output).toContain("BACKUP_PREFIX");
    expect(output).not.toContain(value);
    expect(requests).toEqual([]);
  });

  // The fake S3 above speaks plain HTTP on this machine. Anywhere else the
  // signed requests and the backup must go over HTTPS.
  it.each(["http://r2.invented.example", "https://r2.invented.example/bucket", "ftp://r2.invented.example"])(
    "refuses the endpoint %s",
    async (value) => {
      forget();
      const { status, output } = await backup({ BACKUP_S3_ENDPOINT: value });

      expect(status).not.toBe(0);
      // Refused by the check up front, not by a failed upload.
      expect(output).toContain("BACKUP_S3_ENDPOINT is not an https:// address");
      expect(output).not.toContain("upload failed");
      expect(output).not.toContain("invented.example");
      expect(requests).toEqual([]);
    },
  );

  it("refuses a bucket name that holds a path", async () => {
    forget();
    const { status, output } = await backup({ BACKUP_S3_BUCKET: "invented-bucket/production" });

    expect(status).not.toBe(0);
    expect(output).toContain("BACKUP_S3_BUCKET");
    expect(output).not.toContain("invented-bucket/production");
    expect(requests).toEqual([]);
  });

  // The test Postgres trusts every login, as in CI. A Postgres of its own
  // checks passwords, as the real databases do.
  // A Postgres of its own that checks the password, unlike the test Postgres.
  // `use` gets the address without a password.
  async function withPasswordPostgres(password: string, use: (host: string) => Promise<void>) {
    const { services } = parse(readFileSync(join(root, "compose.dev.yml"), "utf8")) as {
      services: { postgres: { image: string } };
    };
    const started = await docker([
      "run", "--detach", "--rm", "--publish", "127.0.0.1::5432",
      "--env", "POSTGRES_PASSWORD", services.postgres.image,
    ], { env: { POSTGRES_PASSWORD: password } });
    const container = started.stdout.trim();
    try {
      expect(started.status, started.output).toBe(0);
      // Only the final server listens on TCP, after the setup.
      for (let attempt = 0; attempt < 60; attempt++) {
        const ready = await docker(["exec", container, "pg_isready", "--host", "127.0.0.1", "--quiet"]);
        if (ready.status === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const port = (await docker(["port", container, "5432/tcp"])).stdout.trim().split(":").at(-1);
      await use(`${hostName}:${port ?? ""}`);
    } finally {
      await docker(["rm", "--force", container]);
    }
  }

  it("stops on a wrong password, uploads nothing and shows no secret", async () => {
    await withPasswordPostgres(randomBytes(12).toString("hex"), async (host) => {
      const wrong = `wrong${randomBytes(8).toString("hex")}`;

      forget();
      const { status, output } = await backup({ BACKUP_DATABASE_URL: `postgres://postgres:${wrong}@${host}/postgres` });

      expect(status).not.toBe(0);
      expect(output).toContain("refused the password");
      expect(output).not.toContain(wrong);
      expect(output).not.toContain(host);
      expect(requests).toEqual([]);
      expectNoSecret(output);
    });
  });

  // In an address a password with such characters is written with %-codes.
  // pg_dump gets it outside the address, so the script has to decode it.
  it("logs in with a password that needs %-codes in the address", async () => {
    const password = `p@ss/w:rd %${randomBytes(8).toString("hex")}`;
    await withPasswordPostgres(password, async (host) => {
      forget();
      const url = `postgres://postgres:${encodeURIComponent(password)}@${host}/postgres`;
      const { status, output } = await backup({ BACKUP_DATABASE_URL: url });

      expect(status, output).toBe(0);
      expect(objects.size).toBe(1);
      expect(output).not.toContain(password);
      expect(output).not.toContain(encodeURIComponent(password));
    });
  });

  // Every user of the server can read the command line of every process,
  // also of one in a container. The password must not be on it.
  it("keeps the password off the command line of pg_dump", async () => {
    // A database that takes the connection and never answers: pg_dump waits.
    const sockets: Socket[] = [];
    const silent = createTcpServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const password = `invented${randomBytes(12).toString("hex")}`;
    const url = `postgres://turfer_backup:${password}@${hostName}:${String((silent.address() as AddressInfo).port)}/turfer`;
    const id = (await compose("ps", "--quiet", "backup")).stdout.trim();

    forget();
    const run = backup({ BACKUP_DATABASE_URL: url });
    try {
      let processes = "";
      for (let attempt = 0; attempt < 100 && !/pg_dump --format/.test(processes); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        processes = (await docker(["top", id, "-eo", "pid,args"])).stdout;
      }

      expect(processes).toMatch(/pg_dump --format/);
      expect(processes).not.toContain(password);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => silent.close(resolve));
      await run;
    }
    expect(requests).toEqual([]);
  });

  // pg_dump reads the name of a parameter after decoding its %-codes, so
  // %70assword is a password as well.
  // and any other name ends up on the command line, where the value can be
  // read. So only a few known names are let through.
  it.each(["password", "sslpassword", "%70assword", "ssl%70assword", "sslmode=disable&pass%77ord", "Password", "PASSWORD", "invented"])(
    "refuses a password in the parameter %s of the address, without showing it",
    async (parameter) => {
    forget();
    const password = `invented${randomBytes(12).toString("hex")}`;
    const url = new URL(settings["BACKUP_DATABASE_URL"] ?? "");
    url.password = "";
    const { status, output } = await backup({ BACKUP_DATABASE_URL: `${url.toString()}?${parameter}=${password}` });

    expect(status).not.toBe(0);
    expect(output).toContain("BACKUP_DATABASE_URL has a parameter other than");
    expect(output).not.toContain(password);
    expect(requests).toEqual([]);
    },
  );

  // A value may hold %-codes, such as a space in the path of a certificate.
  it.each(["sslmode=disable", "sslmode=disable&sslrootcert=%2Ftmp%2Finvented%20ca.pem"])(
    "lets the known parameters through: %s",
    async (parameters) => {
    forget();
    const { status, output } = await backup({ BACKUP_DATABASE_URL: `${settings["BACKUP_DATABASE_URL"] ?? ""}?${parameters}` });

    expect(status, output).toBe(0);
    expect(objects.size).toBe(1);
    },
  );

  // Written as it is, such a character ends the part where the password
  // stands, and the rest of it would go to pg_dump on its command line.
  it.each(["/", "?", "#", "@"])("refuses a password with a bare %s, without showing it", async (character) => {
    forget();
    const [first, second] = [`invented${randomBytes(8).toString("hex")}`, `invented${randomBytes(8).toString("hex")}`];
    const url = new URL(settings["BACKUP_DATABASE_URL"] ?? "");
    const address = `postgres://turfer_backup:${first}${character}${second}@${url.host}/turfer`;
    const { status, output } = await backup({ BACKUP_DATABASE_URL: address });

    expect(status).not.toBe(0);
    expect(output).toContain("as %-codes");
    expect(output).not.toContain(first);
    expect(output).not.toContain(second);
    expect(requests).toEqual([]);
  });

  it("stops when the database cannot be reached, and uploads nothing", async () => {
    forget();
    const url = new URL(settings["BACKUP_DATABASE_URL"] ?? "");
    url.port = "1";
    const { status, output } = await backup({ BACKUP_DATABASE_URL: url.toString() });

    expect(status).not.toBe(0);
    expect(requests).toEqual([]);
    expectNoSecret(output);
  });

  it("stops when the bucket refuses the upload, without showing a secret", async () => {
    forget();
    refuse = true;
    const { status, output } = await backup();

    expect(status).not.toBe(0);
    expect(output).toContain("refused");
    expect(objects.size).toBe(0);
    expectNoSecret(output);
  });

  // age writes its file into /tmp, and its own log too: with /tmp full the
  // log stayed empty, and the backup blamed pg_dump for an unknown cause
  // (found in a review of the whole code).
  it("says that /tmp is full when it is, and uploads nothing", async () => {
    forget();
    await compose("exec", "--no-TTY", "backup", "sh", "-c", "dd if=/dev/zero of=/tmp/full bs=1M 2>/dev/null; true");
    try {
      const { status, output } = await backup();

      expect(status).not.toBe(0);
      expect(output).toContain("/tmp is full");
      expect(output).not.toContain("pg_dump failed");
      expect(requests).toEqual([]);
    } finally {
      await compose("exec", "--no-TTY", "backup", "rm", "-f", "/tmp/full");
    }
  });

  it("stops on a recipient that is not an age key, and uploads nothing", async () => {
    forget();
    const { status, output } = await backup({ BACKUP_AGE_RECIPIENT: "ssh-invented" });

    expect(status).not.toBe(0);
    expect(output).toContain("BACKUP_AGE_RECIPIENT");
    expect(output).not.toContain("ssh-invented");
    expect(requests).toEqual([]);
  });
});

describe("everything turfer-backup asked of the bucket", () => {
  // Old backups go by R2's lifecycle rule, never by the script.
  it("never deleted anything", () => {
    expect([...methods].sort()).toEqual(["HEAD", "PUT"]);
  });
});
