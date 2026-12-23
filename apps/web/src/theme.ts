// The theme follows the system unless the visitor chose one. A chosen theme
// stays in localStorage; System stores nothing. The inline script in
// index.html applies it before the page is drawn; this module changes it.
// Themes are a list that can grow. Dark (OLED), with a black background, is
// only ever a choice: the system knows light and dark.
import { themes, type Theme, type ThemeChoice } from "@turfer/core";

export type { ThemeChoice };

export const storageKey = "turfer.theme";

const isTheme = (value: unknown): value is Theme => themes.some((theme) => theme === value);

interface Preference {
  matches: boolean;
}

const systemPrefersLight = (): Preference => window.matchMedia("(prefers-color-scheme: light)");

function read(): string | null {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    // Storage can be blocked; the system then decides.
    return null;
  }
}

// A choice that the browser refused to store holds until the page closes.
let unsaved: ThemeChoice | null = null;

export function storedChoice(): ThemeChoice {
  if (unsaved !== null) return unsaved;
  const value = read();
  return isTheme(value) ? value : "system";
}

export function applyTheme(light: Preference = systemPrefersLight()): Theme {
  const choice = storedChoice();
  const theme = choice === "system" ? (light.matches ? "light" : "dark") : choice;
  document.documentElement.dataset["theme"] = theme;
  return theme;
}

export function chooseTheme(choice: ThemeChoice, light: Preference = systemPrefersLight()): Theme {
  try {
    if (choice === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, choice);
    unsaved = null;
  } catch {
    // Without storage the choice lasts until the page closes.
    unsaved = choice;
  }
  if (choice !== "system") {
    document.documentElement.dataset["theme"] = choice;
    return choice;
  }
  return applyTheme(light);
}

// How many themes the visitor picked on this page. A pick is newer than any
// answer that was on its way, such as the theme of the account after signing
// in: that answer compares the count from when it was asked, and gives way.
let picks = 0;

export const visitorPicks = (): number => picks;

// A theme the visitor picks, in the header of whichever screen.
export function pickTheme(choice: ThemeChoice, light: Preference = systemPrefersLight()): Theme {
  picks += 1;
  return chooseTheme(choice, light);
}

// While the visitor chose nothing, follow the system when it changes, such as
// at sunset.
export function followSystem(): void {
  const query = window.matchMedia("(prefers-color-scheme: light)");
  query.addEventListener("change", () => {
    if (storedChoice() === "system") applyTheme(query);
  });
}
