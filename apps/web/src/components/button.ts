// A button. One primary button per screen; secondary for the rest, danger for
// what wipes something, text for a small action in a row or in the header.
import { el } from "../dom.ts";

export interface ButtonOptions {
  label: string;
  kind?: "primary" | "secondary" | "danger" | "text";
  // Compact for a small action beside something else, such as "now".
  size?: "regular" | "compact";
  // As wide as the block it stands in.
  wide?: boolean;
  type?: "button" | "submit";
  disabled?: boolean;
  // What a screen reader says when the label alone is too short, such as "−".
  name?: string;
  onClick?: (event: MouseEvent) => void;
  // The form a submit button sends when it stands outside it, as the main
  // action of the page: Enter in a field of that form sends it too.
  form?: HTMLFormElement;
}

export function button({
  label,
  kind = "primary",
  size = "regular",
  wide = false,
  type = "button",
  disabled = false,
  name,
  onClick,
  form,
}: ButtonOptions): HTMLButtonElement {
  const classes = ["button", `button--${kind}`, size === "compact" && "button--compact", wide && "button--wide"];
  return el(
    "button",
    {
      class: classes.filter(Boolean).join(" "),
      attrs: { type, ...(disabled ? { disabled: "" } : {}), ...(name ? { "aria-label": name } : {}), ...(form ? { form: form.id } : {}) },
      ...(onClick ? { on: { click: onClick } } : {}),
    },
    label,
  );
}

export interface ButtonLinkOptions {
  label: string;
  // An address of this site, such as /app/rides or /.
  href: string;
  kind?: "primary" | "secondary" | "text";
  size?: "regular" | "compact";
  // For a link that goes back, as Back and a link that leaves a form
  // unsaved: the screen's own place, where it goes when the visitor came
  // from nowhere else. The router takes such a link as a step back in the
  // history where it can, and leads it along with a step to another visit
  // of the same screen (wayBack in router.ts).
  back?: string;
  // What a screen reader says when the label alone does not say enough,
  // such as Bewerk in a row: "Bewerk de rit van 21/12/2026 om 07:42". It
  // starts with the label, so a voice command with the words on show works.
  name?: string;
}

// Only an address of this site: a path that starts with one slash. Two
// slashes, or a backslash, a browser reads as another site. The router
// takes no other address as a way back (wayBack).
const ownAddress = /^\/(?![/\\])[^\s\\]*$/;
export const isOwnAddress = (href: string): boolean => ownAddress.test(href);

// The own place of each link that goes back, as buttonLink got it. The
// router leads such a link along from here (wayBack), never from what the
// page says now, which a script could have changed.
const ownPlaces = new WeakMap<HTMLAnchorElement, string>();
export const ownPlaceOf = (link: HTMLAnchorElement): string | undefined => ownPlaces.get(link);

// A link that looks like a button: for going to another screen, where a
// button does something on this one. It stays a real link, so it can be
// opened in a new tab, and the router shows the screen without a reload.
export function buttonLink({ label, href, kind = "primary", size = "regular", back, name }: ButtonLinkOptions): HTMLAnchorElement {
  for (const address of [href, ...(back === undefined ? [] : [back])]) {
    if (!isOwnAddress(address)) throw new Error(`A button link goes to an address of this site, not ${address}`);
  }
  const classes = ["button", `button--${kind}`, size === "compact" && "button--compact"];
  // The attribute only marks the link for the router; its own place stays here.
  const link = el("a", { class: classes.filter(Boolean).join(" "), attrs: { href, ...(back === undefined ? {} : { "data-back": "" }), ...(name ? { "aria-label": name } : {}) } }, label);
  if (back !== undefined) ownPlaces.set(link, back);
  return link;
}

// While a button waits for the server it says so and takes no second click.
export function setBusy(target: HTMLButtonElement, busy: boolean): void {
  target.disabled = busy;
  if (busy) target.setAttribute("aria-busy", "true");
  else target.removeAttribute("aria-busy");
}

// Buttons that start the same thing, of which one may work at a time, such
// as registering with a password and registering with Google on the screen
// to register. Two starts with Google would lay two state cookies of the
// same name over each other (CodeRabbit on turfer#114); across screens, a
// newer start stops the one before it (startWithGoogle in sign-in.ts).
// While one works it says it is busy and the others wait, without saying
// so; when it fails, all are ready again. So are they when the browser
// brings the page back with Back after the start took it elsewhere, as it
// was before it left: buttons off. A start still waiting for its answer
// keeps them off, Back or not: a browser may keep loading it while the page
// is away, and the answer still comes (the first external review of
// turfer#117: a registration sent twice).
export interface OneAtATime {
  // Starts the pressed one, unless one of them is off already: then false.
  start: (pressed: HTMLButtonElement) => boolean;
  // The start failed: all are ready again.
  failed: () => void;
  // The start took the browser elsewhere, as to Google: Back may bring the
  // page back as it was, and then all are ready again.
  left: () => void;
}

// The group of each button, for Back, held no longer than the button: a
// group whose buttons left the page goes with them, and so does all they
// hold, such as a form with its password (the first external review of
// turfer#117). Back readies only a group whose start left.
const groupOf = new WeakMap<HTMLButtonElement, readonly HTMLButtonElement[]>();
const away = new WeakSet<readonly HTMLButtonElement[]>();
let hearingBack = false;

function ready(buttons: readonly HTMLButtonElement[]) {
  for (const each of buttons) setBusy(each, false);
}

// Made once, outside oneAtATime: a listener made inside it would hold the
// buttons of its first call, and all they hold, as long as the page lives.
function readyAgain(event: PageTransitionEvent) {
  if (!event.persisted) return;
  for (const each of document.querySelectorAll("button")) {
    const group = groupOf.get(each);
    if (group && away.delete(group)) ready(group);
  }
}

export function oneAtATime(...buttons: HTMLButtonElement[]): OneAtATime {
  for (const each of buttons) groupOf.set(each, buttons);
  if (!hearingBack) {
    hearingBack = true;
    window.addEventListener("pageshow", readyAgain);
  }
  return {
    start(pressed) {
      if (buttons.some((each) => each.disabled)) return false;
      for (const each of buttons) each.disabled = true;
      setBusy(pressed, true);
      return true;
    },
    failed: () => {
      away.delete(buttons);
      ready(buttons);
    },
    left: () => void away.add(buttons),
  };
}

// Turns the main action red while what it does cannot be undone, and back:
// the import while it replaces a ride of one's own. Its words stay the same.
export function setKind(target: HTMLButtonElement, kind: "primary" | "danger"): void {
  target.classList.remove("button--primary", "button--danger");
  target.classList.add(`button--${kind}`);
}

// The cross that closes something, such as a message: drawn by Turfer, the
// same in every theme, with a name for a screen reader.
export function closeButton({ name, onClick }: { name: string; onClick: () => void }): HTMLButtonElement {
  return el("button", { class: "button button--close", attrs: { type: "button", "aria-label": name }, on: { click: onClick } });
}

// Buttons that belong together. The main action always comes first, on every
// screen and in every dialog, and there is at most one. A link that looks
// like a button counts as one.
// A file button (file-button.ts) stands in a row as a secondary button.
export function buttonRow(...buttons: (HTMLButtonElement | HTMLAnchorElement | HTMLSpanElement)[]): HTMLElement {
  const main = buttons.filter((candidate) => candidate.classList.contains("button--primary"));
  if (main.length > 1) throw new Error("A row of buttons has one main action");
  return el("div", { class: "button-row" }, ...main, ...buttons.filter((candidate) => !main.includes(candidate)));
}
