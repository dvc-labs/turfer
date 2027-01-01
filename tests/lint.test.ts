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

// srcdoc as an attribute in markup written as text, put together at runtime:
// lint reads this file too.
const attribute = ["src", "doc"].join("");
const inMarkup = [
  ["srcdoc in markup written as a template", `export const page = \`<iframe title="x" ${attribute}="\${location.hash}"></iframe>\`;`],
  ["srcdoc in a template, after a value", `const title = "x";\nexport const page = \`<iframe title="\${title}" ${attribute}="\${location.hash}"></iframe>\`;`],
  ["srcdoc in a string of markup", `export const page = "<iframe ${attribute}=x></iframe>";`],
  ["srcdoc right before a value put in", `const title = "x";\nexport const page = \`<iframe title="\${title}" ${attribute}=\${location.hash}></iframe>\`;`],
] as const;

describe("lint: HTML injection sinks", () => {
  // The attribute srcdoc in markup written as text, also amid other text (the
  // catalogue of the mails wrote one, and lint did not see it).
  it.each(inMarkup)("rejects %s, in the web app and in the server", async (_name, code) => {
    expect(await brokenRules(code)).toContain("no-restricted-syntax");
    expect(await brokenRules(code, "apps/server/src/probe.ts")).toContain("no-restricted-syntax");
  });

  it.each([
    ["text that only names it", `export const said = "The attribute ${attribute} is refused.";`],
    ["a title that holds the word", `export const page = '<iframe title="${attribute} documentation"></iframe>';`],
    ["a longer attribute that ends in it", `export const page = '<iframe data-${attribute}="x"></iframe>';`],
  ])("leaves %s alone", async (_name, code) => {
    expect(await brokenRules(code)).toEqual([]);
  });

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

  // As a way to show text it is safe; only a block writes in an element.
  it("accepts textContent", async () => {
    expect(await brokenRules("document.body.textContent = location.hash;", "apps/web/src/components/probe.ts")).toEqual([]);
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

// The synchronous Argon2 hashes on the thread that answers every request
// (step 4.1): the server takes the asynchronous one, through passwords.ts.
describe("lint: hashing a password", () => {
  it.each([
    ["importing it", 'import { argon2Sync } from "node:crypto";\nexport const hash = argon2Sync;'],
    ["calling it on the module", 'import * as crypto from "node:crypto";\nexport const hash = crypto.argon2Sync;'],
    ["bracket access", 'import * as crypto from "node:crypto";\nexport const hash = crypto["argon2Sync"];'],
    ["a template key", 'import * as crypto from "node:crypto";\nexport const hash = crypto[`argon2Sync`];'],
  ])("rejects the synchronous Argon2 by %s in the server", async (_name, code) => {
    expect(await brokenRules(code, "apps/server/src/probe.ts")).toContain("no-restricted-syntax");
  });

  it("allows the asynchronous one", async () => {
    expect(await brokenRules('import { argon2 } from "node:crypto";\nexport const hash = argon2;', "apps/server/src/probe.ts")).toEqual([]);
  });

  it("still refuses HTML in the server", async () => {
    expect(await brokenRules("document.body.innerHTML = location.hash;", "apps/server/src/probe.ts")).toContain("no-restricted-syntax");
  });
});

// The mail service is spoken to with TLS from the start and the
// certificate checked, as Node checks it (step 4.1, mail module): no option
// in the server may switch that off or fall back to plain text.
describe("lint: TLS to another service", () => {
  it.each([
    ["not checking the certificate", "export const options = { tls: { rejectUnauthorized: false } };"],
    ["not checking it, with a quoted key", 'export const options = { tls: { "rejectUnauthorized": false } };'],
    ["ignoring STARTTLS", "export const options = { ignoreTLS: true };"],
    ["going on in plain text when STARTTLS fails", "export const options = { opportunisticTLS: true };"],
    // In any spelling that names it, not only as a plain key (CodeRabbit on
    // turfer#117).
    ["not checking it, through bracket access", 'export const tls: Record<string, boolean> = {};\ntls["rejectUnauthorized"] = false;'],
    ["ignoring STARTTLS, through bracket access", 'export const options: Record<string, boolean> = {};\noptions["ignoreTLS"] = true;'],
    ["ignoring STARTTLS, with a template key", "export const options = { [`ignoreTLS`]: true };"],
    ["going on in plain text, the name kept in a constant", 'const name = "opportunisticTLS";\nexport const options = { [name]: true };'],
    // The name on the certificate, an old version of TLS, the lowest level
    // of OpenSSL, and the same settings in the address of a mail service
    // (the second external review of turfer#117).
    ["not checking the name on the certificate", "export const options = { tls: { checkServerIdentity: () => undefined } };"],
    ["not checking the name, through bracket access", 'export const tls: Record<string, unknown> = {};\ntls["checkServerIdentity"] = () => undefined;'],
    ["an old version of TLS, by the legacy setting", 'export const options = { tls: { secureProtocol: "TLSv1_method" } };'],
    ["the lowest level of OpenSSL", 'export const options = { tls: { ciphers: "DEFAULT:@SECLEVEL=0" } };'],
    ["not checking it, in the address of the mail service", 'export const url = "smtps://smtp.mail.example:465/?tls.rejectUnauthorized=false";'],
    ["ignoring STARTTLS, in a template address", "const host = 'smtp.mail.example';\nexport const url = `smtp://${host}:587/?ignoreTLS=true`;"],
  ])("rejects %s in the server", async (_name, code) => {
    expect(await brokenRules(code, "apps/server/src/probe.ts")).toContain("no-restricted-syntax");
  });

  it.each([
    ["a stronger minimum of TLS", 'export const options = { tls: { minVersion: "TLSv1.3" } };'],
    ["a name that only looks alike", "export const maxVersion = 2_147_483_647;"],
    ["a sentence that names the setting", 'export const said = "Keep rejectUnauthorized as Node sets it";'],
  ])("leaves %s alone", async (_name, code) => {
    expect(await brokenRules(code, "apps/server/src/probe.ts")).toEqual([]);
  });

  it("allows TLS from the start with Node's own checks", async () => {
    expect(await brokenRules("export const options = { host: 'smtp.mail.example', port: 465, secure: true };", "apps/server/src/probe.ts")).toEqual([]);
  });

  it("still refuses the synchronous Argon2 and HTML in the server", async () => {
    expect(await brokenRules('import { argon2Sync } from "node:crypto";\nexport const hash = argon2Sync;', "apps/server/src/probe.ts")).toContain("no-restricted-syntax");
    expect(await brokenRules("document.body.innerHTML = location.hash;", "apps/server/src/probe.ts")).toContain("no-restricted-syntax");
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
    // The browser's own dialogs look like no part of Turfer and stop the page.
    ["an alert of the browser", 'alert("Opgeslagen");', "no-restricted-syntax"],
    ["a question of the browser", 'export const sure = window.confirm("Wissen?");', "no-restricted-syntax"],
    ["a prompt of the browser", 'export const name = globalThis.prompt("Naam?");', "no-restricted-syntax"],
    ["a dialog of the browser through bracket access", 'window["alert"]("Opgeslagen");', "no-restricted-syntax"],
    // Elements the browser makes from a string or by itself, past the helper.
    ["a page parsed from text", 'export const page = new DOMParser().parseFromString(location.hash, "text/html");', "no-restricted-syntax"],
    ["an image made by the browser", "export const picture = new Image();", "no-restricted-syntax"],
    ["an option made by the browser", 'export const choice = new Option("34");', "no-restricted-syntax"],
    ["a sound made by the browser", "export const sound = new Audio();", "no-restricted-syntax"],
    // What a block shows and how it works is the block's: a screen does not
    // hide it, rename it, change its kind or write in it.
    ["hiding an element", "document.body.hidden = true;", "no-restricted-syntax"],
    ["an id of its own", 'document.body.id = "mine";', "no-restricted-syntax"],
    ["another kind of button", 'document.body.querySelector("button").type = "submit";', "no-restricted-syntax"],
    ["writing in a field", 'document.querySelector("input").value = "07:42";', "no-restricted-syntax"],
    ["writing in a field through bracket access", 'document.querySelector("input")["value"] = "07:42";', "no-restricted-syntax"],
    ["writing in an element", 'document.body.textContent = "3,1 km";', "no-restricted-syntax"],
    ["writing in an element as text", 'document.body.innerText = "3,1 km";', "no-restricted-syntax"],
  ])("rejects %s in a screen", async (_name, code, rule) => {
    for (const screen of screens) {
      expect(await brokenRules(code, screen), screen).toContain(rule);
    }
  });

  // A screen in another kind of TypeScript file is still a screen.
  it.each(["apps/web/src/stats.mts", "apps/web/src/stats.cts", "apps/web/src/stats.tsx"])("checks %s as a screen", async (file) => {
    expect(await brokenRules('import { el } from "./dom.ts";\nexport const save = el("button");', file)).toContain("no-restricted-imports");
    expect(await brokenRules("document.body.innerHTML = location.hash;", file)).toContain("no-restricted-syntax");
    expect(await brokenRules('alert("Opgeslagen");', file)).toContain("no-restricted-syntax");
  });

  it("checks a block in another kind of TypeScript file", async () => {
    expect(await brokenRules('export const ask = document.createElement("dialog");', "apps/web/src/components/probe.mts")).toContain("no-restricted-syntax");
  });

  it("lets a screen read a field, name the page and use ids of its data", async () => {
    const code = [
      'import { field } from "./components/field.ts";',
      'const departure = field({ label: "Vertrek", name: "departure" });',
      "export const typed = departure.input.value;",
      'export const ride = { id: "a", type: "bus" };',
      "export const same = ride.id === typed && ride.type === typed;",
      'document.title = "Ritten";',
      'departure.setValue("07:42");',
    ].join("\n");

    expect(await brokenRules(code, "apps/web/src/rides.ts")).toEqual([]);
  });

  it("lets a block write in its own elements", async () => {
    const code = [
      'import { el } from "../dom.ts";',
      'export const said = el("p", { class: "hint" });',
      'said.textContent = "3,1 km";',
      'said.hidden = false;',
    ].join("\n");

    expect(await brokenRules(code, block)).toEqual([]);
  });

  it("rejects a page parsed from text in a block too", async () => {
    expect(await brokenRules('export const page = new DOMParser().parseFromString(location.hash, "text/html");', block)).toContain("no-restricted-syntax");
    expect(await brokenRules("export const picture = new Image();", block)).toContain("no-restricted-syntax");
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

// What an answer means comes from one table, outcomeOf in
// apps/web/src/outcome.ts, by the code of the API (api/client.md, part 11):
// never from an HTTP status, and never from a list of its own of the codes
// for no answer, an answer that is none of the API, or a newer build. Each
// screen that decided that by itself did it slightly differently, and two
// screens said different things about the same answer (step 3.9b).
describe("lint: what an answer means", () => {
  const places = ["apps/web/src/rides.ts", "apps/web/src/components/probe.ts", "apps/web/gallery/gallery.ts", "apps/web/src/boot.ts", "apps/web/src/stats.tsx"];

  it.each([
    ["a status under 500", "export const sure = (response: Response) => response.status < 500;"],
    ["the status of a conflict", "export const conflict = (response: Response) => response.status === 409;"],
    ["a status through bracket access", 'export const sure = (response: Response) => response["status"] >= 500;'],
    ["a status taken out first", "export const kept = ({ status }: Response) => status === 200;"],
    ["a switch on the status", "export function said(response: Response) {\n  switch (response.status) {\n    case 401:\n      return 1;\n    default:\n      return 0;\n  }\n}"],
    ["a code for no answer", 'export const unsure = (code: string) => code === "unreachable";'],
    ["a fault of the server as no answer", 'export const unsure = (code: string) => "internal_error" === code;'],
    ["a newer build", 'export const newer = (code: string) => code !== "outdated";'],
    ["a case of its own", 'export function said(code: string) {\n  switch (code) {\n    case "unreachable":\n      return 1;\n    default:\n      return 0;\n  }\n}'],
    ["a list of its own", 'export const unsure = (code: string) => ["unreachable", "internal_error"].includes(code);'],
  ])("refuses %s", async (_name, code) => {
    for (const place of places) {
      expect(await brokenRules(code, place), place).toContain("no-restricted-syntax");
    }
  });

  it.each([
    ["what the table says", 'import { outcomeOf } from "./outcome.ts";\nimport { failureOf } from "./api.ts";\nexport const newer = (error: unknown) => outcomeOf(failureOf(error)) === "updated";'],
    ["words of a screen for an answer", 'export const key = (code: string) => (code === "version_conflict" ? "rides.conflict" : "rides.unreachable");'],
    ["the words of a newer build", 'import { t } from "./t.ts";\nexport const said = t("app.outdated");'],
    ["whether an answer is a success", "export const fine = (response: Response) => response.ok;"],
    ["a code the client makes", 'import { ApiFailure } from "./api.ts";\nexport const lost = () => new ApiFailure("unreachable");'],
  ])("accepts %s", async (_name, code) => {
    expect(await brokenRules(code, "apps/web/src/rides.ts")).toEqual([]);
  });

  // The table itself, and the client that reads the HTTP of an answer and
  // makes the codes, hold to the same rule: they name the codes, and
  // compare none.
  it.each(["apps/web/src/outcome.ts", "apps/web/src/api.ts"])("holds for %s too", async (file) => {
    expect(await brokenRules('export const unsure = (code: string) => code === "unreachable";', file)).toContain("no-restricted-syntax");
  });
});
