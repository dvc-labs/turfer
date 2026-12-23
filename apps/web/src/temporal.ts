// Safari on the Mac does not know Temporal yet, and the calendar of the ride
// form needs it as soon as its module loads: without it the whole script
// stopped, and every page stayed empty. So the polyfill comes first, and only
// where the browser has no Temporal of its own; the others load nothing extra.
export async function withTemporal(start: () => Promise<unknown>): Promise<void> {
  if (!("Temporal" in globalThis)) await import("./temporal-polyfill.ts");
  await start();
}
