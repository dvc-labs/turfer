// The server serves the web app as Vite built it, so the unit tests build it
// first, once, as `npm run build` does.
import { fileURLToPath } from "node:url";
import { build } from "vite";

export default async function buildWebApp(): Promise<void> {
  await build({ root: fileURLToPath(new URL("../apps/web/", import.meta.url)), logLevel: "warn" });
}
