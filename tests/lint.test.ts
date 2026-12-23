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

// A screen is built from the shared blocks in apps/web/src/components, so the
// same thing looks and works the same on every screen. Only a block makes an
// element; a screen that makes its own button, field, list or dialog, or
// restyles a block, fails here.
describe("lint: screens build with the shared blocks", () => {
  const screens = ["apps/web/src/rides.ts", "apps/web/src/screens/rides.ts", "apps/web/gallery/gallery.ts"];
  const block = "apps/web/src/components/probe.ts";

  it.each([
    ["a button of its own", 'import { el } from "./dom.ts";\nexport const save = el("button", {}, "Opslaan");', "no-restricted-imports"],
    ["a field of its own", 'import { el } from "../dom.ts";\nexport const name = el("input");', "no-restricted-imports"],
    ["the helper under another name", 'import * as dom from "./dom";\nexport const list = dom.el("select");', "no-restricted-imports"],
    ["the helper loaded later", 'export const dom = await import("./dom.ts");', "no-restricted-syntax"],
    ["a dialog made on the document", 'export const ask = document.createElement("dialog");', "no-restricted-syntax"],
    ["an element made with bracket access", 'export const list = document["createElement"]("select");', "no-restricted-syntax"],
    ["an element in another namespace", 'export const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");', "no-restricted-syntax"],
    ["a copy of an element", "export const copy = document.body.cloneNode(true);", "no-restricted-syntax"],
    ["a size of its own", 'document.body.style.padding = "13px";', "no-restricted-syntax"],
    ["a size through bracket access", 'document.body["style"].padding = "13px";', "no-restricted-syntax"],
    ["a class of its own", 'document.body.className = "mine";', "no-restricted-syntax"],
    ["a class added later", 'document.body.classList.add("mine");', "no-restricted-syntax"],
    ["a class as an attribute", 'document.body.setAttribute("class", "mine");', "no-restricted-syntax"],
    ["a stylesheet of its own", "document.adoptedStyleSheets = [new CSSStyleSheet()];", "no-restricted-syntax"],
    ["a stylesheet it brings along", 'import "./rides.css";', "no-restricted-imports"],
  ])("rejects %s in a screen", async (_name, code, rule) => {
    for (const screen of screens) {
      expect(await brokenRules(code, screen), screen).toContain(rule);
    }
  });

  it("accepts a screen made of blocks", async () => {
    const code = [
      'import { button } from "./components/button.ts";',
      'export const save = button({ label: "Opslaan" });',
      "save.disabled = true;",
    ].join("\n");

    expect(await brokenRules(code, "apps/web/src/rides.ts")).toEqual([]);
  });

  it("lets a block use the helper, a class and a colour that is data", async () => {
    const code = [
      'import { el } from "../dom.ts";',
      'export const badge = el("span", { class: "line-badge" }, "34");',
      'badge.style.setProperty("--line-colour", "#0090D7");',
      'badge.classList.add("line-badge--small");',
    ].join("\n");

    expect(await brokenRules(code, block)).toEqual([]);
  });

  // Even a block makes its elements with the helper, which refuses HTML,
  // listeners as attributes and script links.
  it("rejects an element made without the helper, in a block too", async () => {
    expect(await brokenRules('export const ask = document.createElement("dialog");', block)).toContain("no-restricted-syntax");
  });

  // One module brings in every stylesheet, so no screen can add one.
  it("lets the blocks bring in the stylesheets", async () => {
    expect(await brokenRules('import "../styles/base.css";', "apps/web/src/components/styles.ts")).toEqual([]);
    expect(await brokenRules('import "./styles/base.css";', "apps/web/src/main.ts")).toContain("no-restricted-imports");
  });
});

describe("lint: the specs in a real browser", () => {
  // e2e/test.ts opens WebKit without Temporal, as Safari on the Mac. A spec
  // that took test from Playwright itself would skip that.
  it.each([
    ['import { test } from "@playwright/test";'],
    ['import { expect } from "@playwright/test";'],
  ])("refuses %s in a spec", async (code) => {
    expect(await brokenRules(code, "e2e/probe.spec.ts")).toContain("no-restricted-imports");
  });

  it("takes them from e2e/test.ts, and types from Playwright", async () => {
    const code = 'import type { Page } from "@playwright/test";\nimport { expect, test } from "./test.ts";\nexport type { Page };\nexport { expect, test };';
    expect(await brokenRules(code, "e2e/probe.spec.ts")).not.toContain("no-restricted-imports");
  });
});

// The entries load Temporal where the browser lacks it, and then the app: they
// may load those modules later, and nothing else. A screen may load none.
describe("lint: the entries of the page", () => {
  it.each([
    ["apps/web/src/boot.ts", 'await import("./main.ts");'],
    ["apps/web/gallery/boot.ts", 'await import("./gallery.ts");'],
    ["apps/web/src/temporal.ts", 'await import("./temporal-polyfill.ts");'],
  ])("lets %s load %s", async (file, code) => {
    expect(await brokenRules(code, file)).toEqual([]);
  });

  it.each([
    ["the DOM helper", 'export const dom = await import("./dom.ts");'],
    ["a stylesheet", 'await import("./rides.css");'],
    ["an address made up", "await import(location.hash);"],
  ])("refuses %s in an entry", async (_name, code) => {
    expect(await brokenRules(code, "apps/web/src/boot.ts")).toContain("no-restricted-syntax");
  });

  it("refuses the app loaded later in a screen", async () => {
    expect(await brokenRules('await import("./main.ts");', "apps/web/src/rides.ts")).toContain("no-restricted-syntax");
  });
});
