import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { importBodyLimit } from "../apps/server/src/api/openapi.ts";
import { argon2Cost, hashingBounds } from "../apps/server/src/auth/passwords.ts";

interface Service {
  build?: unknown;
  command?: unknown;
  init?: boolean;
  restart?: string;
  user?: string;
  image?: string;
  ports?: string[];
  environment?: Record<string, string>;
  read_only?: boolean;
  tmpfs?: string[];
  cap_drop?: string[];
  security_opt?: string[];
  mem_limit?: string;
  cpus?: number;
  pids_limit?: number;
  healthcheck?: { test?: string[]; start_period?: string; interval?: string };
  depends_on?: Record<string, { condition?: string; required?: boolean }>;
  logging?: { driver?: string; options?: Record<string, string> };
}

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const services = (file: string) =>
  (parse(read(file)) as { services: Record<string, Service> }).services;

// Coolify hands every variable of a resource to every container of that
// resource, whatever a Compose file says. So each service that holds a
// secret the others must not see is a resource of its own, with a Compose
// file of its own: the app, the migration job and the backup.
const resources = {
  "compose.yaml": "app",
  "compose.migrate.yaml": "migrate",
  "compose.backup.yaml": "backup",
} as const;
const variablesIn = (file: string) =>
  [...read(file).matchAll(/\$\{([A-Z0-9_]+)/g)].map((match) => match[1] ?? "");

describe("one Coolify resource per service", () => {
  it.each(Object.entries(resources))("%s holds the service %s and nothing else", (file, service) => {
    expect(Object.keys(services(file))).toEqual([service]);
  });

  it("gives no variable to two resources", () => {
    const seen = new Map<string, string>();
    for (const file of Object.keys(resources)) {
      for (const name of new Set(variablesIn(file))) {
        expect(seen.get(name), `${name} in ${file}`).toBeUndefined();
        seen.set(name, file);
      }
    }
  });

  it.each(Object.keys(resources))("%s names no address", (file) => {
    expect(read(file)).not.toContain("://");
  });
});

// Finding L30 of the D2 review of step 3.8b. Docker keeps everything a
// container writes in one file that grows until the next rollout replaces
// the container: the app writes two lines per request, also for the health
// check every 10 seconds. Each container keeps at most three files of 10 MB,
// as Coolify's own default for Docker, whatever the server's Docker was set
// to. Coolify keeps this key unless a log drain is switched on; json-file
// keeps `docker logs` and the logs in Coolify working.
describe("the logs of every container", () => {
  it.each(Object.entries(resources))("%s caps the log of %s at three files of 10 MB", (file, service) => {
    expect(services(file)[service]?.logging).toEqual({ driver: "json-file", options: { "max-size": "10m", "max-file": "3" } });
  });
});

describe("compose.yaml for Coolify", () => {
  const app = () => services("compose.yaml")["app"];

  // Without the port Compose would pick a random one, and the web server on
  // the host would not find the app.
  it("listens on the loopback interface only, on a port it cannot do without", () => {
    expect(app()?.ports).toEqual(["127.0.0.1:${HOST_PORT:?HOST_PORT is missing}:8080"]);
  });

  it("asks the app itself whether it is healthy", () => {
    const test = app()?.healthcheck?.test ?? [];

    expect(test[0]).toBe("CMD");
    expect(test.join(" ")).toMatch(/host: "127\.0\.0\.1", port: 8080, path: "\/healthz"/);
    expect(app()?.healthcheck?.start_period).toBeDefined();
  });

  it("is hardened", () => {
    expect(app()).toMatchObject({
      read_only: true,
      tmpfs: ["/tmp:size=32m"],
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
    });
    expect(app()?.mem_limit).toBeDefined();
    expect(app()?.cpus).toBeDefined();
    expect(app()?.pids_limit).toBeDefined();
  });

  // Docker stops a container that takes more than its limit, and the heap
  // of the Dockerfile is only what Node keeps of its own. Outside it the
  // limit also carries /tmp (a tmpfs counts against it), the one large body
  // the server reads at a time, and Node itself: its young generation, its
  // code and its stacks. A heap raised without the limit would let the
  // kernel stop the server before Node collects garbage.
  //
  // Since step 4.1 also the hashes of passwords, each with its memory of
  // Argon2 outside the heap, as many as may run at once (auth/passwords.ts;
  // measured: RSS grew 38 MiB with two at once), and the health check, which
  // starts a Node of its own in the same container every 10 seconds (some
  // 51 MiB of RSS, measured in the image).
  it("gives the server more memory than its heap, /tmp, one large body, its hashes and the health check", () => {
    const megabytes = (value = "") => Number(/^(\d+)m$/.exec(value)?.[1]);
    const heap = Number(/--max-old-space-size=(\d+)/.exec(read("Dockerfile"))?.[1]);
    const tmp = megabytes(app()?.tmpfs?.[0]?.split("=")[1]);
    const largestBody = Math.ceil(importBodyLimit.bytes / 1024 / 1024);
    const nodeItself = 64;
    const hashes = Math.ceil((hashingBounds.atOnce * argon2Cost.memory) / 1024);
    const healthCheck = 64;

    expect(heap).toBeGreaterThan(0);
    expect(hashes).toBe(38);
    expect(app()?.healthcheck?.test).toContain("node");
    expect(megabytes(app()?.mem_limit)).toBeGreaterThanOrEqual(heap + tmp + largestBody + nodeItself + hashes + healthCheck);
  });

  // The sum above is 597 MB with a heap of 384. The container gets 1024 MB
  // (Beslissingen: 640 and then 768 on 2026-12-31, 1024 on 2027-01-02, for
  // room beyond what was measured). What the largest import takes while
  // passwords are hashed is measured weekly in the image
  // (tests/memory.test.ts): 182 MiB for the container and 85 MiB of heap at
  // the first run. Pinned, so that it does not go back down unseen.
  it("gives the server 1024 MB, room beyond the sum", () => {
    expect(app()?.mem_limit).toBe("1024m");
  });

  // Node answers requests on one thread, and collects garbage, hashes and
  // reads files on others. With one CPU for the whole container those other
  // threads take their time from the one that answers: under large bodies
  // the kernel held the server back for up to a second (cpu.stat of its
  // cgroup). A second CPU carries them.
  it("gives the server a CPU beside the one that answers requests", () => {
    expect(app()?.cpus).toBeGreaterThanOrEqual(2);
  });

  it("takes every key and address from the environment, without a default", () => {
    const { NODE_ENV, ...settings } = app()?.environment ?? {};

    expect(NODE_ENV).toBe("production");
    expect(Object.keys(settings)).not.toHaveLength(0);
    for (const [name, value] of Object.entries(settings)) {
      expect(value, name).toBe(`\${${name}}`);
    }
  });

  // A leak from the app cannot take the keys of the backup or the owner of
  // the tables along.
  it("gives the app none of the backup or migration settings", () => {
    const names = Object.keys(app()?.environment ?? {});

    expect(names.filter((name) => name.startsWith("BACKUP_") || name.startsWith("MIGRATE_"))).toEqual([]);
  });

  it("hands nothing to the image build", () => {
    expect(app()?.build).toBe(".");
  });

  // The migration job is another resource now, so Compose cannot keep the
  // order. The app keeps it itself: it waits at its start until the
  // database has its migrations, and Docker starts it again after it gives up.
  it("keeps the order with the migrations itself, and starts again after giving up", () => {
    expect(app()).not.toHaveProperty("depends_on");
    expect(app()?.restart).toBe("unless-stopped");
  });
});

describe("the migration job in compose.migrate.yaml", () => {
  const migrate = () => services("compose.migrate.yaml")["migrate"];
  const app = () => services("compose.yaml")["app"];

  // The same image as the app, so the migrations always match its code.
  it("runs the migrations from the app's image, once per rollout", () => {
    expect(migrate()?.build).toBe(".");
    expect(migrate()?.image).toBeUndefined();
    expect(migrate()?.command).toEqual(["node", "apps/server/src/db/run-migrations.ts"]);
    expect(migrate()?.restart).toBe("no");
    expect(migrate()?.init).toBe(true);
  });

  // turfer_migrate may change every table: only this short-lived container
  // knows its password, and it knows nothing else.
  it("gets the migration password and nothing else", () => {
    expect(migrate()?.environment).toEqual({
      NODE_ENV: "production",
      MIGRATE_DATABASE_URL: "${MIGRATE_DATABASE_URL}",
    });
  });

  it("publishes no port", () => {
    expect(migrate()).not.toHaveProperty("ports");
    expect(migrate()).not.toHaveProperty("expose");
    expect(migrate()).not.toHaveProperty("network_mode");
  });

  it("is hardened like the app, with lower limits", () => {
    const mib = (value = "") => Number(/^(\d+)m$/.exec(value)?.[1]);

    expect(migrate()).toMatchObject({
      read_only: true,
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
    });
    expect(mib(migrate()?.mem_limit)).toBeLessThanOrEqual(mib(app()?.mem_limit));
    expect(migrate()?.cpus).toBeLessThanOrEqual(app()?.cpus ?? 0);
    expect(migrate()?.pids_limit).toBeLessThanOrEqual(app()?.pids_limit ?? 0);
  });
});

describe("the backup service in compose.backup.yaml", () => {
  // Someone who reads the script while a backup fails must be sent to the
  // file the service is really in.
  it("is named by its own script, and no other compose file is", () => {
    const script = read("backup/turfer-backup");

    expect(script).toContain("compose.backup.yaml");
    expect(script.match(/compose[\w.-]*\.ya?ml/g)).toEqual(["compose.backup.yaml", "compose.backup.yaml"]);
  });

  const backup = () => services("compose.backup.yaml")["backup"];
  const app = () => services("compose.yaml")["app"];

  it("builds its own image from the backup folder", () => {
    expect(backup()?.build).toBe("backup");
    expect(backup()?.image).toBeUndefined();
  });

  it("publishes no port", () => {
    expect(backup()).not.toHaveProperty("ports");
    expect(backup()).not.toHaveProperty("expose");
    expect(backup()).not.toHaveProperty("network_mode");
  });

  // Coolify starts a scheduled task only in a container that runs, so the
  // service stays up and waits.
  it("keeps running between backups and restarts after a reboot", () => {
    expect(backup()?.restart).toBe("unless-stopped");
    expect(backup()?.init).toBe(true);
    expect(backup()?.command).toBeUndefined();
  });

  it("gets the seven backup settings and nothing else, without defaults", () => {
    const environment = backup()?.environment ?? {};

    expect(Object.keys(environment)).toEqual([
      "BACKUP_DATABASE_URL",
      "BACKUP_AGE_RECIPIENT",
      "BACKUP_S3_ENDPOINT",
      "BACKUP_S3_BUCKET",
      "BACKUP_S3_ACCESS_KEY_ID",
      "BACKUP_S3_SECRET_ACCESS_KEY",
      "BACKUP_PREFIX",
    ]);
    for (const [name, value] of Object.entries(environment)) {
      expect(value, name).toBe(`\${${name}}`);
    }
  });

  // The same hardening as the app. The image itself sets the ordinary user.
  it("is hardened like the app", () => {
    expect(backup()).toMatchObject({
      read_only: true,
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
    });
    expect(backup()?.user).toBeUndefined();
  });

  // The encrypted dump waits in /tmp until it is complete, so /tmp is capped,
  // and the tmpfs counts against the memory limit.
  it("has low limits and a capped /tmp", () => {
    const tmp = backup()?.tmpfs?.find((mount) => mount.startsWith("/tmp:"));
    const mib = (value = "") => Number(/^(\d+)m$/.exec(value)?.[1]);

    expect(tmp).toMatch(/^\/tmp:size=\d+m$/);
    expect(mib(backup()?.mem_limit)).toBeLessThanOrEqual(mib(app()?.mem_limit));
    expect(mib(backup()?.mem_limit)).toBeGreaterThan(mib(tmp?.split("=")[1]));
    expect(backup()?.cpus).toBeLessThanOrEqual(app()?.cpus ?? 0);
    expect(backup()?.pids_limit).toBeLessThanOrEqual(app()?.pids_limit ?? 0);
  });

  // Coolify reports a service without a health check. This one checks that
  // the three tools of turfer-backup are there and start.
  it("is healthy when pg_dump, age and rclone start", () => {
    const test = backup()?.healthcheck?.test ?? [];

    expect(test[0]).toBe("CMD-SHELL");
    expect(test[1]).toBe("pg_dump --version && age --version && rclone version");
    expect(backup()?.healthcheck?.interval).toBeDefined();
  });
});

describe("compose.dev.yml for local work", () => {
  const all = () => services("compose.dev.yml");

  it("runs Postgres, a Postgres for the tests, and Mailpit", () => {
    expect(Object.keys(all()).sort()).toEqual(["mailpit", "postgres", "postgres-test"]);
  });

  it("gives the tests a Postgres of their own that keeps nothing", () => {
    const test = all()["postgres-test"];
    expect(test?.image).toBe(all()["postgres"]?.image);
    expect(test?.tmpfs).toEqual(["/var/lib/postgresql"]);
    expect(test?.ports).not.toEqual(all()["postgres"]?.ports);
  });

  it("pins every image to a version and a digest", () => {
    for (const [name, service] of Object.entries(all())) {
      expect(service.image, name).toMatch(/:v?\d[\w.-]*@sha256:[0-9a-f]{64}$/);
    }
  });

  it("publishes every port on the loopback interface only", () => {
    for (const port of Object.values(all()).flatMap((service) => service.ports ?? [])) {
      expect(port).toMatch(/^127\.0\.0\.1:/);
    }
  });

  it("takes the database password from .env", () => {
    expect(all()["postgres"]?.environment?.["POSTGRES_PASSWORD"]).toMatch(
      /^\$\{POSTGRES_PASSWORD:\?[^}]+\}$/,
    );
  });
});

describe(".env.example", () => {
  const entries = () =>
    new Map(
      read(".env.example")
        .split("\n")
        .filter((line) => line !== "" && !line.startsWith("#"))
        .map((line) => {
          const [name = "", ...value] = line.split("=");
          return [name, value.join("=")] as const;
        }),
    );

  // The backup settings are the exception: no one runs the backup locally,
  // and only the backup service in compose.backup.yaml gets them (see
  // keys.md in turfer-ops).
  it("lists every variable the Compose files use, apart from the backup settings", () => {
    const used = ["compose.yaml", "compose.migrate.yaml", "compose.dev.yml"]
      .flatMap(variablesIn)
      .filter((name) => !name.startsWith("BACKUP_"));

    expect(used).not.toHaveLength(0);
    for (const name of used) {
      expect([...entries().keys()]).toContain(name);
    }
  });

  it("has none of the backup settings", () => {
    expect([...entries().keys()].filter((name) => name.startsWith("BACKUP_"))).toEqual([]);
  });

  it("leaves every secret and database address empty", () => {
    for (const [name, value] of entries()) {
      if (/SECRET|PASSWORD|TOKEN|KEY|CLIENT_ID|DATABASE_URL/.test(name)) {
        expect(value, name).toBe("");
      }
    }
  });
});
