import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Service {
  build?: unknown;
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
  healthcheck?: { test?: string[]; start_period?: string };
}

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const services = (file: string) =>
  (parse(read(file)) as { services: Record<string, Service> }).services;

describe("compose.yaml for Coolify", () => {
  const app = () => services("compose.yaml")["app"];

  it("runs only the app", () => {
    expect(Object.keys(services("compose.yaml"))).toEqual(["app"]);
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

  it("hands nothing to the image build", () => {
    expect(app()?.build).toBe(".");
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

  it("pins every image to a version", () => {
    for (const [name, service] of Object.entries(all())) {
      expect(service.image, name).toMatch(/:v?\d/);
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

  it("lists every variable the Compose files use", () => {
    const used = [read("compose.yaml"), read("compose.dev.yml")].flatMap((text) =>
      [...text.matchAll(/\$\{([A-Z0-9_]+)/g)].map((match) => match[1]),
    );

    expect(used).not.toHaveLength(0);
    for (const name of used) {
      expect([...entries().keys()]).toContain(name);
    }
  });

  it("leaves every secret and database address empty", () => {
    for (const [name, value] of entries()) {
      if (/SECRET|PASSWORD|TOKEN|KEY|CLIENT_ID|DATABASE_URL/.test(name)) {
        expect(value, name).toBe("");
      }
    }
  });
});
