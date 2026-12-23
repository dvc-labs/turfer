// The web app is plain TypeScript, built by Vite. The server serves the
// build in apps/web/dist; `npm run dev` serves the sources on this machine.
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

export default defineConfig({
  plugins: [announceApp()],
  build: {
    // Every file stays a file of its own: the Content Security Policy allows
    // fonts and scripts from this site only, not as data: addresses.
    assetsInlineLimit: 0,
    // The polyfill would add code that the policy has to allow.
    modulePreload: { polyfill: false },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
