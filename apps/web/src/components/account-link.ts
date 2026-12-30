// The way into the app, in the header before the menu (one step less to
// sign in, Beslissingen 2026-12-31): for a visitor a link to sign in, for a
// signed-in Turfer a link to the rides, with a person before its words. A
// real link in the look of the menu's button, so it can be opened in a new
// tab and the router shows the screen without a reload. It changes nothing
// of signing in itself: that happens on the screen it opens. It names no
// one until phase 4 brings a name the Turfer chooses.
import { el } from "../dom.ts";
import { buttonLink } from "./button.ts";
import { lineIcon } from "./line-icon.ts";

export interface AccountLinkOptions {
  label: string;
  // An address of this site: /app for a visitor, /app/rides for a Turfer.
  href: string;
  // A person before the words, for someone who is signed in.
  person?: boolean;
  // The screen it leads to is on show: it says so to a screen reader.
  current?: boolean;
  // Only its place: while the page asks who is there, so the header does
  // not jump once it is known, and on sign-in, so the header stands as on
  // every other screen. It can be neither seen, reached nor heard.
  kept?: boolean;
}

export function accountLink({ label, href, person = false, current = false, kept = false }: AccountLinkOptions): HTMLAnchorElement {
  const link = buttonLink({ label, href, kind: "secondary", size: "compact" });
  link.classList.add("account-link");
  if (person) link.prepend(el("span", { class: "account-link__mark", attrs: { "aria-hidden": "true" } }, lineIcon("person")));
  if (current) link.setAttribute("aria-current", "page");
  if (kept) {
    link.classList.add("account-link--kept");
    link.setAttribute("inert", "");
    link.setAttribute("aria-hidden", "true");
  }
  return link;
}
