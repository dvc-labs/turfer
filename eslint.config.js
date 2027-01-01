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
// and its test name it: the helper to refuse it. Also as an attribute in
// markup written as text, amid other text: the name srcdoc and =, whatever
// follows, a quote, a value put in or nothing (the catalogue of the mails
// wrote one, and lint did not see it). Not a longer name (data-srcdoc), not
// a word in a title, not a property of code (.srcdoc = , which the rules on
// names above refuse as code).
const inMarkup = "/(?<![-\\w.])srcdoc\\s*=/i";
const htmlAttribute = [
  { selector: "Identifier[name='srcdoc']", message },
  { selector: "Literal[value=/^srcdoc$/i]", message },
  { selector: "TemplateElement[value.cooked=/^srcdoc$/i]", message },
  { selector: `Literal[value=${inMarkup}]`, message },
  { selector: `TemplateElement[value.cooked=${inMarkup}]`, message },
];

const htmlSinks = [
  { selector: `Identifier[name=${sinks}]`, message },
  { selector: `Literal[value=${sinks}]`, message },
  { selector: `TemplateElement[value.cooked=${sinks}]`, message },
  { selector: documentWrite, message },
  { selector: takenOffDocument, message },
  // DOMParser turns a string into a whole page.
  { selector: "Identifier[name='DOMParser']", message },
];

// Only the DOM helper makes an element: it refuses HTML, listeners as
// attributes and script links.
const makers = "/^(createElement|createElementNS|cloneNode|importNode)$/";
const makerMessage = "Make elements with el() from dom.ts, inside a shared block.";
// The browser also makes an image, an option or a sound by itself.
const madeByTheBrowser = "/^(Image|Option|Audio)$/";
const elementMakers = [
  { selector: `Identifier[name=${makers}]`, message: makerMessage },
  { selector: `Literal[value=${makers}]`, message: makerMessage },
  { selector: `TemplateElement[value.cooked=${makers}]`, message: makerMessage },
  { selector: `NewExpression[callee.name=${madeByTheBrowser}]`, message: makerMessage },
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
// The browser's own dialogs look like no part of Turfer and stop the page:
// a screen says something with a message or a dialog from the shared set.
const browserDialogs = "/^(alert|confirm|prompt)$/";
const dialogMessage = "Use a message or a dialog from apps/web/src/components, not the browser's own.";
const ownDialogs = [
  { selector: `CallExpression[callee.type='Identifier'][callee.name=${browserDialogs}]`, message: dialogMessage },
  {
    selector: `MemberExpression[object.name=/^(window|globalThis|self|top|parent)$/]:matches([property.name=${browserDialogs}], [property.value=${browserDialogs}])`,
    message: dialogMessage,
  },
];
// What a block shows and how it works is the block's: a screen does not hide
// it, rename it, change its kind or write in it. A field takes a value with
// setValue, a hint its words with setHint.
const owned = "/^(hidden|id|type|value|textContent|innerText|outerText|nodeValue)$/";
const ownedMessage = "Let the block do this: use its setter, such as setValue or setHint, or add one to the block.";
const ownWrites = [
  {
    selector: `AssignmentExpression > MemberExpression.left:matches([property.name=${owned}], [property.value=${owned}])`,
    message: ownedMessage,
  },
];
// What an answer means comes from one table, outcomeOf in
// apps/web/src/outcome.ts, by the code of the API (api/client.md, part 11):
// never from an HTTP status, and never from a list of its own of the codes
// for no answer, an answer that is none of the API, or a newer build. Each
// screen that decided that by itself did it slightly differently, and two
// screens said different things about the same answer. Naming those codes
// is fine, as the client does when it makes them; comparing them is not.
const noAnswer = "/^(unreachable|internal_error|outdated)$/";
const outcomeMessage = "Ask outcomeOf in apps/web/src/outcome.ts what an answer means: never its HTTP status, and no list of codes of your own.";
const ownOutcomes = [
  ...["MemberExpression[property.name='status']", "MemberExpression[property.value='status']", "Identifier[name='status']"].flatMap((status) => [
    { selector: `BinaryExpression > ${status}`, message: outcomeMessage },
    { selector: `SwitchStatement > ${status}.discriminant`, message: outcomeMessage },
  ]),
  { selector: `BinaryExpression > Literal[value=${noAnswer}]`, message: outcomeMessage },
  { selector: `SwitchCase > Literal.test[value=${noAnswer}]`, message: outcomeMessage },
  { selector: `ArrayExpression > Literal[value=${noAnswer}]`, message: outcomeMessage },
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

// Every kind of TypeScript file: one in another kind is held to the same
// rules, not let through.
const typeScript = ["**/*.ts", "**/*.mts", "**/*.cts", "**/*.tsx"];
const web = typeScript.map((pattern) => `apps/web/${pattern}`);

// The synchronous Argon2 of Node hashes on the thread that answers every
// request: one password would stop the whole server for its hash. The server
// hashes only through auth/passwords.ts, with the asynchronous one.
const hashMessage = "Hash with the asynchronous crypto.argon2 through auth/passwords.ts, never argon2Sync.";
const syncHashing = [
  { selector: "Identifier[name='argon2Sync']", message: hashMessage },
  { selector: "Literal[value='argon2Sync']", message: hashMessage },
  { selector: "TemplateElement[value.cooked='argon2Sync']", message: hashMessage },
];

// Another service, such as the mail service, is spoken to with TLS and the
// certificate checked as Node checks it: no option may switch that off or
// fall back to plain text (accounts.md in turfer-ops, step 4.1). The
// environment variable that does the same for every connection is refused
// by config.ts. In any spelling that names the option: a key, bracket
// access, a template or a string kept in a constant (CodeRabbit on
// turfer#117), and as a setting in the address of a mail service. Also the
// check of the name on the certificate, an old version of TLS and the
// lowest level of OpenSSL (the second external review of turfer#117).
const tlsMessage =
  "Keep TLS and Node's own checks of the certificate: no rejectUnauthorized, checkServerIdentity, secureProtocol, ignoreTLS, opportunisticTLS or @SECLEVEL=0 in the server.";
const weakerTlsNames = "/^(rejectUnauthorized|checkServerIdentity|secureProtocol|ignoreTLS|opportunisticTLS)$/";
// The same names as a setting in the address of a mail service
// (smtps://…/?tls.rejectUnauthorized=false), and the level of OpenSSL that
// lets an old TLS and weak keys back in.
const weakerTlsInText = "/(^|[.?&])(rejectUnauthorized|checkServerIdentity|secureProtocol|ignoreTLS|opportunisticTLS)=|@SECLEVEL=0/";
const weakerTls = [
  { selector: `Identifier[name=${weakerTlsNames}]`, message: tlsMessage },
  { selector: `Literal[value=${weakerTlsNames}]`, message: tlsMessage },
  { selector: `TemplateElement[value.cooked=${weakerTlsNames}]`, message: tlsMessage },
  { selector: `Literal[value=${weakerTlsInText}]`, message: tlsMessage },
  { selector: `TemplateElement[value.cooked=${weakerTlsInText}]`, message: tlsMessage },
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
    files: ["apps/server/**"],
    rules: { "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute, ...syncHashing, ...weakerTls] },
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
    files: web,
    ignores: ["apps/web/src/dom.ts"],
    rules: { "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute, ...elementMakers, ...ownOutcomes] },
  },
  {
    files: web,
    ignores: ["apps/web/src/dom.ts", "apps/web/src/components/**", "apps/web/vite.config.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute, ...elementMakers, ...ownLook, ...ownDialogs, ...ownWrites, ...ownOutcomes],
      "no-restricted-imports": [
        "error",
        { paths: ["process", "node:process"].map((name) => ({ name, ...envImport })), ...ownElements },
      ],
    },
  },
  {
    files: entries,
    rules: {
      "no-restricted-syntax": ["error", ...htmlSinks, ...htmlAttribute, ...elementMakers, ...entryLook, ...ownDialogs, ...ownWrites, ...ownOutcomes],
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
    files: typeScript,
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
);
