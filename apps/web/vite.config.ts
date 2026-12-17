// The web app is plain TypeScript, built by Vite. The server serves the
// build in apps/web/dist; `npm run dev` serves the sources on this machine.
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    // Every file stays a file of its own: the Content Security Policy allows
    // fonts and scripts from this site only, not as data: addresses.
    assetsInlineLimit: 0,
    // The polyfill would add code that the policy has to allow.
    modulePreload: { polyfill: false },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
