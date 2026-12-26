// The web app is plain TypeScript, built by Vite. The server serves the
// build in apps/web/dist; `npm run dev` serves the sources on this machine.
import { randomUUID } from "node:crypto";
import { type Plugin, defineConfig } from "vite";

// The entry of the page is small and loads the app after it, once Temporal
// is there (src/boot.ts). The page names the file of the app in its head, so
// that a browser fetches it at once, beside the entry, instead of only after
// the entry has run. Fetched is not run: the app still starts after the
// polyfill, which the page does not name, since most browsers never need it.
const appEntry = "/src/main.ts";
function announceApp(): Plugin {
  return {
    name: "turfer-announce-app",
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle }) {
        const app = Object.values(bundle ?? {}).find((file) => file.type === "chunk" && (file.facadeModuleId ?? "").endsWith(appEntry));
        if (!app) return [];
        return [{ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `/${app.fileName}` }, injectTo: "head" }];
      },
    },
  };
}

// Each build gets a name of its own, in the head of the page, as the meta tag
// that buildMeta in packages/core names. The server reads it there and names
// it on every answer, and a tab that sees another name runs older code than
// the server (src/build.ts). Only a build has one: with npm run dev the page
// has none, and the tab checks nothing.
function nameBuild(): Plugin {
  const name = randomUUID();
  return {
    name: "turfer-name-build",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { name: "turfer-build", content: name }, injectTo: "head" }],
  };
}

export default defineConfig({
  plugins: [announceApp(), nameBuild()],
  build: {
    // Every file stays a file of its own: the Content Security Policy allows
    // fonts and scripts from this site only, not as data: addresses.
    assetsInlineLimit: 0,
    // The polyfill would add code that the policy has to allow.
    modulePreload: { polyfill: false },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
