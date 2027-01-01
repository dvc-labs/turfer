// npm run mail:catalog [folder]: writes the catalogue of the mails
// (catalog.ts) to a folder, and says where. Without one, each run gets a new
// folder of its own in the system's temporary folder, never one of a fixed
// name that another account could prepare. A folder that is named must be
// new or empty: the catalogue overwrites no file of anyone else (the
// architecture review of CodeRabbit on turfer#120). Open index.html in a
// browser, or an .eml in a mail program to see a mail as it arrives there.
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { writeCatalog } from "./catalog.ts";

async function writeIt(): Promise<number> {
  const named = process.argv[2];
  const folder = named === undefined ? mkdtempSync(join(tmpdir(), "turfer-mail-catalog-")) : resolve(named);
  if (named !== undefined && existsSync(folder) && readdirSync(folder).length > 0) {
    console.error(`${folder} holds files already: name a new or empty folder, or none.`);
    return 1;
  }
  mkdirSync(folder, { recursive: true });
  const { index, mails } = await writeCatalog(folder);
  console.log(`The catalogue of the mails: ${index}`);
  console.log(`Beside it, ${String(mails.length)} .eml files to open in a mail program.`);
  return 0;
}

process.exitCode = await writeIt();
