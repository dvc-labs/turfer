import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linesWithExternalUrls, scanRepository } from "./external-urls.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

// The check reads this file too, so every address it has to catch is put
// together at runtime.
const at = (address: string, scheme = "https") => [scheme, address].join("://");
const outside = at("api.probe.internal/v1");

describe("fixed external addresses", () => {
  it.each([
    ["a web address", outside],
    ["a plain web address", at("probe.internal", "http")],
    ["a mail server", at("mail.probe.internal:465", "smtps")],
    ["a database", at("turfer:pw@db.probe.internal/turfer", "postgres")],
    ["a socket", at("live.probe.internal", "wss")],
    ["an address without a scheme", `<script src="${"/"}/cdn.probe.internal/a.js">`],
    ["a host that starts like localhost", at("localhost.probe.internal")],
    ["a user name that looks like localhost", at("localhost@probe.internal")],
    ["a host that starts like a test domain", at("example.com.probe.internal")],
    ["a public IP address", at("192.0.2.10", "http")],
    ["a public IPv6 address", at("[2001:db8::1]/", "http")],
    ["a host with a placeholder in it", at("${region}.probe.internal")],
    ["a host that starts like a namespace", at("www.w3.org.probe.internal/2000/svg", "http")],
    ["another page on a namespace host", at("www.w3.org/TR/SVG2/", "http")],
    // Node reads each of these as another host than the letters show.
    ["a public IP address written in hex", at("0x08080808")],
    ["the same in a database address", at("0x08080808/turfer", "postgres")],
    ["the same without a scheme", `<img src="${"/"}/0x08080808/a.png">`],
    ["a public IP address written as one number", `<img src="${"/"}/134744072/a.png">`],
    ["a host with encoded letters", at("%70robe.internal")],
    ["a host with a full-width dot", at("probe。internal")],
  ])("catches %s", (_name, text) => {
    expect(linesWithExternalUrls(`first line\n${text}\n`)).toEqual([2]);
  });

  it.each([
    "http://127.0.0.1:8080",
    "http://localhost:5173/app",
    "http://[::1]:8080/",
    "http://mailpit:8025",
    "https://turfer.example/path",
    "See https://example.com.",
    "(https://docs.example.org)",
    "postgres://turfer:pw@127.0.0.1:5432/turfer",
    "file:///tmp/probe",
    "http://${host}:8080",
    "http://0x7f000001:8080",
    "http://[0:0:0:0:0:0:0:1]/",
    'format("http://%s:%d", host, port)',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    '{ "@context": "https://schema.org" }',
    'expect(text).not.toContain("://");',
    "// a comment, not an address",
  ])("accepts %s", (text) => {
    expect(linesWithExternalUrls(text)).toEqual([]);
  });
});

describe("scanning a repository", () => {
  let repo: string;

  const write = (file: string, content: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), content);
  };

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "turfer-urls-"));
    execFileSync("git", ["init", "--quiet"], { cwd: repo });
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it("says where an address is, without repeating it", () => {
    write("src/probe.ts", `// probe\nexport const base = "${outside}";\n`);

    expect(scanRepository(repo)).toEqual(["src/probe.ts:2"]);
  });

  it("never opens an ignored file, such as .env", () => {
    write(".gitignore", ".env\n");
    write(".env", `APP_URL=${outside}\n`);

    expect(scanRepository(repo)).toEqual([]);
  });

  it("skips the generated lockfile and the license text", () => {
    write("package-lock.json", outside);
    write("LICENSE", outside);

    expect(scanRepository(repo)).toEqual([]);
  });

  it("finds none in this repository", () => {
    expect(scanRepository(root)).toEqual([]);
  });
});
