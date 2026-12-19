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
