// What a flow may never leave in the log: an e-mail address, a code, or a
// piece of a token. Masking in logger.ts is a safety net, not a permission to
// log such a value: this checks the lines a flow really wrote, after the
// masking. A token counts by every piece of 12 characters, so that a token cut
// short, or written inside another value, is found too.
import { expect } from "vitest";

export interface Kept {
  addresses?: readonly string[];
  codes?: readonly string[];
  tokens?: readonly string[];
}

export const tokenPiece = 12;

// The lines a logger wrote from a point on: take the count before the flow,
// and pass the lines after it.
export function expectCleanLog(lines: readonly string[], { addresses = [], codes = [], tokens = [] }: Kept): void {
  const log = lines.join("\n");
  // A failure says what kind of value it found, never the value: a log of CI
  // is public.
  for (const address of addresses) {
    expect(address.length, "an address to look for").toBeGreaterThan(0);
    expect(log.includes(address) || log.includes(encodeURIComponent(address)), "an e-mail address in the log").toBe(false);
  }
  for (const code of codes) {
    expect(code.length, "a code to look for").toBeGreaterThan(0);
    expect(log.includes(code), "a code in the log").toBe(false);
  }
  for (const token of tokens) {
    expect(token.length, "a token to look for").toBeGreaterThanOrEqual(tokenPiece);
    for (let start = 0; start + tokenPiece <= token.length; start += 1) {
      if (log.includes(token.slice(start, start + tokenPiece))) {
        expect.fail(`${tokenPiece} characters of a token in the log`);
      }
    }
  }
}
