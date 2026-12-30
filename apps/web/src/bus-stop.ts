// Where the bus of a pass stood when its payback was last on show, in this
// browser: the next visit drives it on from there (wish (e) of the UI review
// of 3.9a, Beslissingen 2026-12-31). Only the number of rides per pass id,
// for at most twenty passes, the latest; nothing of a ride. A browser that
// refuses its storage, or kept something else under the name, drives the
// bus nowhere: it stands where it is, as at a first visit.
const key = "turfer.bus";
const most = 20;

function kept(): Map<string, number> {
  try {
    // Only a whole number of rides per pass counts; anything else is left,
    // and so is all of it when it is no list of passes.
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) return new Map();
    return new Map(Object.entries(value).filter((entry): entry is [string, number] => Number.isInteger(entry[1]) && entry[1] >= 0));
  } catch {
    return new Map();
  }
}

// The rides of the pass at the last visit, if this browser knows them.
export function lastRides(passId: string): number | undefined {
  return kept().get(passId);
}

// Notes the rides of the pass now on show, as the latest.
export function keepRides(passId: string, rides: number): void {
  const all = kept();
  all.delete(passId);
  all.set(passId, rides);
  while (all.size > most) all.delete(all.keys().next().value ?? passId);
  try {
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(all)));
  } catch {
    // Nothing is kept: the next visit stands where it is.
  }
}
