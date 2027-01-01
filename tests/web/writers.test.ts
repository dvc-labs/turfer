// The safety net of the shared block for what became of a write (step
// 3.9b): every file of the web app that calls a write of the client says
// what became of it through that block, the table (outcome.ts), the log of
// a try (pending-write.ts), the messages (components/write-message.ts) or
// wiping and undoing (wipe-undo.ts). Before it, each screen decided by
// itself, in slightly different ways, and two screens said different things
// about the same answer. A new screen that writes, such as those of phase 4
// or the wallet of 5.9, cannot leave the block out without this test
// failing.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

// What the client offers that writes nothing to the account: its reads, and
// what a page asks of it. The preview of an import is a POST, and writes
// nothing.
const reads = ["load", "book", "onChange", "shared", "ride", "product", "line", "cursor", "stop", "segment", "colour", "me", "exportFile", "previewImport", "writing", "settled"];
// The writes of the client. A new one goes here, and from then on every
// screen that calls it is held to the block.
const writes = [
  "putRide",
  "wipeRide",
  "putLine",
  "wipeLine",
  "putStop",
  "wipeStop",
  "putRoute",
  "wipeRoute",
  "putSegment",
  "wipeSegment",
  "paintLine",
  "putMe",
  "importFile",
  // A registration writes no data of an account, but a password sent again
  // counts towards a limit (4.3): what its answer means comes from the one
  // table, and it is never sent again by itself (api/client.md, part 11).
  "signUp",
];

// The block, as a file of the web app imports it.
const block = /from\s*["'](?:\.\.?\/)+(?:components\/)?(?:outcome|pending-write|wipe-undo|write-message)\.ts["']/;

// The writes a text calls on the client, when it imports nothing of the
// block. A call is a method call, client.putRide( or app.client.wipeRide(,
// also by its name as a string, client["putMe"](: a function of a block
// with the same name, such as paintLine of the line badge, is no write.
function writesWithoutBlock(text: string): string[] {
  if (block.test(text)) return [];
  return writes.filter((write) => new RegExp(`(?:\\.\\s*${write}|\\[\\s*["'\`]${write}["'\`]\\s*\\])\\s*\\(`).test(text));
}

function filesOf(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesOf(join(dir, entry.name)) : /\.(ts|mts|cts|tsx)$/.test(entry.name) ? [join(dir, entry.name)] : [],
  );
}

describe("the writes of the client", () => {
  it("are each known as a read or a write", () => {
    const client = createClient(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(Object.keys(client).sort()).toEqual([...reads, ...writes].sort());
  });

  // The client itself makes the codes: it is no screen.
  it.each(filesOf(join(root, "apps/web")).filter((file) => !file.endsWith("apps/web/src/api.ts") && !file.includes("/dist/") && !file.includes("/node_modules/")))(
    "go through the shared block in %s",
    (file) => {
      expect(writesWithoutBlock(readFileSync(file, "utf8")), relative(root, file)).toEqual([]);
    },
  );
});

describe("the safety net itself", () => {
  it("finds a write of a screen that leaves the block out", () => {
    expect(writesWithoutBlock('import { showToast } from "./components/toast.ts";\nawait app.client.putRide(id, write);')).toEqual(["putRide"]);
    expect(writesWithoutBlock("await client\n  .wipeStop(stop);")).toEqual(["wipeStop"]);
    // By its name as a string, too (review of CodeRabbit on turfer#103).
    expect(writesWithoutBlock('await client["putMe"](write);')).toEqual(["putMe"]);
    expect(writesWithoutBlock("await client[ 'wipeRide' ]\n  (ride);")).toEqual(["wipeRide"]);
  });

  it("lets a screen that uses the block write", () => {
    expect(writesWithoutBlock('import { outcomeOf } from "./outcome.ts";\nawait client.putRide(id, write);')).toEqual([]);
    expect(writesWithoutBlock('import { sayWrite } from "../components/write-message.ts";\nawait client.putMe(write);')).toEqual([]);
    // In single quotes, or with the address on its own line.
    expect(writesWithoutBlock("import { outcomeOf } from './outcome.ts';\nawait client.putRide(id, write);")).toEqual([]);
    expect(writesWithoutBlock('import { pendingWrite } from\n  "./pending-write.ts";\nawait client.putRide(id, write);')).toEqual([]);
  });

  it("takes a function of a block with the name of a write for no write", () => {
    expect(writesWithoutBlock('import { paintLine } from "./line-badge.ts";\npaintLine(badge, colour);')).toEqual([]);
  });
});
