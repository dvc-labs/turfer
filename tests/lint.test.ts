import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

// Type information is switched off so that code can be linted without a file
// on disk. Every other rule comes from the real eslint.config.js.
const eslint = new ESLint({
  cwd: root,
  overrideConfig: [tseslint.configs.disableTypeChecked],
});

async function brokenRules(code: string, filePath = "apps/web/src/probe.ts") {
  const [result] = await eslint.lintText(code, { filePath });
  return result?.messages.map((message) => message.ruleId);
}

describe("lint: HTML injection sinks", () => {
  it.each([
    ["writing innerHTML", "document.body.innerHTML = location.hash;"],
    ["reading innerHTML", "export const html = document.body.innerHTML;"],
    ["bracket access", 'document.body["innerHTML"] = location.hash;'],
    ["a template key", "document.body[`innerHTML`] = location.hash;"],
    ["destructuring", "export const { innerHTML } = document.body;"],
    ["Object.assign", "Object.assign(document.body, { innerHTML: location.hash });"],
    ["replacing outerHTML", "document.body.outerHTML = location.hash;"],
    ["calling insertAdjacentHTML", 'document.body.insertAdjacentHTML("beforeend", location.hash);'],
    ["calling setHTMLUnsafe", "document.body.setHTMLUnsafe(location.hash);"],
    ["calling parseHTMLUnsafe", "export const page = Document.parseHTMLUnsafe(location.hash);"],
    ["calling createContextualFragment", "new Range().createContextualFragment(location.hash);"],
    ["calling document.write", "document.write(location.hash);"],
    ["calling document.writeln", "document.writeln(location.hash);"],
    ["write on window.document", "window.document.write(location.hash);"],
    ["write with bracket access", 'document["write"](location.hash);'],
    ["taking write off the document", "export const { write } = document;"],
    ["setting srcdoc", 'document.createElement("iframe").srcdoc = location.hash;'],
    ["srcdoc with bracket access", 'document.createElement("iframe")["srcdoc"] = location.hash;'],
    ["srcdoc as an attribute", 'document.createElement("iframe").setAttribute("srcdoc", location.hash);'],
  ])("rejects %s", async (_name, code) => {
    expect(await brokenRules(code)).toContain("no-restricted-syntax");
  });

  it("accepts a write that has nothing to do with a page", async () => {
    expect(await brokenRules('process.stdout.write("done");', "apps/server/src/probe.ts")).toEqual(
      [],
    );
  });

  it("rejects it in plain JavaScript too", async () => {
    const code = "document.body.innerHTML = location.hash;";

    expect(await brokenRules(code, "apps/server/src/probe.js")).toContain("no-restricted-syntax");
  });

  it("cannot be switched off with a comment", async () => {
    const code = [
      "/* eslint-disable */",
      "// eslint-disable-next-line no-restricted-syntax",
      "document.body.innerHTML = location.hash;",
    ].join("\n");

    expect(await brokenRules(code)).toContain("no-restricted-syntax");
  });

  it("accepts textContent", async () => {
    expect(await brokenRules("document.body.textContent = location.hash;")).toEqual([]);
  });

  it("skips local reference material", async () => {
    expect(await eslint.isPathIgnored("reference/probe.js")).toBe(true);
  });
});

// A test that is skipped passes without proving anything, and the IDOR
// coverage would count its suite.
describe("lint: tests that do not run", () => {
  it.each([
    ["describe.skip", 'describe.skip("x", () => {});'],
    ["it.skip", 'it.skip("x", () => {});'],
    ["it.todo", 'it.todo("x");'],
    ["it.only", 'it.only("x", () => {});'],
    ["it.skipIf", 'it.skipIf(true)("x", () => {});'],
    ["it.runIf", 'it.runIf(false)("x", () => {});'],
    ["bracket access", 'describe["skip"]("x", () => {});'],
    ["test.fixme in Playwright", 'test.fixme("x", () => {});'],
  ])("rejects %s", async (_name, code) => {
    expect(await brokenRules(code, "tests/probe.test.ts")).toContain("no-restricted-properties");
    expect(await brokenRules(code, "e2e/probe.spec.ts")).toContain("no-restricted-properties");
  });

  it("accepts a test that runs", async () => {
    expect(await brokenRules('it("x", () => {});', "tests/probe.test.ts")).toEqual([]);
  });
});

describe("lint: the environment", () => {
  const read = "export const port = process.env.PORT;";

  it.each([
    ["reading a variable", read, "no-restricted-properties"],
    ["bracket access", 'export const all = process["env"];', "no-restricted-properties"],
    ["destructuring", "export const { env } = process;", "no-restricted-properties"],
    ["importing it", 'export { env } from "node:process";', "no-restricted-imports"],
  ])("rejects %s outside the configuration module", async (_name, code, rule) => {
    expect(await brokenRules(code, "apps/server/src/probe.ts")).toContain(rule);
  });

  it("rejects it in a shared package too", async () => {
    expect(await brokenRules(read, "packages/core/src/probe.ts")).toContain(
      "no-restricted-properties",
    );
  });

  it("allows it in the configuration module", async () => {
    expect(await brokenRules(read, "apps/server/src/config.ts")).toEqual([]);
  });
});
