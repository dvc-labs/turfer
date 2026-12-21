// When two names are one stop. As in the prototype: "Sint-Jan", "sint jan"
// and "SINT JAN" are the same stop, typed in three ways.

// A name without capitals, accents, spaces and punctuation, to compare with.
// Never to show: a stop keeps the name as it was typed.
export function nameKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export interface StopName {
  name: string;
  municipality: string | null;
}

// Two municipalities may each have a stop called Markt.
export function sameStop(a: StopName, b: StopName): boolean {
  return nameKey(a.name) === nameKey(b.name) && nameKey(a.municipality ?? "") === nameKey(b.municipality ?? "");
}
