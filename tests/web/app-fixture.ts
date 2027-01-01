// What the tests of the screens share: an app around the played API, invented
// lines, stops and rides, and the hands of a visitor.
import { createTranslator } from "@turfer/i18n";
import { vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import type { App } from "../../apps/web/src/app.ts";
import { createSession } from "../../apps/web/src/sign-in.ts";
import { today } from "./invented.ts";
import { type PlayedApi, playedFetch, playedId } from "./played-api.ts";

export const { t } = createTranslator("nl");

export * from "./invented.ts";

// An app as main.ts makes it, around the played API. Where a screen goes
// next is kept, not followed. leave is what the router does once sign-in
// takes the place of the screen on show.
export function appAround(
  api: PlayedApi,
  { search = "", now = "08:15", day = today, leave = vi.fn() }: { search?: string; now?: string; day?: string; leave?: () => void } = {},
) {
  const fetch = playedFetch(api);
  const went: string[] = [];
  let ids = 0;
  // One client for the screens and for the account, as main.ts makes it.
  const client = createClient(fetch);
  const app: App = {
    t,
    locale: "nl",
    session: createSession(t, { fetch, account: client, navigate: vi.fn(), path: () => "/app/rides", search: () => "", setSearch: vi.fn(), storage: () => sessionStorage, signingIn: vi.fn(), leave, languages: () => ["nl-BE"] }),
    client,
    go: (address) => void went.push(address),
    search: () => search,
    today: () => day,
    now: () => now,
    newId: () => playedId(900 + ++ids),
  };
  return { app, went };
}

// On show for as long as a test runs.
export const still = () => true;

export const texts = (selector: string) => [...document.querySelectorAll(selector)].map((element) => element.textContent);

// A button or link by what it says: its name for a screen reader, or the
// words the eye sees, as Wis of a row whose name says which ride it wipes.
export function named(name: string, scope: ParentNode = document): HTMLElement {
  const found = [...scope.querySelectorAll<HTMLElement>("button, a")].find((control) => control.getAttribute("aria-label") === name || control.textContent === name);
  if (!found) throw new Error(`No button or link named ${name}`);
  return found;
}

// The field under a label, as a visitor finds it.
export function fieldOf(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll("label")].find((candidate) => candidate.textContent === label);
  const input = found ? document.getElementById(found.htmlFor) : null;
  if (!(input instanceof HTMLInputElement)) throw new Error(`No field labelled ${label}`);
  return input;
}

export function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export const submit = () => document.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

export const toast = () => document.querySelector(".toast");
export const dialog = () => document.querySelector("dialog");
