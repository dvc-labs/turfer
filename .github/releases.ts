// The weekly look for security releases of Node and Postgres, run by the
// workflow releases. The image scan sees neither the runtime of Node in the
// app image nor pg_dump in the backup image, and Dependabot waits a week
// before it proposes a new image. This fails the run, which mails the owner
// of the repository, as soon as a fix is out that the images lack.
//
// The addresses of the two release lists come from secrets of the
// repository: no address of an external service is written into the code,
// and none shows in the public log of a run.
import { readFileSync } from "node:fs";

type Read = (file: string) => string;

// One version of Node for every stage of the app image.
export function pinnedNode(dockerfile: string): string {
  const versions = new Set([...dockerfile.matchAll(/^FROM node:(\d+\.\d+\.\d+)-/gm)].map((match) => match[1]));
  const [version] = versions;
  if (versions.size !== 1 || version === undefined) throw new Error("The Dockerfile must name one version of Node.");
  return version;
}

// Every Postgres in a file: the image of the backup service, and the local
// and test databases (CI runs the tests on the same image).
export function pinnedPostgres(text: string): string[] {
  return [...text.matchAll(/postgres:(\d+\.\d+)-/g)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
}

// Dependabot updates the backup image and compose.dev.yml in pull requests
// of their own, so for a while they may name different versions, even of
// another major version. Each is looked at on its own: a fix is missing as
// long as one image lacks it.
export function versionsInRepository(read: Read) {
  const node = pinnedNode(read("Dockerfile"));
  const postgres = [...new Set([...pinnedPostgres(read("backup/Dockerfile")), ...pinnedPostgres(read("compose.dev.yml"))])].sort((a, b) =>
    isNewer(a, b) ? 1 : isNewer(b, a) ? -1 : 0,
  );
  if (postgres.length === 0) throw new Error("The images must name a version of Postgres.");
  return { node, postgres };
}

const numbers = (version: string) => version.split(".").map(Number);

function isNewer(candidate: string, than: string): boolean {
  const [a, b] = [numbers(candidate), numbers(than)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

function unreadable(): never {
  throw new Error("The release list does not have the expected shape.");
}

// Node marks its security releases. Only the same major version counts: a
// new major version is a step of its own.
export function newerNodeSecurityReleases(list: unknown, current: string): string[] {
  if (!Array.isArray(list) || list.length === 0) unreadable();
  const major = numbers(current)[0];
  return list
    .map((release: unknown) => {
      if (typeof release !== "object" || release === null || !("version" in release) || !("security" in release)) unreadable();
      const { version, security } = release;
      if (typeof version !== "string" || typeof security !== "boolean" || !/^v\d+\.\d+\.\d+/.test(version)) unreadable();
      return { version: version.slice(1), security };
    })
    // A test version such as 27.0.0-alpha.0 is no release to run.
    .filter(({ version }) => /^\d+\.\d+\.\d+$/.test(version))
    .filter(({ version, security }) => security && numbers(version)[0] === major && isNewer(version, current))
    .map(({ version }) => version);
}

// Postgres does not mark them: nearly every minor release fixes a security
// flaw, so each newer one counts.
export function newerPostgresReleases(list: unknown, current: string): string[] {
  if (!Array.isArray(list)) unreadable();
  const major = current.split(".")[0];
  const line: unknown = list.find((release: unknown) => typeof release === "object" && release !== null && "major" in release && release.major === major);
  if (typeof line !== "object" || line === null || !("latestMinor" in line) || typeof line.latestMinor !== "string") unreadable();
  // A minor version that is no number would compare as nothing newer.
  if (!/^\d+$/.test(line.latestMinor)) unreadable();
  const latest = `${String(major)}.${line.latestMinor}`;
  return isNewer(latest, current) ? [latest] : [];
}

// What the images lack, from the two lists. A list of another shape fails
// with the name of its secret, so that the owner knows which one to look at.
export function newerReleases(versions: { node: string; postgres: readonly string[] }, lists: { node: unknown; postgres: unknown }) {
  const named = <T>(variable: string, read: () => T): T => {
    try {
      return read();
    } catch {
      throw new Error(`${variable} does not have the expected shape.`);
    }
  };
  return {
    node: named("NODE_RELEASES_URL", () => newerNodeSecurityReleases(lists.node, versions.node)),
    postgres: named("POSTGRES_RELEASES_URL", () => [...new Set(versions.postgres.flatMap((version) => newerPostgresReleases(lists.postgres, version)))]),
  };
}

// The run log of a public repository is public, and the address is a
// secret: a failure names the variable, never the address, and keeps no
// cause, whose message would name the host.
export async function listAt(variable: string, environment: Record<string, string | undefined> = process.env, get: typeof fetch = fetch): Promise<unknown> {
  const address = environment[variable];
  if (!address) throw new Error(`${variable} is not set: add it under the secrets of the repository.`);
  let response: Response;
  try {
    response = await get(address, { headers: { "user-agent": "turferdvc", accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new Error(`${variable} could not be read.`);
  }
  if (!response.ok) throw new Error(`${variable} answered ${String(response.status)}.`);
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new Error(`${variable} could not be read.`);
  }
}

// Node and Postgres apart: a list that fails stops neither the other look
// nor what it found from reaching the log. Each failure names its secret
// only. The run fails when anything is newer, or a list could not be read.
export async function report(versions: { node: string; postgres: readonly string[] }, read: (variable: string) => Promise<unknown>) {
  const lines: string[] = [];
  let failed = false;
  let newerFound = false;
  const look = async (variable: string, describe: (list: unknown) => { line: string; newer: boolean }) => {
    try {
      const { line, newer } = describe(await read(variable));
      lines.push(line);
      if (newer) newerFound = failed = true;
    } catch (error) {
      lines.push(error instanceof Error ? error.message : `${variable} could not be read.`);
      failed = true;
    }
  };
  await look("NODE_RELEASES_URL", (list) => {
    const { node } = newerReleases({ node: versions.node, postgres: [] }, { node: list, postgres: [] });
    return { line: `Node in the images: ${versions.node}. Newer security releases: ${node.join(", ") || "none"}.`, newer: node.length > 0 };
  });
  await look("POSTGRES_RELEASES_URL", (list) => {
    const { postgres } = newerReleases({ node: "0.0.0", postgres: versions.postgres }, { node: [{ version: "v0.0.0", security: false }], postgres: list });
    return {
      line: `Postgres in the images: ${versions.postgres.join(", ")}. Newer releases: ${postgres.join(", ") || "none"}.`,
      newer: postgres.length > 0,
    };
  });
  if (newerFound) lines.push("Update the images (Dependabot may have a pull request open already) and roll out; for Postgres also the databases in Coolify.");
  return { lines, failed };
}

async function main() {
  const { lines, failed } = await report(versionsInRepository((file) => readFileSync(file, "utf8")), (variable) => listAt(variable));
  for (const line of lines) console.log(line);
  if (failed) process.exitCode = 1;
}

// Only the message: an error of fetch carries the host in its cause.
if (import.meta.main) {
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The look for releases failed.");
    process.exitCode = 1;
  });
}
