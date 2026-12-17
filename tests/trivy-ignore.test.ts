import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// The image scan in CI may skip a known finding only with a reason, for one
// program, and only for a short while.
interface Entry {
  id?: string;
  paths?: string[];
  statement?: string;
  expired_at?: string;
}

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const ignoreFile = ".github/trivy-ignore-backup.yaml";
const ignores = () => parse(read(ignoreFile)) as Record<string, Entry[]>;

const rcloneVersion = () => /^FROM rclone\/rclone:([\d.]+)@/m.exec(read("backup/Dockerfile"))?.[1];

const days = 24 * 60 * 60 * 1000;

describe("the findings that the scan of the backup image skips", () => {
  it("are vulnerabilities only, never secrets or settings", () => {
    expect(Object.keys(ignores())).toEqual(["vulnerabilities"]);
  });

  it.each(ignores()["vulnerabilities"] ?? [])("name $id, one program, a reason and a near end", (entry) => {
    expect(entry.id).toMatch(/^CVE-\d{4}-\d+$/);
    expect(entry.paths).toEqual(["usr/local/bin/rclone"]);
    expect(entry.statement?.length).toBeGreaterThan(40);
    expect(entry.expired_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The end comes soon, so that someone has to look again.
    expect(Date.parse(entry.expired_at ?? "") - Date.now()).toBeLessThan(92 * days);
  });

  // A new rclone in backup/Dockerfile fails this test, so that whoever
  // updates it checks whether the findings are gone.
  it("hold only for the rclone that backup/Dockerfile uses", () => {
    expect(rcloneVersion()).toBeDefined();
    for (const entry of ignores()["vulnerabilities"] ?? []) {
      expect(entry.statement).toContain(`rclone ${rcloneVersion() ?? ""}`);
    }
  });
});
