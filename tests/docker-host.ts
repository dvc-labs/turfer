// How a container reaches a service on this machine, such as the test
// Postgres. Docker Desktop reaches the host's loopback interface as
// host.docker.internal. On Linux, as in CI, the containers share the host's
// network instead.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const desktop = spawnSync("docker", ["info", "--format", "{{.OperatingSystem}}"], { encoding: "utf8" })
  .stdout.includes("Docker Desktop");

export const hostName = desktop ? "host.docker.internal" : "127.0.0.1";

// For docker run.
export const hostNetwork = desktop ? [] : ["--network", "host"];

// The same address, as a container sees it.
export function fromContainer(address: string) {
  const url = new URL(address);
  url.hostname = hostName;
  return url.toString();
}

// The --file arguments for Compose: one of the Compose files, and on Linux
// an extra file in the folder `work` that puts its service on the host's
// network. Each file holds one service, as each is a Coolify resource.
export function composeFiles(file: string, work: string, service: string) {
  if (desktop) {
    return ["--file", file];
  }
  const override = join(work, `host-network-${service}.yaml`);
  writeFileSync(override, `services:\n  ${service}:\n    network_mode: host\n`);
  return ["--file", file, "--file", override];
}

// Where a test reaches the app in its container. On the host's network the
// published port does not apply, and the app answers on its own port.
export const appPort = (published: string) => (desktop ? published : "8080");
