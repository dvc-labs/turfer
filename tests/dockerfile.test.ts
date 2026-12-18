import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const instructions = (file: string) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
    .replace(/\\\n/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));

const argumentsOf = (lines: string[], instruction: string) =>
  lines
    .filter((line) => line.startsWith(`${instruction} `))
    .map((line) => line.slice(instruction.length).trim());

const baseImages = (file: string) =>
  argumentsOf(instructions(file), "FROM").map((from) => from.split(/\s+/)[0]);

// The final stage is what ends up in the image.
const finalStage = () => {
  const lines = instructions("Dockerfile");
  return lines.slice(lines.findLastIndex((line) => line.startsWith("FROM ")));
};

describe("Dockerfile", () => {
  it("builds in more than one stage", () => {
    expect(baseImages("Dockerfile").length).toBeGreaterThan(1);
  });

  it("builds and runs on one version of Node", () => {
    expect(new Set(baseImages("Dockerfile")).size).toBe(1);
    expect(baseImages("Dockerfile")[0]).toMatch(/^node:26\.\d+\.\d+-alpine@/);
  });

  // A tag can be moved to another image later, a digest cannot.
  it.each(["Dockerfile", ".github/tools.Dockerfile", "backup/Dockerfile"])("pins every image in %s", (file) => {
    const images = baseImages(file);

    expect(images).not.toHaveLength(0);
    for (const image of images) {
      // Postgres names its versions with two numbers.
      expect(image).toMatch(/:v?\d+\.\d+(\.\d+)?[\w.-]*@sha256:[0-9a-f]{64}$/);
    }
  });

  // As in backup/Dockerfile: Alpine fixed busybox (CVE-2026-124747) before
  // Docker Hub rebuilt the Node image, and the scan in CI fails on it.
  it("takes busybox with its fixes from Alpine", () => {
    expect(argumentsOf(finalStage(), "RUN").join("\n")).toContain(
      "apk upgrade --no-cache busybox busybox-binsh ssl_client",
    );
  });

  it("runs as an ordinary user", () => {
    const user = argumentsOf(finalStage(), "USER").at(-1);

    expect(user).toMatch(/^[1-9]\d*:[1-9]\d*$/);
  });

  // Build arguments and ENV lines stay readable in the layers of an image.
  it("bakes no setting into a layer", () => {
    const lines = instructions("Dockerfile");

    expect(argumentsOf(lines, "ARG")).toEqual([]);
    expect(argumentsOf(lines, "ENV")).toEqual(["NODE_ENV=production"]);
  });

  it("carries the server, the rules it shares with the browser, and the built web app", () => {
    const copies = argumentsOf(finalStage(), "COPY");

    expect(copies).toContain("apps/server/src apps/server/src");
    expect(copies).toContain("packages/core/src packages/core/src");
    expect(copies).toContain("--from=web /app/apps/web/dist apps/web/dist");
    // The license of the fonts goes along, but outside the folder the server serves.
    expect(copies).toContain("apps/web/src/assets/fonts/OFL.txt apps/web/dist/OFL.txt");
  });

  it("copies named paths, never the whole folder", () => {
    for (const copy of argumentsOf(instructions("Dockerfile"), "COPY")) {
      const sources = copy.split(/\s+/).filter((part) => !part.startsWith("--"));

      expect(sources.slice(0, -1), copy).not.toContain(".");
      expect(sources.slice(0, -1), copy).not.toContain("./");
    }
  });
});

describe("backup/Dockerfile", () => {
  const lines = () => instructions("backup/Dockerfile");
  const final = () => lines().slice(lines().findLastIndex((line) => line.startsWith("FROM ")));

  // pg_dump must be at least as new as the server: Postgres 18, as in the
  // databases that Coolify runs.
  it("starts from Postgres 18 on Alpine", () => {
    expect(baseImages("backup/Dockerfile").at(-1)).toMatch(/^postgres:18\.\d+-alpine[\d.]*@sha256:/);
  });

  it("takes rclone from its own image", () => {
    expect(baseImages("backup/Dockerfile")).toContainEqual(expect.stringMatching(/^rclone\/rclone:/));
    expect(argumentsOf(final(), "COPY")).toContainEqual(
      expect.stringMatching(/^--from=rclone \/usr\/local\/bin\/rclone /),
    );
  });

  it("puts turfer-backup in the PATH, owned by root", () => {
    expect(argumentsOf(final(), "COPY")).toContain("--chmod=0755 turfer-backup /usr/local/bin/turfer-backup");
  });

  it("runs as an ordinary user", () => {
    expect(argumentsOf(final(), "USER").at(-1)).toMatch(/^[1-9]\d*:[1-9]\d*$/);
  });

  // The Postgres image would start a database server and run its setup.
  it("only waits, until the scheduled task starts turfer-backup", () => {
    expect(argumentsOf(final(), "ENTRYPOINT")).toEqual(["[]"]);
    expect(argumentsOf(final(), "CMD")).toEqual(['["sleep", "infinity"]']);
  });

  it("bakes no setting into a layer", () => {
    expect(argumentsOf(lines(), "ARG")).toEqual([]);
    expect(argumentsOf(lines(), "ENV")).toEqual([]);
  });
  // Alpine fixes busybox (CVE-2026-124747) before Docker Hub rebuilds the
  // Postgres image, and the scan in CI fails on it. The upgrade changes
  // nothing once the base image has the fix.
  it("takes busybox with its fixes from Alpine", () => {
    expect(argumentsOf(final(), "RUN").join("\n")).toContain(
      "apk upgrade --no-cache busybox busybox-binsh ssl_client",
    );
  });
});
