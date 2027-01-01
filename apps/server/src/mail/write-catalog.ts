// npm run mail:catalog [folder]: writes the catalogue of the mails
// (catalog.ts) to a folder of its own, by default one in the system's
// temporary folder, and says where. Open index.html in a browser, or an .eml
// in a mail program to see a mail as it arrives there.
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { writeCatalog } from "./catalog.ts";

const folder = resolve(process.argv[2] ?? join(tmpdir(), "turfer-mail-catalog"));
mkdirSync(folder, { recursive: true });
const { index, mails } = await writeCatalog(folder);
console.log(`The catalogue of the mails: ${index}`);
console.log(`Beside it, ${String(mails.length)} .eml files to open in a mail program.`);
