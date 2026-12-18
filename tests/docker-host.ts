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

// The --file arguments for Compose: compose.yaml, and on Linux an extra file
// in the folder `work` that puts the named services on the host's network.
export function composeFiles(work: string, services: string[]) {
  if (desktop) {
    return ["--file", "compose.yaml"];
  }
  const override = join(work, "host-network.yaml");
  const lines = services.map((service) => `  ${service}:\n    network_mode: host\n`);
  writeFileSync(override, `services:\n${lines.join("")}`);
  return ["--file", "compose.yaml", "--file", override];
}
