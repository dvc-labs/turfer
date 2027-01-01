// What the stylesheets do so the page looks the same in Chromium, Firefox and
// WebKit (Safari), also on a phone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../../apps/web/src/styles/${file}`, import.meta.url), "utf8");
const rule = (css: string, selector: string) =>
  new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? "";

// The rules of a stylesheet outside and inside the media query for who does
// not mind motion: what moves stands only inside.
const motion = "@media (prefers-reduced-motion: no-preference)";
function split(css: string): { still: string; moving: string } {
  let still = css;
  let moving = "";
  for (let at = still.indexOf(motion); at !== -1; at = still.indexOf(motion)) {
    const open = still.indexOf("{", at);
    let depth = 1;
    let end = open + 1;
    for (; depth > 0; end++) depth += still[end] === "{" ? 1 : still[end] === "}" ? -1 : 0;
    moving += still.slice(open + 1, end - 1);
    still = still.slice(0, at) + still.slice(end);
  }
  return { still, moving };
}
// A rule inside a media query is indented.
const nested = (css: string, selector: string) =>
  new RegExp(`(^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? "";

describe("styles across browsers", () => {
  // On iOS, 100vh counts the address bar that slides away, so the footnote
  // fell just below the screen. dvh is the height you see.
  // A short screen, such as sign-in, stands in the middle of the page, and
  // its content in the middle of its column (Beslissingen 2026-12-30): on a
  // wide screen it hung on the left of a column that stood in the middle.
  it("centre the content of a short screen in its column", () => {
    const layout = read("layout.css");
    expect(rule(layout, ".page-main--centred .title-block")).toMatch(/justify-items:\s*center;/);
    expect(rule(layout, ".page-main--centred .page-content")).toMatch(/align-items:\s*center;/);
    expect(rule(layout, ".page-main--centred .page-content")).toMatch(/text-align:\s*center;/);
    expect(rule(layout, ".page-main--centred .button-row")).toMatch(/justify-content:\s*center;/);
  });

  it("make the page as tall as the visible screen", () => {
    expect(rule(read("base.css"), "body")).toMatch(/min-height:\s*var\(--screen\)/);
    expect(read("scale.css")).toMatch(/--screen:\s*100dvh;/);
  });

  // iOS enlarges text by itself when a phone is turned sideways.
  it("keep iOS from resizing text", () => {
    expect(rule(read("base.css"), "html")).toMatch(/text-size-adjust:\s*var\(--full\)/);
  });

  // Older Safari, Firefox and Chrome do not pass variables down to ::backdrop,
  // so its colour is a variable on ::backdrop itself.
  it("give the backdrop of a dialog a colour of its own", () => {
    expect(rule(read("tokens.css"), "::backdrop")).toMatch(/--backdrop:\s*#[0-9a-f]{6}/i);
    expect(rule(read("components.css"), ".dialog::backdrop")).toMatch(/background:\s*var\(--backdrop\)/);
  });

  // A coloured stripe along one side of a box reads as generic, made by a
  // machine. Messages are flat blocks, as in the prototype.
  it("draw a message without a stripe along its side, and without a shadow", () => {
    const blocks = read("components.css");

    expect(blocks).not.toMatch(/border-(left|inline-start)(-color)?\s*:/);
    expect(rule(blocks, ".toast")).not.toMatch(/shadow|gradient/);
    expect(blocks).not.toMatch(/\.notice/);
  });

  // A block in the style of the theme, with a line round it, so it stands
  // out without the light block that the colours of the page turned around
  // gave every dark theme.
  it("draw the toast as a block in the style of the theme", () => {
    const toast = rule(read("components.css"), ".toast");

    expect(toast).toMatch(/background:\s*var\(--message\)/);
    expect(toast).toMatch(/color:\s*var\(--on-message\)/);
    expect(toast).toMatch(/position:\s*fixed/);
  });

  it("draw the big title flat: dark letters on a yellow block, no outline or shadow", () => {
    const h1 = rule(read("components.css"), ".title--display");

    expect(h1).toMatch(/background:\s*var\(--title\)/);
    expect(h1).toMatch(/color:\s*var\(--on-title\)/);
    expect(h1).not.toMatch(/text-stroke|text-shadow|box-shadow|gradient/);
  });
});

// The same look for the same thing, whatever the block.
describe("styles of the shared blocks", () => {
  const blocks = read("components.css");

  it("show what is chosen as a block in the accent, in every list", () => {
    for (const selector of [
      ".choice-group__option input:checked + label",
      ".select__option input:checked + label,\n.combobox__list [role=\"option\"][aria-selected=\"true\"]",
      ".month-grid__day--chosen",
    ]) {
      expect(rule(blocks, selector), selector).toMatch(/background:\s*var\(--accent\)/);
      expect(rule(blocks, selector), selector).toMatch(/color:\s*var\(--on-accent\)/);
    }
  });

  // A day with rides is no day that was picked: in the calendar of the rides
  // both can be on show at once, so each has a look of its own. A day that
  // is both stays the block in the accent, with its count of rides.
  it("give a day with rides a look of its own, apart from the day that was picked", () => {
    const marked = rule(blocks, ".month-grid__day--marked");

    expect(marked).toMatch(/background:\s*var\(--deep\)/);
    expect(marked).toMatch(/border-color:\s*var\(--text-soft\)/);
    expect(marked).toMatch(/font-weight:\s*var\(--weight-display\)/);
    expect(marked).not.toMatch(/var\(--accent\)/);
    expect(blocks.indexOf(".month-grid__day--chosen {")).toBeGreaterThan(blocks.indexOf(".month-grid__day--marked {"));
  });

  // The sentence of an empty state shows with its title (L2 of the UI review
  // of 3.9a): its selector stood before the comment of the loading state and
  // shared its rule, so it waited 0.3 s and was laid out as a ring.
  it("show the sentence of an empty state with its title, never after a wait", () => {
    const css = read("components.css");
    const loading = new RegExp(`(?:^|\\n)([^{}]*)\\.loading-state\\s*\\{`).exec(css)?.[1] ?? "";
    expect(loading).not.toMatch(/empty-state/);
    expect(rule(css, ".empty-state p")).toMatch(/color:\s*var\(--text-soft\)/);
    expect(rule(css, ".empty-state p")).not.toMatch(/animation|display/);
    expect(rule(css, ".empty-state :is(h2, h3)")).toMatch(/font-size:\s*var\(--text-xl\)/);
  });

  // Today keeps its blue edge, also on a day with rides or the day that was
  // picked (L1 of the UI review of 3.9a): a border of its own lost to the
  // border of a day with rides, which comes later. As in the artefact, it is
  // an outline, which no other look of a day sets.
  it("mark today with a blue edge of its own, also on a day with rides or the day picked", () => {
    // Not while the keyboard is on it: the ring of the keyboard shows then,
    // or today looked the same with and without it (CodeRabbit on #104).
    const today = rule(blocks, ".month-grid__day--today:not(:focus-visible)");
    expect(today).toMatch(/outline:\s*var\(--border-strong\) solid var\(--focus\);/);
    expect(today).not.toMatch(/(^|[\s;])border(-[a-z]+)*\s*:/);
    for (const look of [".month-grid__day--marked", ".month-grid__day--chosen"]) expect(rule(blocks, look), look).not.toMatch(/outline/);
  });

  // Narrow columns, and pairs of them (wish (d)): a pair stands beside the
  // other once two pairs of narrow columns fit, so four cards stand in a row
  // or two by two, never three and one. Tiles two by two on a card.
  it("set narrow columns, pairs of them, and tiles two by two", () => {
    expect(rule(blocks, ".columns--narrow")).toMatch(/grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(var\(--full\), var\(--column-narrow\)\), 1fr\)\);/);
    expect(rule(blocks, ".columns--pairs")).toMatch(/grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(var\(--full\), calc\(2 \* var\(--column-narrow\) \+ var\(--flow\)\)\), 1fr\)\);/);
    expect(blocks).toMatch(/\.tile-grid--two\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  });

  // A field stays as wide as a form, also where it stands on its own in a
  // card of the full width, as the search of the stops (L5 of the UI review
  // of 3.9a: 1168 px on a desktop).
  it("keep a field as wide as a form at most", () => {
    expect(rule(blocks, ".field,\n.field__body")).toMatch(/max-width:\s*var\(--content-width\);/);
  });

  // The line that joins two stops runs under both, never over the number
  // of the stop before it.
  it("lay each stop of the line over the line that joins it", () => {
    expect(rule(blocks, ".route-line__dot")).toMatch(/z-index:\s*var\(--layer-raised\)/);
    expect(rule(blocks, ".route-line__stop:not(:nth-child(5n + 1))::before")).not.toMatch(/z-index/);
  });

  it("make a button and a field equally tall, and a compact control never too small to tap", () => {
    expect(rule(blocks, ".button")).toMatch(/min-height:\s*var\(--control\)/);
    expect(rule(blocks, ".field input,\n.select__button")).toMatch(/min-height:\s*var\(--control\)/);
    expect(rule(blocks, ".button--compact")).toMatch(/min-height:\s*var\(--control-compact\)/);
    expect(rule(blocks, ".button--compact::after,\n.choice-group__option label::after")).toMatch(/var\(--touch\)/);
  });

  // A wide screen is used: the page is wide, blocks stand side by side as
  // soon as two fit, and a line of text stays as wide as reads well.
  it("use the width of a wide screen without stretching a line of text", () => {
    const layout = read("layout.css");

    expect(rule(layout, ".page-main")).toMatch(/max-width:\s*var\(--page-width\)/);
    expect(rule(layout, ".page-header")).toMatch(/max-width:\s*var\(--page-width\)/);
    expect(rule(layout, ".page-main--centred")).toMatch(/max-width:\s*var\(--content-width\)/);
    expect(rule(blocks, ".columns")).toMatch(/repeat\(auto-fit,\s*minmax\(min\(var\(--full\),\s*var\(--column-width\)\),\s*1fr\)\)/);
    // Side by side they are equally tall: two cards then have one outline.
    expect(rule(blocks, ".columns")).not.toMatch(/align-items/);
    expect(rule(blocks, ".text,\n.hint,\n.title-block__subtitle,\n.form,\n.empty-state")).toMatch(
      /max-width:\s*var\(--content-width\)/,
    );
  });

  // One space between blocks: between tiles, between cards side by side and
  // between the blocks of a page. With two spaces the edges of four tiles
  // missed those of the two cards under them by 2 pixels in the middle. A
  // phone on its side has less room: --flow is 8 pixels there, for all.
  it("keep one space between blocks, so that every edge lines up", () => {
    const layout = read("layout.css");

    expect(rule(layout, ".page-content")).toMatch(/gap:\s*var\(--flow\);/);
    for (const selector of [".tile-grid", ".columns", ".stack"]) {
      expect(rule(blocks, selector), selector).toMatch(/gap:\s*var\(--flow\);/);
    }
  });

  // Every block on a screen has the same rounding: a tile has the corner of
  // a card and a dialog, also on a card.
  it("give a tile the corner of a card", () => {
    for (const selector of [".tile", ".card"]) {
      expect(rule(blocks, selector), selector).toMatch(/border-radius:\s*var\(--radius-large\);/);
    }
    expect(blocks).not.toMatch(/\.card \.tile\s*\{[^}]*border-radius/);
  });

  // A message that stays takes room at the end of the page and sticks to
  // the bottom of the screen: it covers nothing, as the one that goes away
  // by itself does for a few seconds.
  it("keep a message that stays from covering the page", () => {
    expect(rule(blocks, ".toast--stays")).toMatch(/position:\s*sticky/);
    expect(rule(blocks, ".toast--stays")).toMatch(/bottom:\s*var\(--space-5\)/);
    expect(rule(blocks, ".toast")).toMatch(/bottom:\s*var\(--space-5\)/);
  });

  // A colour accent per kind: a line all round and a mark, in the signal
  // colours that read on the block of a message. Never a stripe along one
  // side.
  it("give a message of each kind its colour, as a line all round and a mark", () => {
    for (const kind of ["success", "warning", "error"]) {
      const colour = kind === "success" ? "good" : kind;
      expect(rule(blocks, `.toast--${kind}`), kind).toMatch(new RegExp(`--kind:\\s*var\\(--message-${colour}\\)`));
    }
    // A plain message has the same line, in a neutral colour.
    expect(rule(blocks, ".toast")).toMatch(/border:\s*var\(--border-strong\) solid var\(--kind, var\(--message-line\)\)/);
    expect(rule(blocks, ".toast__mark")).toMatch(/background:\s*var\(--kind\)/);
    expect(rule(blocks, ".toast__mark")).toMatch(/color:\s*var\(--message\)/);
  });

  // The action goes under the text when there is no room beside it, so the
  // text is never squeezed into a narrow column.
  // The signs are drawn with the same line as the cross, not typed: a
  // letter sits where its letter type puts it, never quite in the middle.
  it("draw the signs of a message with one line width", () => {
    for (const selector of [".toast__mark--alert::before,\n.toast__mark--alert::after", ".button--close::before,\n.button--close::after"]) {
      expect(rule(blocks, selector), selector).toMatch(/var\(--border-strong\)/);
      expect(rule(blocks, selector), selector).not.toMatch(/content:\s*"[^"]/);
    }
    expect(rule(blocks, ".toast__mark--check::before")).toMatch(/var\(--border-strong\) solid currentColor/);
  });

  // Every part of a message is as tall as the cross on the first line, so
  // the mark, the text, an action and the cross stand on one line.
  it("set the parts of a message on one line", () => {
    expect(rule(blocks, ".toast__mark")).toMatch(/margin-block:\s*calc\(\(var\(--touch\) - var\(--space-5\)\) \/ 2\)/);
    expect(rule(blocks, ".toast__text")).toMatch(/padding-block:\s*calc\(\(var\(--touch\) - var\(--text-m\) \* var\(--leading-text\)\) \/ 2\)/);
    expect(rule(blocks, ".toast__body")).toMatch(/align-items:\s*baseline/);
  });

  it("let the action of a message go under its text", () => {
    expect(rule(blocks, ".toast__body")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(blocks, ".toast")).toMatch(/max-width:\s*var\(--message-width\)/);
    expect(read("scale.css")).toMatch(/--message-width:\s*30rem;/);
  });

  // The cross is drawn by Turfer: two lines, the same in every theme.
  it("draw the cross that closes a message", () => {
    expect(rule(blocks, ".button--close::before,\n.button--close::after")).toMatch(/background:\s*currentColor/);
    expect(rule(blocks, ".button--close")).toMatch(/width:\s*var\(--touch\)/);
  });

  // Two fields side by side line up their controls, however long their
  // labels: a field spans two rows of the form as a subgrid, its label and
  // the rest, so the label of one row is as tall as the tallest label of
  // that row (M2 of the UI review of 3.9a: a label on two lines put the two
  // delays 21 px apart). Two rows, not four: an empty row of a hint or an
  // error would add the gap of the form under every field.
  it("line up the controls of the fields side by side in a form", () => {
    const wide = /@media \(min-width: 560px\) \{([\s\S]*?)\n\}/g;
    const blocks = [...read("components.css").matchAll(wide)].map((match) => match[1] ?? "").join("\n");
    const field = nested(blocks, ".form__fields > .field");
    expect(field).toMatch(/grid-row:\s*span 2;/);
    expect(field).toMatch(/grid-template-rows:\s*subgrid;/);
    expect(field).toMatch(/row-gap:\s*var\(--space-1\);/);
  });

  // Text at 200 % on an iPhone SE (M3 of the UI review of 3.9a): titles
  // such as Statistieken and Terugverdienen and a long stop name stuck out
  // up to 445 px, the count of a card beside its title, the name Turfer in
  // its yellow block, and Volgende of the pager. All of it wraps within the
  // screen, without a breakpoint of its own.
  it("break a title within the screen, by syllable where the language allows", () => {
    const components = read("components.css");
    // And the words of a box to tick: "gebruiksvoorwaarden" stuck out of the
    // screen to register by 59 px (step 4.1).
    for (const selector of [".title", ".section-header h2", ".tile__label,\n.tile__detail", ".check label"]) {
      expect(rule(components, selector), selector).toMatch(/overflow-wrap:\s*anywhere;/);
      expect(rule(components, selector), selector).toMatch(/hyphens:\s*auto;/);
    }
    expect(rule(components, ".section-header")).toMatch(/flex-wrap:\s*wrap;/);
    expect(rule(components, ".title-block")).toMatch(/min-width:\s*0;/);
  });

  // While a form is on its way, what it holds waits as a button that waits
  // (setSending in form.ts): faded, with no pointer that offers a change.
  it("fades what a form holds while it is on its way, as a button that waits", () => {
    const components = read("components.css");
    const holding = rule(components, ".field input[readonly],\n.choice-group__option input:disabled + label,\n.check__input:disabled,\n.check__input:disabled + label");
    expect(holding).toMatch(/opacity:\s*var\(--faded\);/);
    expect(holding).toMatch(/cursor:\s*default;/);
    expect(rule(components, ".button:disabled")).toMatch(/opacity:\s*var\(--faded\);/);
  });

  // The header wraps within itself: the menu goes under the name, still at
  // the far end. The name itself never breaks.
  // The way into the app and the menu stay together at the far end, and wrap
  // within themselves on the narrowest phone with large text.
  it("let the header wrap, with the menu at the far end, and never break the name", () => {
    const layout = read("layout.css");
    expect(rule(layout, ".page-header")).toMatch(/flex-wrap:\s*wrap;/);
    expect(rule(layout, ".page-header__end")).toMatch(/margin-inline-start:\s*auto;/);
    expect(rule(layout, ".page-header__end")).toMatch(/flex-wrap:\s*wrap;/);
    expect(rule(layout, ".page-header__end")).toMatch(/justify-content:\s*flex-end;/);
    expect(rule(layout, ".brand")).not.toMatch(/overflow-wrap|word-break/);
  });

  // The name in the header is a link to the home page, 28 px high: it gets
  // the edge of a compact button for a finger, as tall as a touch, without
  // making the header taller (A4 of the menu review of 3.9a).
  it("give the name in the header the edge of a full touch", () => {
    const layout = read("layout.css");
    expect(rule(layout, ".brand")).toMatch(/position:\s*relative;/);
    expect(rule(layout, ".brand::after")).toMatch(/inset-block:\s*calc\(\(var\(--leading-title\) \* var\(--text-xl\) - var\(--touch\)\) \/ 2\);/);
    expect(rule(layout, ".brand::after")).toMatch(/content:\s*"";/);
  });

  // The way into the app is as wide in every state: both faces in one cell,
  // the other one unseen, its words from its own attribute (CodeRabbit on
  // #108: the header moved once it was known who is there).
  it("keep the way into the app as wide in every state", () => {
    const components = read("components.css");
    expect(rule(components, ".account-link")).toMatch(/display:\s*inline-grid;/);
    expect(rule(components, ".account-link__face")).toMatch(/grid-area:\s*1 \/ 1;/);
    expect(rule(components, ".account-link__face--room")).toMatch(/visibility:\s*hidden;/);
    expect(rule(components, ".account-link__face--room::after")).toMatch(/content:\s*attr\(data-room\);/);
  });

  // Sign-out in the menu is a row like the choices of the theme: as tall as
  // a touch, the same size of letters (A5 of the menu review of 3.9a).
  it("draw an action in the menu as a row like the themes", () => {
    const components = read("components.css");
    const action = rule(components, ".menu__action");
    const choice = rule(components, ".choice-group--list .choice-group__option label");
    for (const property of ["min-height", "font-size", "gap", "border-radius"]) {
      const value = (css: string) => new RegExp(`${property}:\\s*([^;]+);`).exec(css)?.[1];
      expect(value(action), property).toBe(value(choice));
    }
  });

  // The panel of the menu is never higher than the room its button names,
  // to the bottom of the screen, and scrolls in itself (A2 of the menu
  // review of 3.9a): on an iPhone SE turned sideways Dark (OLED) fell below
  // the screen. A few rows always show, also on the lowest screen.
  it("keep the panel of the menu on the screen, scrolling in itself", () => {
    const panel = rule(read("components.css"), ".menu__panel.popup");
    expect(panel).toMatch(/max-height:\s*max\(calc\(var\(--menu-room, var\(--screen\)\) - var\(--page-edge\)\), calc\(3 \* var\(--touch\)\)\);/);
    expect(panel).toMatch(/overflow-y:\s*auto;/);
    expect(panel).toMatch(/overscroll-behavior:\s*contain;/);
  });

  // The bus of the artefact (wish (e) of the UI review of 3.9a) rocks,
  // drives on and pops the stops it passes, only for who does not mind
  // motion; for anyone else it is set off nowhere and stands still.
  it("move the bus only for who does not mind motion", () => {
    const { still, moving } = split(read("components.css"));
    for (const selector of [".route-line__drawing", ".route-line__bus--driving", ".route-line__stop--pop .route-line__dot", ".route-line__bus--setting-off"]) {
      expect(nested(still, selector), selector).not.toMatch(/animation|visibility/);
    }
    expect(nested(moving, ".route-line__drawing")).toMatch(/animation:\s*route-line-rock calc\(var\(--bus-rock-time\) \/ 2\) ease-in-out infinite alternate;/);
    // A stretch to the next stop at a time, slowing down at each stop.
    expect(nested(moving, ".route-line__bus--driving")).toMatch(/animation:\s*route-line-hop calc\(var\(--bus-hop\) \* var\(--hop-share\)\) ease-in-out both;/);
    expect(nested(moving, ".route-line__stop--pop .route-line__dot")).toMatch(/animation:\s*route-line-pop var\(--stop-pop\) cubic-bezier\(0\.34, 1\.56, 0\.64, 1\);/);
    expect(nested(moving, ".route-line__bus--setting-off")).toMatch(/visibility:\s*hidden;/);
    expect(still).toMatch(/@keyframes route-line-hop\s*\{\s*from\s*\{\s*translate:\s*var\(--hop-from-x\) var\(--hop-from-y\);\s*\}\s*to\s*\{\s*translate:\s*var\(--hop-to-x\) var\(--hop-to-y\);/);
  });

  it("keep the name Turfer in its yellow block as wide as a narrow phone at most", () => {
    expect(read("scale.css")).toMatch(/--text-display:\s*clamp\(min\(3rem, 26vw\),/);
  });

  it("let the pager wrap, with its buttons at the ends", () => {
    const components = read("components.css");
    expect(rule(components, ".pager")).toMatch(/flex-wrap:\s*wrap;/);
    expect(rule(components, ".pager > :last-child")).toMatch(/margin-inline-start:\s*auto;/);
  });

  it("show that a button is off", () => {
    expect(rule(blocks, ".button:disabled")).toMatch(/opacity:\s*var\(--faded\)/);
  });

  // The triangle of a details element and the box of a checkbox differ per
  // browser: Turfer draws its own.
  it("draw the mark of a disclosure and the switch itself", () => {
    expect(rule(blocks, ".disclosure summary")).toMatch(/list-style:\s*none/);
    expect(rule(blocks, ".toggle__input")).toMatch(/appearance:\s*none/);
  });
});

// What the page shows while it waits for Turfer, and how what follows comes in.
describe("styles of waiting", () => {
  // A wait that is over within a moment shows nothing: a ring that flashes
  // for a split second only makes the page restless. That holds whatever the
  // visitor thinks of motion, as it moves nothing.
  it("show the ring only once the wait lasts a moment", () => {
    const { still } = split(read("components.css"));

    const loading = nested(still, ".loading-state");
    expect(loading).toMatch(/animation-name:\s*loading-wait;/);
    expect(loading).toMatch(/animation-delay:\s*var\(--wait\);/);
    expect(loading).toMatch(/animation-fill-mode:\s*both;/);
    expect(loading).not.toMatch(/animation-duration/);
    expect(still).toMatch(/@keyframes loading-wait\s*\{\s*from\s*\{\s*visibility:\s*hidden;\s*\}\s*\}/);
    expect(read("scale.css")).toMatch(/--wait:\s*0\.3s;/);
  });

  // The ring turns, and the text is for a screen reader alone, only for who
  // does not mind motion. Who asked for less motion sees a ring that stands
  // still, with the text beside it, so the page still says that it waits.
  it("turn the ring only for who does not mind motion, and shows the text to anyone else", () => {
    const { still, moving } = split(read("components.css"));

    expect(nested(still, ".loading-state__spinner")).not.toMatch(/animation/);
    expect(nested(still, ".loading-state__text")).not.toMatch(/clip-path/);
    expect(nested(moving, ".loading-state__spinner")).toMatch(/animation:\s*loading-turn var\(--spin\) linear infinite/);
    expect(nested(moving, ".loading-state__text")).toMatch(/clip-path:\s*inset\(var\(--half\)\)/);
    expect(still).toMatch(/@keyframes loading-turn\s*\{\s*to\s*\{\s*transform:\s*rotate\(var\(--full-turn\)\);\s*\}\s*\}/);
  });

  // Flat and the same shape in every theme: a ring in the colour of a
  // control's edge, with a quarter in Turfer's yellow.
  it("draw a flat ring with a quarter in the accent", () => {
    const ring = nested(split(read("components.css")).still, ".loading-state__spinner");

    expect(ring).toMatch(/border:\s*var\(--spinner-line\) solid var\(--muted\)/);
    expect(ring).toMatch(/border-block-start-color:\s*var\(--accent\)/);
    expect(ring).toMatch(/border-radius:\s*var\(--radius-round\)/);
    expect(ring).not.toMatch(/shadow|gradient/);
  });

  // A page that waits shows nothing else, so its ring stands in the middle.
  it("stand the ring of a page that waits in the middle", () => {
    expect(nested(read("components.css"), ".page-main--centred > .page-content > .loading-state:only-child")).toMatch(/justify-content:\s*center/);
  });

  // What follows a wait comes in gently, only for who does not mind motion.
  it("let the content of a page come in gently after a wait", () => {
    const { still, moving } = split(read("layout.css"));

    expect(nested(still, ".page-main--appear")).toBe("");
    expect(nested(moving, ".page-main--appear")).toMatch(/animation:\s*page-appear var\(--duration\) ease-out/);
    expect(still).toMatch(/@keyframes page-appear\s*\{\s*from\s*\{\s*opacity:\s*0;\s*\}\s*\}/);
  });
});
