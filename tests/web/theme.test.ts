// @vitest-environment happy-dom
// The theme follows the system unless the visitor chose one. A choice other
// than System stays in localStorage; a small script in the page applies it
// before anything is drawn, so the page does not flash.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { themes } from "@turfer/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTheme, chooseTheme, pickTheme, storageKey, storedChoice, visitorPicks } from "../../apps/web/src/theme.ts";

// A path, not a URL: in this test the global URL is the one of happy-dom.
const page = readFileSync(join(import.meta.dirname, "../../apps/web/index.html"), "utf8");
const inlineScripts = [...page.matchAll(/<script>([\s\S]*?)<\/script[^>]*>/gi)].map(([, code]) => code ?? "");

const root = () => document.documentElement;
const system = (light: boolean) => ({ matches: light });

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  localStorage.clear();
  delete root().dataset["theme"];
});

describe("the theme", () => {
  it("follows the system while nothing is chosen, and stores nothing", () => {
    expect(storedChoice()).toBe("system");

    chooseTheme("system", system(true));
    expect(root().dataset["theme"]).toBe("light");
    chooseTheme("system", system(false));
    expect(root().dataset["theme"]).toBe("dark");
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it("keeps a chosen theme, whatever the system says", () => {
    chooseTheme("light", system(false));

    expect(root().dataset["theme"]).toBe("light");
    expect(localStorage.getItem(storageKey)).toBe("light");
    expect(storedChoice()).toBe("light");
  });

  it("forgets the choice when the visitor goes back to System", () => {
    chooseTheme("dark", system(true));
    chooseTheme("system", system(true));

    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(root().dataset["theme"]).toBe("light");
  });

  it("keeps a chosen theme for the open page when the browser blocks storage", () => {
    // A browser that reads nothing and refuses every write.
    const refuse = () => {
      throw new Error("Storage is blocked");
    };
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: refuse, removeItem: refuse });

    chooseTheme("light", system(false));
    // The system turns dark while the page is open: the choice still holds.
    applyTheme(system(false));
    expect(root().dataset["theme"]).toBe("light");
    expect(storedChoice()).toBe("light");

    chooseTheme("system", system(false));
    expect(root().dataset["theme"]).toBe("dark");
  });

  // The black theme for OLED screens: a choice, never what the system gives.
  it("keeps Dark (OLED) when chosen, and never picks it for the system", () => {
    expect(chooseTheme("oled", system(true))).toBe("oled");
    expect(root().dataset["theme"]).toBe("oled");
    expect(localStorage.getItem(storageKey)).toBe("oled");
    expect(storedChoice()).toBe("oled");

    expect(chooseTheme("system", system(false))).toBe("dark");
    expect(applyTheme(system(false))).toBe("dark");
  });

  it("ignores a stored value that is not a theme", () => {
    localStorage.setItem(storageKey, "neon");

    expect(storedChoice()).toBe("system");
    applyTheme(system(false));
    expect(root().dataset["theme"]).toBe("dark");
  });
});

// A theme the visitor picks is newer than any answer that was on its way,
// such as the account's theme after signing in. The page counts the picks of
// the visitor, so such an answer can see that it comes too late.
describe("the picks of the visitor", () => {
  it("are counted, and the theme the account sets is not", () => {
    const before = visitorPicks();

    chooseTheme("dark", system(true));
    expect(visitorPicks()).toBe(before);

    pickTheme("light", system(true));
    expect(visitorPicks()).toBe(before + 1);
    expect(root().dataset["theme"]).toBe("light");
    expect(localStorage.getItem(storageKey)).toBe("light");
  });
});

describe("the script that sets the theme before the page is drawn", () => {
  it("is the only inline script in the page", () => {
    expect(inlineScripts).toHaveLength(1);
  });

  it("knows the same themes as the rest of the app", () => {
    const list = /var themes = (\[[^\]]*\])/.exec(inlineScripts[0] ?? "")?.[1] ?? "[]";

    expect(JSON.parse(list)).toEqual([...themes]);
  });

  it.each([
    [null, true, "light"],
    [null, false, "dark"],
    ["dark", true, "dark"],
    ["light", false, "light"],
    // Dark (OLED) is only ever a choice: the system knows light and dark.
    ["oled", true, "oled"],
    ["oled", false, "oled"],
    ["neon", true, "light"],
  ])("with %s stored and a light system %s, sets %s", (stored, light, theme) => {
    if (stored !== null) localStorage.setItem(storageKey, stored);
    runInNewContext(inlineScripts[0] ?? "", { document, localStorage, matchMedia: () => system(light) });

    expect(root().dataset["theme"]).toBe(theme);
  });
});
