// @vitest-environment happy-dom
// The screen for an address that has nothing: under /app, and on any other
// address of the site. It is a screen like any other, in the zones of the
// page, with a link to the home page as its one main action.
import { createTranslator } from "@turfer/i18n";
import { beforeEach, describe, expect, it } from "vitest";
import { showNotFound } from "../../apps/web/src/not-found.ts";

const { t } = createTranslator("nl");

beforeEach(() => document.body.replaceChildren());

// The frame of a visitor, as the session gives it.
const visitor = { account: "visitor" } as const;

describe("the not-found screen", () => {
  it("says that the address does not exist, in the language of the browser", () => {
    showNotFound(t, visitor);

    expect(document.title).toBe("Turfer · niet gevonden");
    expect(document.querySelector("h1")?.textContent).toBe("Niet gevonden");
    expect(document.querySelector("main .page-content")?.textContent).toBe("Dit adres bestaat niet in Turfer.");
  });

  it("leads to the home page with its one main action, a real link", () => {
    showNotFound(t, visitor);
    const primary = [...document.querySelectorAll(".button--primary")];

    expect(primary).toHaveLength(1);
    expect(primary[0]?.tagName).toBe("A");
    expect(primary[0]?.getAttribute("href")).toBe("/");
    expect(primary[0]?.textContent).toBe("Naar de startpagina");
  });

  it("is a short screen, without back or sign out, with the theme and the footnote", () => {
    showNotFound(t, visitor);

    expect(document.querySelector("main")?.className).toBe("page-main page-main--centred");
    expect(document.querySelector(".page-back")).toBeNull();
    expect(document.querySelector("header .menu__panel button")).toBeNull();
    expect(document.querySelector("header .menu__panel fieldset")).not.toBeNull();
    expect(document.querySelector("footer")?.textContent).toBe("© 2026 Turfer");
  });
});
