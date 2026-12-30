// @vitest-environment happy-dom
// The menu of the header (wish (b) of 2026-12-30): one button with the icon
// of the theme, "Menu" and an arrow, that opens a panel of Turfer's own with
// sign-in or sign-out and the theme. And the icons of the themes, drawn by
// Turfer with lines.
import { themeChoices } from "@turfer/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { button } from "../../apps/web/src/components/button.ts";
import { choiceGroup } from "../../apps/web/src/components/choice-group.ts";
import { menu, setMenuMark } from "../../apps/web/src/components/menu.ts";
import { themeIcon } from "../../apps/web/src/components/theme-icon.ts";

beforeEach(() => document.body.replaceChildren());

function openable() {
  const signOut = vi.fn();
  const out = button({ label: "Afmelden", kind: "text", onClick: signOut });
  const chosen = vi.fn();
  const theme = choiceGroup({
    legend: "Thema",
    name: "theme",
    look: "list",
    options: themeChoices.map((choice) => ({ value: choice, label: choice, icon: themeIcon(choice) })),
    value: "system",
    onChange: chosen,
  });
  const built = menu({ label: "Menu", mark: themeIcon("system"), items: [out, theme] });
  const elsewhere = button({ label: "Elders" });
  document.body.append(built.root, elsewhere);
  const panel = () => document.getElementById(built.opener.getAttribute("aria-controls") ?? "");
  return { built, out, theme, chosen, signOut, elsewhere, panel };
}

describe("menu", () => {
  it("is one button named by its word, that says whether its panel is open", () => {
    const { built, panel } = openable();

    expect(built.opener.tagName).toBe("BUTTON");
    expect(built.opener.getAttribute("type")).toBe("button");
    expect(built.opener.textContent).toBe("Menu");
    expect(built.opener.getAttribute("aria-expanded")).toBe("false");
    expect(panel()?.hidden).toBe(true);

    built.opener.click();
    expect(built.opener.getAttribute("aria-expanded")).toBe("true");
    expect(panel()?.hidden).toBe(false);
    // The keyboard is on its button, so Escape closes it.
    expect(document.activeElement).toBe(built.opener);

    built.opener.click();
    expect(built.opener.getAttribute("aria-expanded")).toBe("false");
    expect(panel()?.hidden).toBe(true);
  });

  it("holds what it is given, in that order, each in a part of its own", () => {
    const { out, theme, panel } = openable();

    expect([...(panel()?.children ?? [])].map((part) => [part.className, part.firstElementChild])).toEqual([
      ["menu__item", out],
      ["menu__item", theme],
    ]);
  });

  it("shows a mark before its word, for the eye only, and another one on request", () => {
    const { built } = openable();
    expect(built.opener.querySelector(".theme-icon--system")?.getAttribute("aria-hidden")).toBe("true");

    setMenuMark(built.root, themeIcon("oled"));
    expect(built.opener.querySelector(".theme-icon--system")).toBeNull();
    expect(built.opener.querySelector(".theme-icon--oled")).not.toBeNull();
    expect(built.opener.textContent).toBe("Menu");
  });

  it("closes with Escape and gives the keyboard back to its button", () => {
    const { built, panel } = openable();
    built.opener.click();
    panel()?.querySelector<HTMLInputElement>("input")?.focus();
    panel()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(panel()?.hidden).toBe(true);
    expect(document.activeElement).toBe(built.opener);
  });

  it("closes on a tap beside it", () => {
    const { built, elsewhere, panel } = openable();
    built.opener.click();
    elsewhere.dispatchEvent(new Event("pointerdown", { bubbles: true }));

    expect(panel()?.hidden).toBe(true);
  });

  // A choice closes the menu, and the keyboard is on its button again. The
  // arrows of the keyboard move through the choices of a group, and choose
  // as they go, as with every group of radio buttons: the menu stays open
  // for them, and Enter closes it.
  it("closes once a choice is made, but not while the arrows move through the choices", () => {
    const { built, chosen, panel } = openable();
    built.opener.click();
    const radios = [...(panel()?.querySelectorAll<HTMLInputElement>("input[type=radio]") ?? [])];

    radios[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    radios[2]?.click();
    expect(chosen).toHaveBeenCalledWith("dark");
    expect(panel()?.hidden).toBe(false);

    radios[2]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(panel()?.hidden).toBe(true);
    expect(document.activeElement).toBe(built.opener);

    built.opener.click();
    radios[3]?.click();
    expect(chosen).toHaveBeenCalledWith("oled");
    expect(panel()?.hidden).toBe(true);
    expect(document.activeElement).toBe(built.opener);
  });

  // An action that leaves the page as it is, as sign-out that did not work,
  // must not leave the keyboard on a button that is hidden now (CodeRabbit
  // on #104).
  it("closes once its action is used, with the keyboard on its button again", () => {
    const { built, out, signOut, panel } = openable();
    built.opener.click();
    out.focus();
    out.click();

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(panel()?.hidden).toBe(true);
    expect(document.activeElement).toBe(built.opener);
  });
});

describe("the icons of the themes", () => {
  it("are drawn by Turfer with lines, for the eye only, one of its own for each theme", () => {
    const icons = themeChoices.map((choice) => themeIcon(choice));

    for (const [at, icon] of icons.entries()) {
      expect(icon.tagName.toLowerCase()).toBe("svg");
      expect(icon.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(icon.getAttribute("aria-hidden")).toBe("true");
      expect(icon.getAttribute("focusable")).toBe("false");
      expect(icon.getAttribute("class")).toBe(`theme-icon theme-icon--${themeChoices[at] ?? ""}`);
      // Lines, not filled shapes: flat, the same in every theme.
      expect(icon.getAttribute("fill")).toBe("none");
      expect(icon.getAttribute("stroke")).toBe("currentColor");
      expect(icon.children.length).toBeGreaterThan(0);
    }
    const drawing = (icon: Element) => [...icon.children].map((part) => [part.tagName, ...[...part.attributes].map((attribute) => `${attribute.name}=${attribute.value}`)].join(" ")).join("|");
    expect(new Set(icons.map(drawing)).size).toBe(themeChoices.length);
  });

  it("are a computer, a sun, a moon and a light bulb", () => {
    expect(themeChoices).toEqual(["system", "light", "dark", "oled"]);
    // A sun has rays: eight short lines round a circle.
    expect(themeIcon("light").querySelectorAll("circle")).toHaveLength(1);
    expect(themeIcon("light").querySelectorAll("line")).toHaveLength(8);
    // A computer: a screen and its foot.
    expect(themeIcon("system").querySelectorAll("rect")).toHaveLength(1);
  });
});

describe("a group of choices as a list", () => {
  it("shows the icon of each choice before its words", () => {
    const { panel, built } = openable();
    built.opener.click();
    const labels = [...(panel()?.querySelectorAll("label") ?? [])];

    expect(labels.map((label) => label.textContent)).toEqual(["system", "light", "dark", "oled"]);
    expect(labels.map((label) => label.firstElementChild?.getAttribute("class"))).toEqual(themeChoices.map((choice) => `theme-icon theme-icon--${choice}`));
    expect(panel()?.querySelector("fieldset")?.className).toBe("choice-group choice-group--list");
  });
});
