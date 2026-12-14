import { expect, it } from "vitest";

it("fails on purpose, to see that a failing check blocks the merge", () => {
  expect(true).toBe(false);
});
