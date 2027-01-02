// An answer of the check of breaches as the real service gives one with
// Add-Padding: the suffixes of SHA-1 that start with the five hex digits
// asked, each with a count, padded with made-up suffixes of count 0 to at
// least 800 lines. The server refuses anything less (http/outgoing.ts), so
// every stand-in of the service answers with this.
export const rangePadding = 800;

// One made-up suffix of 35 hex digits per number, none of them the suffix of
// a real hash a test uses.
export const paddingRow = (n: number) => `${n.toString(16).toUpperCase().padStart(35, "F")}:0`;

export function paddedRange(rows: readonly string[] = [], lines = rangePadding): string {
  const padding = Array.from({ length: Math.max(0, lines - rows.length) }, (_, n) => paddingRow(n));
  return [...rows, ...padding].join("\r\n");
}
