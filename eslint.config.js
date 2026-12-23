import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

// Turfer builds its pages with DOM methods and textContent. Anything that parses
// a string as HTML is a way in for cross-site scripting.
const sinks =
  "/^(innerHTML|outerHTML|insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|createContextualFragment)$/";
const message = "Do not turn strings into HTML. Use textContent and DOM methods instead.";

// write and writeln parse HTML too, but only on a document are they a risk.
const writes = "/^write(ln)?$/";
const documentWrite = `MemberExpression:matches([object.name='document'], [object.property.name='document']):matches([property.name=${writes}], [property.value=${writes}])`;
const takenOffDocument = `VariableDeclarator[init.name='document'] > ObjectPattern > Property[key.name=${writes}]`;

// srcdoc turns its text into a page, as innerHTML does. Only the DOM helper
// and its test name it: the helper to refuse it.
const htmlAttribute = [
  { selector: "Identifier[name='srcdoc']", message },
  { selector: "Literal[value=/^srcdoc$/i]", message },
  { selector: "TemplateElement[value.cooked=/^srcdoc$/i]", message },
];

const htmlSinks = [
  { selector: `Identifier[name=${sinks}]`, message },
  { selector: `Literal[value=${sinks}]`, message },
  { selector: `TemplateElement[value.cooked=${sinks}]`, message },
  { selector: documentWrite, message },
  { selector: takenOffDocument, message },
];

// Only the DOM helper makes an element: it refuses HTML, listeners as
// attributes and script links.
const makers = "/^(createElement|createElementNS|cloneNode|importNode)$/";
const makerMessage = "Make elements with el() from dom.ts, inside a shared block.";
const elementMakers = [
  { selector: `Identifier[name=${makers}]`, message: makerMessage },
  { selector: `Literal[value=${makers}]`, message: makerMessage },
  { selector: `TemplateElement[value.cooked=${makers}]`, message: makerMessage },
];

// A screen is built from the shared blocks in apps/web/src/components. It
// makes no element of its own and gives no block another look: what is
// missing becomes a new block in the shared set, with tests.
const looks = "/^(style|className|classList|setAttribute|setAttributeNS|toggleAttribute|adoptedStyleSheets|attachShadow)$/";
const blockMessage = "Build a screen from the shared blocks in apps/web/src/components. Add a block there if one is missing.";
const ownLook = [
  { selector: `Identifier[name=${looks}]`, message: blockMessage },
  { selector: `Literal[value=${looks}]`, message: blockMessage },
  { selector: `TemplateElement[value.cooked=${looks}]`, message: blockMessage },
  { selector: "ImportExpression", message: blockMessage },
];
// The entries of the page and the catalogue load Temporal where the browser
// lacks it before the app, so they may load exactly these modules later, and
// nothing else: never the DOM helper or a stylesheet.
const entries = ["apps/web/src/boot.ts", "apps/web/src/temporal.ts", "apps/web/gallery/boot.ts"];
const loadedLater = ["./main.ts", "./gallery.ts", "./temporal-polyfill.ts"];
const entryLook = ownLook.map((rule) =>
  rule.selector === "ImportExpression"
    ? { ...rule, selector: `ImportExpression${loadedLater.map((name) => `:not([source.value="${name}"])`).join("")}` }
    : rule,
);
const ownElements = {
  patterns: [
    { regex: "(^|/)dom(\\.ts)?$", message: blockMessage },
    { regex: "\\.css$", message: blockMessage },
  ],
};

// Every environment variable is read, and validated, in one place.
const envMessage = "Only the configuration module reads the environment.";
const envImport = { importNames: ["env"], message: envMessage };

export default defineConfig(
  globalIgnores(["**/dist/**", "**/coverage/**", "reference/**"]),
  // A comment must not be able to switch a rule off.
  { linterOptions: { noInlineConfig: true } },
  js.configs.recommended,
  {
    rules: {
      "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute],
    },
  },
  {
    files: ["apps/web/src/dom.ts", "tests/web/dom.test.ts"],
    rules: { "no-restricted-syntax": ["error", ...htmlSinks] },
  },
  {
    files: ["apps/**", "packages/**"],
    ignores: ["apps/server/src/config.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: envMessage },
      ],
      "no-restricted-imports": [
        "error",
        { paths: ["process", "node:process"].map((name) => ({ name, ...envImport })) },
      ],
    },
  },
  {
    files: ["apps/web/**/*.ts"],
    ignores: ["apps/web/src/dom.ts"],
    rules: { "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute, ...elementMakers] },
  },
  {
    files: ["apps/web/**/*.ts"],
    ignores: ["apps/web/src/dom.ts", "apps/web/src/components/**", "apps/web/vite.config.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute, ...elementMakers, ...ownLook],
      "no-restricted-imports": [
        "error",
        { paths: ["process", "node:process"].map((name) => ({ name, ...envImport })), ...ownElements },
      ],
    },
  },
  {
    files: entries,
    rules: {
      "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute, ...elementMakers, ...entryLook],
    },
  },
  {
    // Every spec takes test and expect from e2e/test.ts, which opens WebKit
    // without Temporal, as Safari on the Mac.
    files: ["e2e/**/*.spec.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@playwright/test",
              importNames: ["test", "expect"],
              message: "Take test and expect from ./test.ts.",
            },
          ],
        },
      ],
    },
  },
  {
    // A test that is skipped passes without proving anything.
    files: ["tests/**", "e2e/**"],
    rules: {
      "no-restricted-properties": [
        "error",
        ...["skip", "skipIf", "runIf", "todo", "only", "fixme", "fails"].map((property) => ({
          property,
          message: "Every test runs. Fix the test or remove it.",
        })),
      ],
    },
  },
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
);
