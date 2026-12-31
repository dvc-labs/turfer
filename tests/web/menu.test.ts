// @vitest-environment happy-dom
// The menu of the header (wish (b) of 2026-12-30): one button with the icon
// of the theme, "Menu" and an arrow, that opens a panel of Turfer's own with
// sign-in or sign-out and the theme. And the icons of the themes, drawn by
// Turfer with lines.
import { themeChoices } from "@turfer/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountLink } from "../../apps/web/src/components/account-link.ts";
import { button } from "../../apps/web/src/components/button.ts";
import { choiceGroup } from "../../apps/web/src/components/choice-group.ts";
import { lineIcon } from "../../apps/web/src/components/line-icon.ts";
import { menu, menuAction, setMenuMark } from "../../apps/web/src/components/menu.ts";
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

  // The keyboard can leave the page itself, as with Tab past the last thing
  // on the home page: the browser then names nowhere to go, and the menu
  // stayed open, out of reach of Escape (A1 of the menu review of 3.9a).
  // Once the keyboard is back somewhere else in the page, it closes.
  it("closes once the keyboard comes back elsewhere, after it left the page", () => {
    const { built, elsewhere, panel } = openable();
    built.opener.click();
    // To the browser around the page: nothing in the page has the focus.
    built.opener.blur();
    expect(document.activeElement).toBe(document.body);
    expect(panel()?.hidden).toBe(false);

    elsewhere.focus();
    expect(panel()?.hidden).toBe(true);
    expect(document.activeElement).toBe(elsewhere);

    // Inside it, the keyboard keeps it open.
    built.opener.click();
    panel()?.querySelector<HTMLInputElement>("input")?.focus();
    expect(panel()?.hidden).toBe(false);
  });

  // On an iPhone SE turned sideways the panel, with sign-out and the four
  // themes, ended 18 px below the screen (A2 of the menu review of 3.9a).
  // Its button gives it the room it has, to the bottom of the screen; the
  // stylesheet keeps it that high at most, and lets it scroll in itself.
  it("knows the room under its button once it opens, and again when the screen turns", () => {
    const { built, panel } = openable();
    const room = () => panel()?.style.getPropertyValue("--menu-room");
    expect(room()).toBe("");

    built.opener.click();
    const top = panel()?.getBoundingClientRect().top ?? 0;
    expect(room()).toBe(`${String(Math.floor(window.innerHeight - top))}px`);

    panel()?.style.removeProperty("--menu-room");
    window.dispatchEvent(new Event("resize"));
    expect(room()).toBe(`${String(Math.floor(window.innerHeight - top))}px`);

    built.opener.click();
    panel()?.style.removeProperty("--menu-room");
    window.dispatchEvent(new Event("resize"));
    expect(room()).toBe("");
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

  // Found in a review of the whole code: an arrow key on Afmelden, which
  // moves no choice, left the menu thinking the arrows were on their way,
  // and a theme clicked with the pointer after it did not close it.
  it("closes on a theme clicked after an arrow key on Afmelden", () => {
    const { built, out, chosen, panel } = openable();
    built.opener.click();
    out.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    const radios = [...(panel()?.querySelectorAll<HTMLInputElement>("input[type=radio]") ?? [])];
    radios[2]?.click();

    expect(chosen).toHaveBeenCalledWith("dark");
    expect(panel()?.hidden).toBe(true);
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

// An action in the menu, such as sign-out, is a row like the choices of the
// theme, with an icon before its word (A5 of the menu review of 3.9a).
describe("an action in the menu", () => {
  it("is a button with an icon before its word, that hands itself to its work and closes the menu", () => {
    const used = vi.fn();
    const action = menuAction({ label: "Afmelden", icon: lineIcon("sign-out"), onClick: used });
    const built = menu({ label: "Menu", items: [action] });
    document.body.append(built.root);
    built.opener.click();
    action.click();

    expect(action.tagName).toBe("BUTTON");
    expect(action.getAttribute("type")).toBe("button");
    expect(action.className).toBe("menu__action");
    expect(action.textContent).toBe("Afmelden");
    expect(action.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(action.firstElementChild?.querySelector(".line-icon--sign-out")).not.toBeNull();
    expect(used).toHaveBeenCalledWith(action);
    expect(built.opener.getAttribute("aria-expanded")).toBe("false");
  });
});

// The way into the app, in the header before the menu (one step less to
// sign in, Beslissingen 2026-12-31): only a link, in the look of the
// menu's button.
describe("the way into the app", () => {
  it("is a link in the look of the menu's button, to an address of this site only", () => {
    const link = accountLink({ label: "Aanmelden", href: "/app" });

    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/app");
    expect(link.className).toBe("button button--secondary button--compact account-link");
    expect(link.textContent).toBe("Aanmelden");
    expect(link.querySelector("svg")).toBeNull();
    expect(() => accountLink({ label: "Aanmelden", href: "//elders.example" })).toThrow();
  });

  it("puts a person before the words of a signed-in Turfer, for the eye only", () => {
    const link = accountLink({ label: "Mijn ritten", href: "/app/rides", person: true });
    const mark = link.querySelector(".account-link__face:not(.account-link__face--room) .account-link__mark");

    expect(link.textContent).toBe("Mijn ritten");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.querySelector(".line-icon--person")).not.toBeNull();
  });

  // As wide in every state, so the header never moves once it is known who
  // is there (CodeRabbit on #108): it keeps the room of its other face, the
  // words in the stylesheet's own content and its person, unseen and
  // unheard.
  it("keeps the room of its other face, unseen and unheard", () => {
    const visitor = accountLink({ label: "Aanmelden", href: "/app", room: { label: "Mijn ritten", person: true } });
    const room = visitor.querySelector<HTMLElement>(".account-link__face--room");

    expect(visitor.textContent).toBe("Aanmelden");
    expect(room?.getAttribute("aria-hidden")).toBe("true");
    expect(room?.getAttribute("data-room")).toBe("Mijn ritten");
    expect(room?.querySelector(".line-icon--person")).not.toBeNull();

    const signedIn = accountLink({ label: "Mijn ritten", href: "/app/rides", person: true, room: { label: "Aanmelden" } });
    expect(signedIn.querySelector(".account-link__face--room")?.getAttribute("data-room")).toBe("Aanmelden");
    expect(signedIn.querySelector(".account-link__face--room svg")).toBeNull();
  });

  it("says that its screen is on show, and keeps only its place where asked", () => {
    expect(accountLink({ label: "Mijn ritten", href: "/app/rides", current: true }).getAttribute("aria-current")).toBe("page");

    const kept = accountLink({ label: "Aanmelden", href: "/app", kept: true });
    expect(kept.classList.contains("account-link--kept")).toBe(true);
    expect(kept.hasAttribute("inert")).toBe(true);
    expect(kept.getAttribute("aria-hidden")).toBe("true");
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

  // The person before the way into the app and the door before sign-out
  // are drawn the same way, each with a shape of its own.
  it("share their lines with the person and the door of sign-out", () => {
    const icons = [lineIcon("person"), lineIcon("sign-out")];
    for (const icon of icons) {
      expect(icon.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(icon.getAttribute("aria-hidden")).toBe("true");
      expect(icon.getAttribute("focusable")).toBe("false");
      expect(icon.getAttribute("fill")).toBe("none");
      expect(icon.getAttribute("stroke")).toBe("currentColor");
      expect(icon.getAttribute("stroke-width")).toBe(themeIcon("system").getAttribute("stroke-width"));
    }
    expect(icons.map((icon) => icon.getAttribute("class"))).toEqual(["line-icon line-icon--person", "line-icon line-icon--sign-out"]);
    expect(icons[0]?.querySelectorAll("circle")).toHaveLength(1);
    expect(icons[1]?.querySelectorAll("path")).toHaveLength(2);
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
