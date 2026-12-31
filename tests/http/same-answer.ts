// The same answer for every address (accounts.md in turfer-ops, "Hetzelfde
// antwoord voor elk adres"): a route that takes an e-mail address answers a
// known and an unknown address, an invited one and one that is not, exactly
// alike. The status, the body, the names of the headers and of the cookies,
// and the time: the median of each case within 20 ms of every other. One
// helper for every route of phase 4 that takes an address (step 4.1 first).
import type { LightMyRequestResponse } from "fastify";
import { expect } from "vitest";

// What two answers must share. Headers and cookies by name: a date or the
// expiry of a cookie may differ, their presence may not.
export function shapeOf(response: LightMyRequestResponse) {
  return {
    status: response.statusCode,
    body: response.body,
    headers: Object.keys(response.headers).sort(),
    cookies: response.cookies.map((cookie) => cookie.name).sort(),
  };
}

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

export interface SameAnswerOptions {
  rounds?: number;
  // The most the medians of two cases may lie apart, in milliseconds.
  within?: number;
}

// Runs each case the given number of rounds, taking turns so that a slow
// moment of the machine falls on every case alike. Each case gets the round,
// so that it can use a new address every time. Returns the medians.
export async function sameAnswer(
  cases: Readonly<Record<string, (round: number) => Promise<LightMyRequestResponse>>>,
  { rounds = 5, within = 20 }: SameAnswerOptions = {},
): Promise<Record<string, number>> {
  const names = Object.keys(cases);
  expect(names.length, "at least two cases").toBeGreaterThanOrEqual(2);
  const times: Record<string, number[]> = {};
  const shapes: Record<string, ReturnType<typeof shapeOf>> = {};
  for (let round = 0; round < rounds; round++) {
    for (const name of names) {
      const started = performance.now();
      const response = await (cases[name] ?? (() => Promise.reject(new Error(name))))(round);
      (times[name] ??= []).push(performance.now() - started);
      const shape = shapeOf(response);
      shapes[name] ??= shape;
      expect(shape, `${name}, round ${String(round)}`).toEqual(shapes[name]);
    }
  }
  const [first = "", ...rest] = names;
  for (const name of rest) expect(shapes[name], `${name} against ${first}`).toEqual(shapes[first]);
  const medians = Object.fromEntries(names.map((name) => [name, median(times[name] ?? [])]));
  const spread = Math.max(...Object.values(medians)) - Math.min(...Object.values(medians));
  expect(spread, `the medians in ms: ${JSON.stringify(medians)}`).toBeLessThan(within);
  return medians;
}
