// The note of a ride is the one free text a Turfer writes, so it is stored
// encrypted: whoever reads the database or a backup without the key sees no
// word of it. Better Auth does the encryption; Turfer only chooses the key.
import { describe, expect, it } from "vitest";
import { noteCipher } from "../apps/server/src/notes.ts";

const first = "invented-note-key-0123456789abcdefghijklmnopq";
const second = "invented-second-note-key-0123456789abcdefghij";

const keys = (...list: [number, string][]) => ({ current: Math.max(...list.map(([version]) => version)), keys: new Map(list) });

describe("the note cipher", () => {
  it("stores a note as text that names its key version and holds no word of the note", async () => {
    const cipher = noteCipher(keys([1, first]));
    const sealed = await cipher.seal("Chauffeur zwaaide naar Teststad Markt");

    expect(sealed).toMatch(/^\$ba\$1\$[0-9a-f]+$/);
    expect(sealed).not.toContain("Teststad");
    expect(await cipher.open(sealed)).toBe("Chauffeur zwaaide naar Teststad Markt");
  });

  it("never writes the same note twice the same way", async () => {
    const cipher = noteCipher(keys([1, first]));

    expect(await cipher.seal("Lijn 34")).not.toBe(await cipher.seal("Lijn 34"));
  });

  it("reads the notes of an older key next to a new one, and writes with the new one", async () => {
    const old = await noteCipher(keys([1, first])).seal("Oude notitie");
    const both = noteCipher(keys([1, first], [2, second]));

    expect(await both.open(old)).toBe("Oude notitie");
    expect(await both.seal("Nieuwe notitie")).toMatch(/^\$ba\$2\$/);
  });

  it("cannot read a note once its key is gone", async () => {
    const old = await noteCipher(keys([1, first])).seal("Oude notitie");

    await expect(noteCipher(keys([2, second])).open(old)).rejects.toThrow();
  });

  it("refuses a note that was changed in the database, or that is not sealed at all", async () => {
    const cipher = noteCipher(keys([1, first]));
    const sealed = await cipher.seal("Lijn 34");
    const changed = `${sealed.slice(0, -2)}${sealed.endsWith("00") ? "11" : "00"}`;

    await expect(cipher.open(changed)).rejects.toThrow();
    await expect(cipher.open("Lijn 34")).rejects.toThrow();
  });
});
