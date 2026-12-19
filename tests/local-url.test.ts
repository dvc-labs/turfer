// The guard of the database tests: only a Postgres on this machine.
import { describe, expect, it } from "vitest";
import { localTestUrl } from "./database/local-url.ts";

describe("the address of the test database", () => {
  it.each(["postgres://turfer@127.0.0.1:5433/turfer", "postgres://turfer@localhost:5433/turfer", "postgres://turfer@[::1]:5433/turfer"])(
    "accepts %s",
    (address) => {
      expect(localTestUrl(address).pathname).toBe("/turfer");
    },
  );

  it("refuses a missing address and names the variable", () => {
    expect(() => localTestUrl(undefined)).toThrow(/TEST_DATABASE_URL/);
    expect(() => localTestUrl("")).toThrow(/TEST_DATABASE_URL/);
  });

  it("refuses another machine", () => {
    expect(() => localTestUrl("postgres://turfer@db.example.test:5432/turfer")).toThrow(/this machine/);
  });

  // node-postgres reads these parameters and connects to that host instead.
  it.each(["?host=db.example.test", "?host=/var/run/postgresql", "?hostaddr=192.0.2.1", "?sslmode=disable", "#x"])(
    "refuses a local address with %s behind it",
    (extra) => {
      expect(() => localTestUrl(`postgres://turfer@127.0.0.1:5433/turfer${extra}`)).toThrow(/this machine/);
    },
  );
});
