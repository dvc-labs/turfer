// @vitest-environment happy-dom
// A ride as every list shows it. The list builds it from the book it
// already holds: a copy of the whole book per ride made the preview of an
// import with many rides slow (review of CodeRabbit on turfer#105).
import { describe, expect, it, vi } from "vitest";
import { rideSummary } from "../../apps/web/src/ride-text.ts";
import { appAround, network, rideOf, today } from "./app-fixture.ts";
import { playedApi } from "./played-api.ts";

describe("a ride as every list shows it", () => {
  it("is built from the book the list holds, without another copy of the book", async () => {
    const ride = rideOf(1);
    const { app } = appAround(playedApi({ today, ...network, rides: [ride] }));
    await app.client.load();
    const book = app.client.book();
    const copies = vi.spyOn(app.client, "book");
    const { title, facts } = rideSummary(app, book, ride);
    const shown = document.createElement("p");
    shown.append(...title);

    expect(shown.textContent).toBe("3Lijn 3 Teststad Station →naar Teststad Markt");
    expect(facts).toEqual(["07:42 tot 07:51", "9 min", "2,1 km"]);
    expect(copies).not.toHaveBeenCalled();
  });
});
