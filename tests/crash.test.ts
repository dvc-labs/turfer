import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { logCrashes } from "../apps/server/src/crash.ts";
import { createLogger } from "../apps/server/src/logger.ts";

function setUp() {
  const lines: string[] = [];
  const target = new EventEmitter();
  const exits: number[] = [];
  logCrashes(
    createLogger({ write: (line) => void lines.push(line) }),
    target,
    (code) => void exits.push(code),
  );
  return { target, exits, output: () => lines.join("") };
}

describe("a crash", () => {
  it.each([
    ["an uncaught exception", "uncaughtException"],
    ["an unhandled rejection", "unhandledRejection"],
  ])("after %s goes through the logger, masked, and stops the server", (_name, event) => {
    const { target, exits, output } = setUp();

    target.emit(event, new Error("could not mail jan.peeters@example.com"));

    expect(output()).toContain('"level":60');
    expect(output()).toContain("could not mail [email]");
    expect(output()).not.toContain("jan.peeters");
    expect(exits).toEqual([1]);
  });
});
