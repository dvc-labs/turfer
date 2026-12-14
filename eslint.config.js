import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

// Turfer builds its pages with DOM methods and textContent. Anything that parses
// a string as HTML is a way in for cross-site scripting.
const sinks = "/^(innerHTML|outerHTML|insertAdjacentHTML)$/";
const message = "Do not turn strings into HTML. Use textContent and DOM methods instead.";

export default defineConfig(
  globalIgnores(["**/dist/**", "**/coverage/**", "reference/**"]),
  // A comment must not be able to switch a rule off.
  { linterOptions: { noInlineConfig: true } },
  js.configs.recommended,
  {
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Identifier[name=${sinks}]`, message },
        { selector: `Literal[value=${sinks}]`, message },
        { selector: `TemplateElement[value.cooked=${sinks}]`, message },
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
