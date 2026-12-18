import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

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
}

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const services = (file: string) =>
  (parse(read(file)) as { services: Record<string, Service> }).services;

describe("compose.yaml for Coolify", () => {
  const app = () => services("compose.yaml")["app"];

  it("runs the migrations, the app and the backup service", () => {
    expect(Object.keys(services("compose.yaml"))).toEqual(["migrate", "app", "backup"]);
  });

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

  it("takes every key and address from the environment, without a default", () => {
    const { NODE_ENV, ...settings } = app()?.environment ?? {};

    expect(NODE_ENV).toBe("production");
    expect(Object.keys(settings)).not.toHaveLength(0);
    for (const [name, value] of Object.entries(settings)) {
      expect(value, name).toBe(`\${${name}}`);
    }
    expect(read("compose.yaml")).not.toContain("://");
  });

  // A leak from the app cannot take the keys of the backup along.
  it("gives the app none of the backup settings", () => {
    const names = Object.keys(app()?.environment ?? {});

    expect(names.filter((name) => name.startsWith("BACKUP_"))).toEqual([]);
  });

  it("hands nothing to the image build", () => {
    expect(app()?.build).toBe(".");
  });

  // A failed migration stops the rollout: the new app does not start.
  it("starts only after the migrations succeeded", () => {
    expect(app()?.depends_on).toEqual({ migrate: { condition: "service_completed_successfully" } });
  });
});

describe("the migration job in compose.yaml", () => {
  const migrate = () => services("compose.yaml")["migrate"];
  const all = () => services("compose.yaml");

  // The same image as the app, so the migrations always match its code.
  it("runs the migrations from the app's image, once per rollout", () => {
    expect(migrate()?.build).toBe(".");
    expect(migrate()?.image).toBeUndefined();
    expect(migrate()?.command).toEqual(["node", "apps/server/src/db/run-migrations.ts"]);
    expect(migrate()?.restart).toBe("no");
    expect(migrate()?.init).toBe(true);
  });

  // turfer_migrate may change every table: only this short-lived container
  // knows its password.
  it("is the only service with the migration password", () => {
    expect(migrate()?.environment).toEqual({
      NODE_ENV: "production",
      MIGRATE_DATABASE_URL: "${MIGRATE_DATABASE_URL}",
    });
    for (const [name, service] of Object.entries(all())) {
      if (name !== "migrate") {
        expect(Object.keys(service.environment ?? {}), name).not.toContain("MIGRATE_DATABASE_URL");
      }
    }
  });

  it("publishes no port", () => {
    expect(migrate()).not.toHaveProperty("ports");
    expect(migrate()).not.toHaveProperty("expose");
    expect(migrate()).not.toHaveProperty("network_mode");
  });

  it("is hardened like the app, with lower limits", () => {
    const app = all()["app"];
    const mib = (value = "") => Number(/^(\d+)m$/.exec(value)?.[1]);

    expect(migrate()).toMatchObject({
      read_only: true,
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
    });
    expect(mib(migrate()?.mem_limit)).toBeLessThanOrEqual(mib(app?.mem_limit));
    expect(migrate()?.cpus).toBeLessThanOrEqual(app?.cpus ?? 0);
    expect(migrate()?.pids_limit).toBeLessThanOrEqual(app?.pids_limit ?? 0);
  });
});

describe("the backup service in compose.yaml", () => {
  const backup = () => services("compose.yaml")["backup"];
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
  // and only the backup service in compose.yaml gets them (see keys.md in
  // turfer-ops).
  it("lists every variable the Compose files use, apart from the backup settings", () => {
    const used = [read("compose.yaml"), read("compose.dev.yml")]
      .flatMap((text) => [...text.matchAll(/\$\{([A-Z0-9_]+)/g)].map((match) => match[1] ?? ""))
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
