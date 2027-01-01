// @vitest-environment happy-dom
// The blocks that give a screen its shape and its text: title block, section
// header, card, tile, list, disclosure, text, link, line badge, pill, reward
// badge, button row, form, loading state and message dialog. Each one has the
// role and the name a screen reader needs.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { themes } from "@turfer/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { button, buttonLink, buttonRow, isOwnAddress, oneAtATime, ownPlaceOf, setBusy } from "../../apps/web/src/components/button.ts";
import { card } from "../../apps/web/src/components/card.ts";
import { messageDialog } from "../../apps/web/src/components/dialog.ts";
import { disclosure, disclosureButton } from "../../apps/web/src/components/disclosure.ts";
import { field } from "../../apps/web/src/components/field.ts";
import { form, formWide } from "../../apps/web/src/components/form.ts";
import { lineBadge, setLineColour } from "../../apps/web/src/components/line-badge.ts";
import { controlsIn, focusStays, heldAt, heldHeading, keepingFocus, list, listRow, pager, rowButton, rowLink } from "../../apps/web/src/components/list.ts";
import { loadingState } from "../../apps/web/src/components/loading-state.ts";
import { palette, themeColours } from "../../apps/web/src/components/palette.ts";
import { pill } from "../../apps/web/src/components/pill.ts";
import { openGoal, progressList } from "../../apps/web/src/components/progress-list.ts";
import { ranking } from "../../apps/web/src/components/ranking.ts";
import { sectionHeader, subheading } from "../../apps/web/src/components/section.ts";
import { columns, hint, label, link, region, row, setHint, sign, stack, text } from "../../apps/web/src/components/text.ts";
import { realTime } from "../../apps/web/src/components/real-time.ts";
import { progressBar, tile, tileGrid } from "../../apps/web/src/components/tile.ts";
import { titleBlock } from "../../apps/web/src/components/title-block.ts";
import { el } from "../../apps/web/src/dom.ts";

beforeEach(() => document.body.replaceChildren());

describe("title block", () => {
  it("has the one h1 of the screen, with a label above and a line below", () => {
    const block = titleBlock({ label: "December 2026", title: "Ritten", subtitle: "12 ritten deze maand" });

    expect(block.querySelectorAll("h1")).toHaveLength(1);
    expect(block.querySelector("h1")?.textContent).toBe("Ritten");
    expect(block.querySelector("h1")?.className).toBe("title");
    expect([...block.children].map((child) => child.textContent)).toEqual(["December 2026", "Ritten", "12 ritten deze maand"]);
  });

  // The yellow block is for the name Turfer alone.
  it("draws the name as the yellow block only when asked", () => {
    expect(titleBlock({ title: "Turfer", display: true }).querySelector("h1")?.className).toBe("title title--display");
  });
});

describe("section header", () => {
  it("is an h2, with a count beside it", () => {
    const header = sectionHeader({ title: "Ritten", count: "12" });

    expect(header.querySelector("h2")?.textContent).toBe("Ritten");
    expect(header.querySelector(".section-header__count")?.textContent).toBe("12");
  });

  it("has an h3 for a part of a section", () => {
    expect(subheading("Lijnen").tagName).toBe("H3");
  });
});

describe("card", () => {
  it("is a section named by its title", () => {
    const rides = card({ title: "Ritten", count: "3", children: [text("Inhoud")] });
    document.body.append(rides);

    expect(rides.tagName).toBe("SECTION");
    expect(document.getElementById(rides.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Ritten");
    expect(rides.querySelector("p.text")?.textContent).toBe("Inhoud");
  });

  it("is a plain block without a title", () => {
    expect(card({ children: [] }).tagName).toBe("DIV");
  });
});

describe("tile", () => {
  it("is a term with its figure, and a line of detail", () => {
    const grid = tileGrid([tile({ label: "Ritten", value: "12", of: "/ 15", detail: "minimum 10" })]);

    expect(grid.tagName).toBe("DL");
    expect(grid.querySelector("dt")?.textContent).toBe("Ritten");
    expect([...grid.querySelectorAll("dd")].map((dd) => dd.textContent)).toEqual(["12 / 15", "minimum 10"]);
  });

  // The detail of a tile can name a ride by its stops, with the arrow
  // drawn by the sign block.
  it("takes a detail with a sign between its words", () => {
    const shown = tile({ label: "Langste rit", value: "1 u 15 min", detail: ["Haven ", sign("→", "naar"), " Molenwijk"] });

    expect(shown.querySelector(".tile__detail")?.textContent).toBe("Haven →naar Molenwijk");
    expect(shown.querySelector(".tile__detail .sign__shown")?.textContent).toBe("→");
  });

  it("can show how far along something is, as a bar with a name and a value", () => {
    const bar = progressBar({ value: 0.42, label: "Terugverdiend" });

    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-label")).toBe("Terugverdiend");
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(bar.style.getPropertyValue("--progress")).toBe("42%");
  });

  it("keeps a bar between empty and full", () => {
    expect(progressBar({ value: 1.4, label: "x" }).getAttribute("aria-valuenow")).toBe("100");
    expect(progressBar({ value: -1, label: "x" }).getAttribute("aria-valuenow")).toBe("0");
  });
});

describe("list", () => {
  it("is a real list, ordered when the order matters", () => {
    const rides = list({ label: "Ritten", ordered: true, items: [listRow({ title: "Gent Zuid naar Korenmarkt" })] });

    expect(rides.tagName).toBe("OL");
    expect(rides.getAttribute("aria-label")).toBe("Ritten");
    expect(rides.querySelectorAll("li")).toHaveLength(1);
    expect(list({ items: [] }).tagName).toBe("UL");
  });

  it("gives a row a lead, a title, a line of detail and its actions", () => {
    const wipe = button({ label: "Wis", kind: "text", size: "compact" });
    const item = listRow({ lead: "21 dec", title: "Gent Zuid naar Korenmarkt", meta: "07:42 · 3,1 km", actions: [wipe] });

    expect(item.tagName).toBe("LI");
    expect(item.querySelector(".list-row__lead")?.textContent).toBe("21 dec");
    expect(item.querySelector(".list-row__title")?.textContent).toBe("Gent Zuid naar Korenmarkt");
    expect(item.querySelector(".list-row__meta")?.textContent).toBe("07:42 · 3,1 km");
    expect(item.querySelector(".list-row__actions button")).toBe(wipe);
  });

  // A stop with the badges of the lines that stop there: the detail is then
  // parts side by side, which wrap with a gap between them. Text alone stays
  // one line of text.
  it("can show its line of detail as parts, such as the badges of lines", () => {
    const item = listRow({ title: "Gent Zuid", meta: ["Gent", lineBadge({ line: "3", name: "Lijn 3" }), lineBadge({ line: "70a", name: "Lijn 70a" })] });
    const meta = item.querySelector(".list-row__meta");

    expect(meta?.className).toBe("list-row__meta list-row__meta--parts");
    expect(meta?.querySelectorAll(".line-badge")).toHaveLength(2);
    expect(meta?.textContent).toBe("Gent3Lijn 370aLijn 70a");
    expect(listRow({ title: "Gent Zuid", meta: "07:42 · 3,1 km" }).querySelector(".list-row__meta")?.className).toBe("list-row__meta");
  });

  // A line of detail that holds a part of its own in the text, as a real time
  // in colour: one line of text, not parts side by side.
  it("can show its line of detail as text with parts in it", () => {
    const late = realTime({ time: "07:45", delay: 3, said: "3 minuten te laat" });
    const meta = listRow({ title: "Gent Zuid", meta: { inline: ["07:42 tot 07:51 · echt ", late, " · 3,1 km"] } }).querySelector(".list-row__meta");

    expect(meta?.className).toBe("list-row__meta");
    expect(meta?.contains(late)).toBe(true);
    expect(meta?.textContent).toBe("07:42 tot 07:51 · echt 07:45 +3 (3 minuten te laat) · 3,1 km");
  });


  // A ride has the day of the week above its date, as in the prototype.
  it("can show its lead on two lines", () => {
    const item = listRow({ lead: ["ma", "21/12"], title: "Gent Zuid naar Korenmarkt" });

    expect([...(item.querySelector(".list-row__lead")?.children ?? [])].map((line) => [line.tagName, line.textContent])).toEqual([
      ["SPAN", "ma"],
      ["SPAN", "21/12"],
    ]);
    expect(item.querySelector(".list-row__lead")?.textContent).toBe("ma 21/12");
  });

  // The actions are a part of the row of their own, so that on a phone they
  // can take its whole width: three of them then stand on one line.
  it("keeps its actions as the last part of the row", () => {
    const item = listRow({ lead: "21 dec", title: "Gent Zuid naar Korenmarkt", actions: [button({ label: "Wis", kind: "text", size: "compact" })] });
    const css = readFileSync(join(import.meta.dirname, "../../apps/web/src/styles/components.css"), "utf8");

    expect([...item.children].map((part) => part.className)).toEqual(["list-row__lead", "list-row__body", "list-row__actions"]);
    expect(css).toMatch(/\.list-row__actions\s*\{[^}]*grid-column:\s*1 \/ -1;/);
  });
});

// A list drawn anew for a change the visitor did not make: every control is
// a new element, and the keyboard must not fall to the page.
describe("a list that is drawn anew", () => {
  // Rows with their controls, each named by what it is for, and a button
  // elsewhere on the page.
  function listOf(first: string[]) {
    const controls = new Map<string, HTMLElement>();
    const rows = document.createElement("div");
    const elsewhere = button({ label: "Elders" });
    const draw = (order: string[]) => {
      controls.clear();
      for (const id of order) controls.set(`${id} edit`, button({ label: `Bewerk ${id}`, kind: "text" })).set(`${id} wipe`, button({ label: `Wis ${id}`, kind: "text" }));
      rows.replaceChildren(...controls.values());
    };
    draw(first);
    document.body.replaceChildren(rows, elsewhere);
    return { controls, draw, elsewhere };
  }

  it("puts the focus on the new control with the name of the one that had it, wherever it stands", () => {
    const { controls, draw } = listOf(["a", "b"]);
    const before = controls.get("b wipe");
    before?.focus();
    const heard: (string | null)[] = [];
    keepingFocus(
      () => controls,
      (held) => {
        heard.push(held);
        draw(["b", "c", "a"]);
      },
    );

    // The drawing hears which control it is, to show the part that holds it.
    expect(heard).toEqual(["b wipe"]);
    expect(document.activeElement).not.toBe(before);
    expect(document.activeElement).toBe(controls.get("b wipe"));
    expect(document.activeElement?.textContent).toBe("Wis b");
  });

  // A block of figures has no keys for its controls, such as Statistieken:
  // drawn anew, the keyboard comes back to the same control, by its key,
  // its address or its words, never by its place (CodeRabbit on the repair:
  // a first ride put stops before the rewards).
  it("names the controls of a block by their place, for a block without keys of its own", () => {
    const block = document.createElement("div");
    const draw = () => block.replaceChildren(...["Een", "Twee"].map((label) => button({ label })));
    draw();
    document.body.replaceChildren(block);
    [...controlsIn(block).values()][1]?.focus();

    keepingFocus(() => controlsIn(block), draw, { within: block });

    expect([...controlsIn(block).keys()]).toEqual(["Een", "Twee"]);
    expect(document.activeElement?.textContent).toBe("Twee");
    expect(document.activeElement).toBe(block.lastElementChild);
  });

  it("leaves a focus that is on no control of the list where it is", () => {
    const { controls, draw, elsewhere } = listOf(["a"]);
    elsewhere.focus();
    const heard: (string | null)[] = [];
    keepingFocus(
      () => controls,
      (held) => {
        heard.push(held);
        draw(["a"]);
      },
    );

    expect(heard).toEqual([null]);
    expect(document.activeElement).toBe(elsewhere);
  });

  // A row that goes, as after Wis (H1 of the UI review of 3.9a): the
  // keyboard goes to the same action in the row that takes its place, or in
  // the row before where it was the last, or to the heading of its list
  // where no row is left. Never to the page, where a keyboard or a screen
  // reader loses its way.
  describe("when the control it was on is gone", () => {
    // Two lists in two cards, as the routes and the lines without a route,
    // drawn in a block that stays.
    // Lines null: no card of lines; an empty list keeps its card.
    function cardsOf(first: { routes: string[]; lines: string[] | null }) {
      const controls = new Map<string, HTMLElement>();
      const within = document.createElement("div");
      const draw = ({ routes, lines }: { routes: string[]; lines: string[] | null }) => {
        controls.clear();
        const rowsOf = (ids: string[], prefix: string) =>
          ids.map((id) => {
            const edit = button({ label: `Bewerk ${id}`, kind: "text" });
            const wipe = button({ label: `Wis ${id}`, kind: "text" });
            controls.set(`${prefix}${id} edit`, edit).set(`${prefix}${id} wipe`, wipe);
            return listRow({ title: id, actions: [edit, wipe] });
          });
        within.replaceChildren(
          card({ title: "Alle routes", children: routes.length > 0 ? [list({ label: "Routes", items: rowsOf(routes, "") })] : [] }),
          ...(lines ? [card({ title: "Lijnen zonder route", children: lines.length > 0 ? [list({ label: "Lijnen", items: rowsOf(lines, "line ") })] : [] })] : []),
        );
      };
      draw(first);
      document.body.replaceChildren(within);
      return { controls, draw, within };
    }

    it("goes to the same action in the row that takes its place", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a", "b", "c"], lines: ["x"] });
      controls.get("b wipe")?.focus();
      keepingFocus(() => controls, () => draw({ routes: ["a", "c"], lines: ["x"] }), { within });

      expect(document.activeElement?.textContent).toBe("Wis c");
    });

    it("goes to the same action in the row before when the row was the last of its list, never to another list", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a", "b"], lines: ["x"] });
      controls.get("b edit")?.focus();
      keepingFocus(() => controls, () => draw({ routes: ["a"], lines: ["x"] }), { within });

      expect(document.activeElement?.textContent).toBe("Bewerk a");
    });

    it("goes to the heading of its list when no row of it is left", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a"], lines: ["x"] });
      controls.get("a wipe")?.focus();
      keepingFocus(() => controls, () => draw({ routes: [], lines: ["x"] }), { within });

      expect(document.activeElement?.tagName).toBe("H2");
      expect(document.activeElement?.textContent).toBe("Alle routes");
      expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    });

    it("goes to the heading of the card of its list, also when it is not the first", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a"], lines: ["x"] });
      controls.get("line x wipe")?.focus();
      keepingFocus(() => controls, () => draw({ routes: ["a"], lines: [] }), { within });

      expect(document.activeElement?.textContent).toBe("Lijnen zonder route");
    });

    it("goes to the first heading that is left when its card is gone", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a"], lines: ["x"] });
      controls.get("line x wipe")?.focus();
      keepingFocus(() => controls, () => draw({ routes: ["a"], lines: null }), { within });

      expect(document.activeElement?.textContent).toBe("Alle routes");
    });

    // In a browser Wis loses the focus once it is off, and the list may be
    // drawn anew before the wipe ends, for the change it made in the book:
    // the place where it stood is held from the click on.
    it("follows a control held where it stood, also after the list was drawn once more meanwhile", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a", "b", "c"], lines: null });
      const held = heldAt(controls, controls.get("b wipe") ?? null, within);
      draw({ routes: ["a", "c"], lines: null });
      keepingFocus(() => controls, () => draw({ routes: ["a", "c"], lines: null }), { held, within });

      expect(document.activeElement?.textContent).toBe("Wis c");
    });

    // A button that was busy, as Wis while it waits for the server, has lost
    // the focus by the time the list is drawn anew: the list names it.
    it("follows a control that lost the focus before the drawing, when it is named", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a", "b", "c"], lines: [] });
      const wipe = controls.get("b wipe");
      wipe?.focus();
      wipe?.blur();
      const heard: (string | null)[] = [];
      keepingFocus(
        () => controls,
        (held) => {
          heard.push(held);
          draw({ routes: ["a", "c"], lines: [] });
        },
        { held: wipe ?? null, within },
      );

      expect(heard).toEqual(["b wipe"]);
      expect(document.activeElement?.textContent).toBe("Wis c");
    });

    // The heading of a list the keyboard landed on, once no row was left, is
    // found again by the card it heads after the list is drawn anew (Codex
    // on #104).
    it("finds a heading it landed on again by its card, once the list is drawn anew", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a"], lines: [] });
      const heading = [...within.querySelectorAll("h2")][1] ?? null;
      const held = heldHeading(heading, within);
      draw({ routes: ["a"], lines: [] });
      keepingFocus(() => controls, () => undefined, { held, within });

      expect(heading?.isConnected).toBe(false);
      expect(document.activeElement?.textContent).toBe("Lijnen zonder route");
      expect(heldHeading(controls.get("a wipe") ?? null, within)).toBeNull();
    });

    // A row that comes back, as after Ongedaan maken: named by its key, the
    // keyboard goes to it once it is drawn.
    it("puts the keyboard on a control that is named by its key once it is drawn", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a", "c"], lines: [] });
      keepingFocus(() => controls, () => draw({ routes: ["a", "b", "c"], lines: [] }), { held: "b wipe", within });

      expect(document.activeElement?.textContent).toBe("Wis b");
    });

    it("skips a control that is off, as a Wis that is busy in another row", () => {
      const { controls, draw, within } = cardsOf({ routes: ["a", "b", "c"], lines: [] });
      controls.get("b wipe")?.focus();
      keepingFocus(
        () => controls,
        () => {
          draw({ routes: ["a", "c"], lines: [] });
          (controls.get("c wipe") as HTMLButtonElement).disabled = true;
        },
        { within },
      );

      expect(document.activeElement?.textContent).toBe("Wis a");
    });
  });
});

describe("pager", () => {
  const build = (previous?: () => void, next?: () => void) =>
    pager({ label: "Bladeren door de ritten", position: "1 tot 8 van 23", previous: { label: "Vorige", onClick: previous }, next: { label: "Volgende", onClick: next } });

  it("is a named navigation with two real buttons and where the list stands", () => {
    const pages = build(vi.fn(), vi.fn());

    expect(pages.root.tagName).toBe("NAV");
    expect(pages.root.getAttribute("aria-label")).toBe("Bladeren door de ritten");
    expect([...pages.root.children].map((part) => [part.tagName, part.textContent])).toEqual([
      ["BUTTON", "Vorige"],
      ["P", "1 tot 8 van 23"],
      ["BUTTON", "Volgende"],
    ]);
    expect(pages.previous.className).toContain("button--secondary");
    // Said when it changes, without taking the focus.
    expect(pages.root.querySelector("p")?.getAttribute("role")).toBe("status");
  });

  it("switches a button off where there is nothing further, and keeps it in its place", () => {
    const next = vi.fn();
    const pages = build(undefined, next);

    expect(pages.previous.disabled).toBe(true);
    expect(pages.next.disabled).toBe(false);
    pages.next.click();
    expect(next).toHaveBeenCalledOnce();
  });
});

describe("disclosure", () => {
  it("is a real details element, closed until asked", () => {
    const more = disclosure({ summary: "Haltes en afstanden per lijn", children: [text("Inhoud")] });

    expect(more.tagName).toBe("DETAILS");
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")?.textContent).toBe("Haltes en afstanden per lijn");
    expect(disclosure({ summary: "x", children: [], open: true }).open).toBe(true);
  });

  // For a part apart from its button, such as registering on sign-in.
  it("can be a button that opens a part elsewhere, and says whether it is open and which part", () => {
    const part = text("Registreren");
    const opener = disclosureButton({ label: "Nog geen account?", part });
    document.body.append(opener, part);

    expect(opener.tagName).toBe("BUTTON");
    expect(opener.type).toBe("button");
    expect(opener.textContent).toBe("Nog geen account?");
    expect(opener.getAttribute("aria-controls")).toBe(part.id);
    expect(part.id).not.toBe("");
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(part.hidden).toBe(true);

    opener.click();
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(part.hidden).toBe(false);

    opener.click();
    expect(part.hidden).toBe(true);
    document.body.replaceChildren();
  });

  it("keeps the id a part has, and can start open", () => {
    const part = text("x");
    part.id = "own";
    const opener = disclosureButton({ label: "x", part, open: true });

    expect(opener.getAttribute("aria-controls")).toBe("own");
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(part.hidden).toBe(false);
  });
});

describe("text", () => {
  it("is a paragraph, soft for what matters less", () => {
    expect(text("Je ritten turven.").tagName).toBe("P");
    expect(text("Je ritten turven.").className).toBe("text");
    expect(text("Minder belangrijk.", { soft: true }).className).toBe("text text--soft");
  });

  it("has a small label, and a hint that can be announced", () => {
    expect(label("Binnenkort").className).toBe("label");
    expect(hint("Leeg laten mag.").getAttribute("role")).toBeNull();
    expect(hint("3,1 km uit je route.", { live: true }).getAttribute("role")).toBe("status");
  });

  // A screen says something new in a hint through the block, never by
  // writing in the element itself.
  it("lets a screen change what a hint says, or empty it", () => {
    const said = hint("", { live: true });

    setHint(said, "Uit je route van lijn 34: 3 stukjes opgeteld.");
    expect(said.textContent).toBe("Uit je route van lijn 34: 3 stukjes opgeteld.");
    setHint(said, ["Gent ", sign("→", "naar"), " Zelzate"]);
    expect(said.querySelector(".sign__shown")?.textContent).toBe("→");
    expect(said.textContent).toBe("Gent →naar Zelzate");
    setHint(said, "");
    expect(said.textContent).toBe("");
    expect(said.getAttribute("role")).toBe("status");
  });

  // A live hint that changes at every key, as the count of the stops found
  // or the arrival while the departure is typed, was said at every key (L6
  // of the UI review of 3.9a). It shows its words at once, keeps quiet while
  // they change, and says them once the typing pauses.
  it("says a live hint once the changes pause, not at every change, and shows it at once", () => {
    vi.useFakeTimers();
    try {
      const said = hint("", { live: true });
      document.body.append(said);
      for (const words of ["12 haltes gevonden.", "3 haltes gevonden.", "1 halte gevonden."]) {
        setHint(said, words);
        expect(said.textContent).toBe(words);
        expect(said.getAttribute("aria-live")).toBe("off");
        vi.advanceTimersByTime(500);
      }
      vi.advanceTimersByTime(499);
      expect(said.getAttribute("aria-live")).toBe("off");
      vi.advanceTimersByTime(1);
      expect(said.getAttribute("aria-live")).toBe("polite");
      expect(said.textContent).toBe("1 halte gevonden.");
      expect(said.getAttribute("role")).toBe("status");

      // A hint that is not live is never said.
      const quiet = hint("Leeg laten mag.");
      setHint(quiet, "Iets anders.");
      vi.advanceTimersByTime(2_000);
      expect(quiet.getAttribute("aria-live")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stacks blocks, or sets them side by side", () => {
    expect(stack([text("a"), text("b")]).children).toHaveLength(2);
    expect(row([pill("3 dagen")]).className).toBe("row");
  });

  // A screen shows more where there is room: it hears how many columns
  // stand side by side, at first and whenever that changes.
  it("tells a screen how many columns stand side by side", async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    let resized: (() => void) | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {
          return undefined;
        }
        disconnect() {
          return undefined;
        }
      },
    );
    const tracks = vi.spyOn(window, "getComputedStyle");
    const heard: number[] = [];
    // In the page by the time it looks: at once, before anything is painted.
    tracks.mockReturnValue({ gridTemplateColumns: "416px 416px" } as CSSStyleDeclaration);
    const sides = columns([card({ children: [text("links")] }), card({ children: [text("rechts")] })], { onColumns: (count) => heard.push(count) });
    document.body.append(sides);
    await Promise.resolve();
    expect(heard).toEqual([2]);

    // The same again is not news; a phone that is turned is, a frame later.
    resized?.();
    await frame();
    tracks.mockReturnValue({ gridTemplateColumns: "288px" } as CSSStyleDeclaration);
    resized?.();
    expect(heard).toEqual([2]);
    await frame();

    expect(heard).toEqual([2, 1]);
    vi.unstubAllGlobals();
    tracks.mockRestore();
  });

  it("sets whole blocks in columns, in the order they are read", () => {
    const sides = columns([card({ children: [text("links")] }), card({ children: [text("rechts")] })]);

    expect(sides.className).toBe("columns");
    expect([...sides.children].map((side) => side.textContent)).toEqual(["links", "rechts"]);
  });

  // Wide screens (wish (d), Beslissingen 2026-12-30): four cards side by side
  // where they fit, else two by two as before, never three and one. Two pairs
  // of narrow columns: a pair stands beside the other once both fit.
  it("sets narrow columns, and pairs of them that stand side by side once both pairs fit", () => {
    const pair = (a: string, b: string) => columns([card({ children: [text(a)] }), card({ children: [text(b)] })], { size: "narrow" });
    const pairs = columns([pair("lijnen", "stiptheid"), pair("haltes", "beloningen")], { size: "pairs" });

    expect(pairs.className).toBe("columns columns--pairs");
    expect([...pairs.children].map((each) => each.className)).toEqual(["columns columns--narrow", "columns columns--narrow"]);
    expect(pairs.textContent).toBe("lijnenstiptheidhaltesbeloningen");
  });
});

describe("link", () => {
  it("is a real link", () => {
    const home = link({ label: "Naar de startpagina", href: "/" });

    expect(home.tagName).toBe("A");
    expect(home.getAttribute("href")).toBe("/");
    expect(home.getAttribute("rel")).toBeNull();
  });

  it("tells another site nothing about where the visitor came from", () => {
    expect(link({ label: "De Lijn", href: "https://example.com/", external: true }).getAttribute("rel")).toBe("noopener noreferrer");
  });
});

describe("line badge", () => {
  it("shows the line, and says what it is", () => {
    const line = lineBadge({ line: "34", name: "Lijn 34" });

    expect(line.querySelector("[aria-hidden=true]")?.textContent).toBe("34");
    expect(line.querySelector(".visually-hidden")?.textContent).toBe("Lijn 34");
  });

  it("takes the colour of the line, with letters that stay readable on it", () => {
    const dark = lineBadge({ line: "3", name: "Lijn 3", colour: "#0056A4" });
    const light = lineBadge({ line: "5", name: "Lijn 5", colour: "#FFD800" });

    expect(dark.style.getPropertyValue("--line-colour")).toBe("#0056A4");
    expect(dark.style.getPropertyValue("--on-line-colour")).toBe("var(--on-signal)");
    expect(light.style.getPropertyValue("--on-line-colour")).toBe("var(--on-accent)");
  });

  it("refuses a colour that is not one", () => {
    const line = lineBadge({ line: "3", name: "Lijn 3", colour: "red; background: url(x)" });

    expect(line.style.getPropertyValue("--line-colour")).toBe("");
  });

  // A colour picked on a screen shows at once, before it is kept.
  it("takes another colour from the screen, and Turfer's yellow again without one", () => {
    const line = lineBadge({ line: "3", name: "Lijn 3", colour: "#0056A4" });

    setLineColour(line, "#FFD800");
    expect(line.style.getPropertyValue("--line-colour")).toBe("#FFD800");
    expect(line.style.getPropertyValue("--on-line-colour")).toBe("var(--on-accent)");

    setLineColour(line, null);
    expect(line.style.getPropertyValue("--line-colour")).toBe("");
    expect(line.style.getPropertyValue("--on-line-colour")).toBe("");

    setLineColour(line, "#E40521");
    setLineColour(line, "red; background: url(x)");
    expect(line.style.getPropertyValue("--line-colour")).toBe("");
  });

  // Every badge is as big as the one of line 34; a long name gets smaller letters.
  it("keeps its size for a long line name", () => {
    expect(lineBadge({ line: "70a", name: "Lijn 70a" }).className).toBe("line-badge");
    expect(lineBadge({ line: "N70a", name: "Lijn N70a" }).className).toBe("line-badge line-badge--small");
  });

  // The block of a line is the one of the prototype, to the pixel: 34 by 22,
  // corners of 7, letters of 0.82rem, and smaller, closer letters for a name
  // of more than three characters. Its sizes are its own, next to the scale.
  it("has the sizes of the prototype", () => {
    const styles = (name: string) => readFileSync(join(import.meta.dirname, "../../apps/web/src/styles", name), "utf8");
    const scale = styles("scale.css");
    const size = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(scale)?.[1];
    const rule = (selector: string) => new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`).exec(styles("components.css"))?.[1] ?? "";

    expect(["width", "height", "radius", "text", "text-small", "tracking-small"].map((name) => size(`--line-badge-${name}`))).toEqual([
      "2.125rem",
      "1.375rem",
      "7px",
      "0.82rem",
      "0.62rem",
      "-0.02em",
    ]);
    expect(rule(".line-badge")).toMatch(/border-radius:\s*var\(--line-badge-radius\);/);
    expect(rule(".line-badge")).toMatch(/font-size:\s*var\(--line-badge-text\);/);
    expect(rule(".line-badge--small")).toMatch(/font-size:\s*var\(--line-badge-text-small\);/);
    expect(rule(".line-badge--small")).toMatch(/letter-spacing:\s*var\(--line-badge-tracking-small\);/);
  });

  // The API allows a name of 12 characters, and the block clipped anything
  // longer than about 6 on both sides: ABCDEFGHIJKL showed DEFGHI (L3 of the
  // UI review of 3.9a). The block is as wide as line 34 at least, and grows
  // with a longer name, never clipping it.
  it("grows with a name longer than its block, and never clips it", () => {
    const rule = (selector: string) =>
      new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`).exec(readFileSync(join(import.meta.dirname, "../../apps/web/src/styles/components.css"), "utf8"))?.[1] ?? "";

    expect(rule(".line-badge")).toMatch(/min-width:\s*var\(--line-badge-width\);/);
    expect(rule(".line-badge")).not.toMatch(/(^|[\s;])width:/);
    expect(rule(".line-badge")).not.toMatch(/overflow:\s*hidden/);
    expect(rule(".line-badge")).toMatch(/padding-inline:\s*var\(--space-1\);/);
  });
});

// Four tiles on a card, as the month beside the rides: two by two, whatever
// the width of the screen (wish (d)).
describe("a grid of tiles two by two", () => {
  it("sets its tiles two by two", () => {
    const grid = tileGrid([tile({ label: "Ritten", value: "4" }), tile({ label: "Afstand", value: "2,3 km" })], { across: 2 });

    expect(grid.className).toBe("tile-grid tile-grid--two");
    expect(tileGrid([]).className).toBe("tile-grid");
  });
});

describe("pill", () => {
  it("shows a short fact", () => {
    expect(pill("12 dagen").className).toBe("pill");
  });
});

// Goals with how far each is, such as the rewards: a bar under each name, or
// the reason where there is no honest figure, and what a goal means only
// when asked, under the goal itself.
describe("progress list", () => {
  const items = [
    { label: "Eerste halte", value: "Behaald", reached: true, progress: 1, detail: ["Je eerste rit"] },
    { label: "Vijf ritten", value: "3 van 5", reached: false, progress: 0.6, detail: ["5 ritten", "Nog 2 ritten."] },
    { label: "Minimumdoel", value: "", reached: false, progress: null, reason: "Nog geen pas", detail: ["Het minimumdoel van een pas", "Je hebt nog geen pas in Turfer."] },
  ];
  const build = () => {
    const list = progressList({ label: "Beloningen", items });
    document.body.append(list);
    return list;
  };
  const buttons = (list: HTMLElement) => [...list.querySelectorAll<HTMLButtonElement>("button")];
  const details = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>(".progress-list__detail")];
  const open = (list: HTMLElement) => details(list).map((detail) => !detail.hidden);

  // Drawn anew, as when a ride is kept meanwhile, a goal stays open by its
  // key, and its button carries that key for the keyboard (controlsIn).
  it("opens the goal it is given by its key, and says which is open", () => {
    const keyed = items.map((item, at) => ({ ...item, key: `g${String(at)}` }));
    const list = progressList({ label: "Beloningen", items: keyed, open: "g1" });
    document.body.append(list);

    expect(open(list)).toEqual([false, true, false]);
    expect(buttons(list).map((button) => button.getAttribute("aria-expanded"))).toEqual(["false", "true", "false"]);
    expect(openGoal(list)).toBe("g1");
    expect([...controlsIn(list).keys()]).toEqual(["g0", "g1", "g2"]);
    buttons(list)[1]?.click();
    expect(openGoal(list)).toBeNull();
  });

  it("lists each goal as a button with its name and how far, and a bar, or the reason in its place", () => {
    const list = build();

    expect(list.querySelector("ul")?.getAttribute("aria-label")).toBe("Beloningen");
    expect(buttons(list).map((each) => [each.textContent, each.type, each.getAttribute("aria-expanded")])).toEqual([
      ["Eerste halte Behaald", "button", "false"],
      ["Vijf ritten 3 van 5", "button", "false"],
      ["Minimumdoel Nog geen pas", "button", "false"],
    ]);
    const bars = buttons(list).map((each) => each.querySelector<HTMLElement>(".progress"));
    expect(bars.map((bar) => bar?.style.getPropertyValue("--progress") ?? null)).toEqual(["100%", "60%", null]);
    // The bar is for the eye: its words say the same.
    expect(bars.slice(0, 2).every((bar) => bar?.getAttribute("aria-hidden") === "true")).toBe(true);
    expect(buttons(list)[2]?.querySelector(".progress-list__reason")?.textContent).toBe("Nog geen pas");
    expect([...list.querySelectorAll("li")].map((item) => item.className)).toEqual([
      "progress-list__item progress-list__item--reached",
      "progress-list__item",
      "progress-list__item",
    ]);
  });

  it("opens what a goal means under it on a tap, one at a time, and closes it on a second tap", () => {
    const list = build();
    const [first, second] = buttons(list);
    expect(open(list)).toEqual([false, false, false]);
    // Each button says which text it opens.
    expect(buttons(list).map((each) => each.getAttribute("aria-controls"))).toEqual(details(list).map((detail) => detail.id));

    second?.click();
    expect(open(list)).toEqual([false, true, false]);
    expect([...(details(list)[1]?.querySelectorAll("p") ?? [])].map((line) => line.textContent)).toEqual(["5 ritten", "Nog 2 ritten."]);
    expect(buttons(list).map((each) => each.getAttribute("aria-expanded"))).toEqual(["false", "true", "false"]);

    first?.click();
    expect(open(list)).toEqual([true, false, false]);
    expect(buttons(list).map((each) => each.getAttribute("aria-expanded"))).toEqual(["true", "false", "false"]);

    first?.click();
    expect(open(list)).toEqual([false, false, false]);
    expect(buttons(list).map((each) => each.getAttribute("aria-expanded"))).toEqual(["false", "false", "false"]);
  });

  it("keeps a bar within its track", () => {
    const list = progressList({ label: "Beloningen", items: [{ label: "Rit van 30 min", value: "Behaald", reached: true, progress: 1.5, detail: [] }] });

    expect(list.querySelector<HTMLElement>(".progress")?.style.getPropertyValue("--progress")).toBe("100%");
  });
});

// The first few things of a list, each with its place, its name and its
// value on one line, such as the stops visited most.
describe("ranking", () => {
  it("is an ordered list with a place, a name and a value on each row", () => {
    const list = ranking({
      label: "Meest bezochte haltes",
      rows: [
        { name: "Marktplein", value: "12×" },
        { name: link({ label: "Station Zuid", href: "/app/stops/stop?id=x" }), value: "10×" },
      ],
    });
    const rows = [...list.querySelectorAll("li")];

    expect(list.tagName).toBe("OL");
    expect(list.getAttribute("aria-label")).toBe("Meest bezochte haltes");
    expect(rows.map((row) => [...row.children].map((part) => part.className))).toEqual([
      ["ranking__place", "ranking__name", "ranking__value"],
      ["ranking__place", "ranking__name", "ranking__value"],
    ]);
    expect(rows.map((row) => row.textContent)).toEqual(["1Marktplein12×", "2Station Zuid10×"]);
    // The list itself tells a screen reader the place: the number is for the eye.
    expect(rows.map((row) => row.querySelector(".ranking__place")?.getAttribute("aria-hidden"))).toEqual(["true", "true"]);
    expect(rows[1]?.querySelector(".ranking__name a")?.getAttribute("href")).toBe("/app/stops/stop?id=x");
  });
});

describe("button", () => {
  it("comes as text alone, compact and as wide as its row", () => {
    expect(button({ label: "Wis", kind: "text" }).className).toBe("button button--text");
    expect(button({ label: "nu", kind: "secondary", size: "compact" }).className).toBe("button button--secondary button--compact");
    expect(button({ label: "Nieuwe rit", wide: true }).className).toBe("button button--primary button--wide");
  });

  it("can be off, and can have a name that differs from what it shows", () => {
    const minus = button({ label: "−", kind: "secondary", size: "compact", name: "Een minuut minder", disabled: true });

    expect(minus.disabled).toBe(true);
    expect(minus.getAttribute("aria-label")).toBe("Een minuut minder");
  });

  it("says that it is busy, and takes no second click meanwhile", () => {
    const save = button({ label: "Opslaan" });
    setBusy(save, true);

    expect(save.disabled).toBe(true);
    expect(save.getAttribute("aria-busy")).toBe("true");

    setBusy(save, false);
    expect(save.disabled).toBe(false);
    expect(save.getAttribute("aria-busy")).toBeNull();
  });
});

// Buttons that start the same thing, of which one may work at a time, such
// as signing in and registering with Google (CodeRabbit on turfer#114).
// A full collection of what nothing holds any more, as a browser makes one
// sooner or later.
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;
async function collected() {
  for (let round = 0; round < 4; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    collect();
  }
}

describe("buttons that start one at a time", () => {
  const pair = () => {
    const first = button({ label: "Aanmelden met Google" });
    const second = button({ label: "Registreren met Google", kind: "secondary" });
    document.body.append(first, second);
    return { first, second, starts: oneAtATime(first, second) };
  };
  const state = (...buttons: HTMLButtonElement[]) => buttons.map((each) => [each.disabled, each.getAttribute("aria-busy")]);
  // A page that the browser brings back with Back, as it was.
  const broughtBack = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));

  it("lets one start, says it is busy, and keeps the others waiting", () => {
    const { first, second, starts } = pair();

    expect(starts.start(first)).toBe(true);
    expect(state(first, second)).toEqual([
      [true, "true"],
      [true, null],
    ]);
    expect(starts.start(second)).toBe(false);
    expect(state(first, second)).toEqual([
      [true, "true"],
      [true, null],
    ]);
  });

  it("has them all ready again when the start fails", () => {
    const { first, second, starts } = pair();
    starts.start(second);

    starts.failed();

    expect(state(first, second)).toEqual([
      [false, null],
      [false, null],
    ]);
    expect(starts.start(first)).toBe(true);
  });

  // After a start that left the page, Back may show it as it was, with its
  // buttons off: then they are ready again.
  it("has them ready again when the browser brings the page back with Back", () => {
    const { first, second, starts } = pair();
    starts.start(first);
    starts.left();

    broughtBack(false);
    expect(state(first, second)).toEqual([
      [true, "true"],
      [true, null],
    ]);

    broughtBack(true);
    expect(state(first, second)).toEqual([
      [false, null],
      [false, null],
    ]);
  });

  // A start still waiting for its answer keeps them off, Back or not: a
  // browser may keep loading it while the page is away, and the answer still
  // comes (the first external review of turfer#117: a registration sent
  // twice).
  it("keeps them off when the browser brings the page back with Back while the start still waits for its answer", () => {
    const { first, second, starts } = pair();
    starts.start(first);

    broughtBack(true);
    expect(state(first, second)).toEqual([
      [true, "true"],
      [true, null],
    ]);
    expect(starts.start(second)).toBe(false);

    starts.failed();
    expect(state(first, second)).toEqual([
      [false, null],
      [false, null],
    ]);
  });

  // The group of a screen goes with its buttons, and so does all they hold,
  // such as a form with its password: also the first group of the page,
  // which the listener for Back would otherwise hold as long as the page
  // lives (the first external review of turfer#117).
  it("lets go of buttons that left the page, and of all they hold, also the first group of the page", async () => {
    vi.resetModules();
    const fresh = await import("../../apps/web/src/components/button.ts");
    const watched = (() => {
      const password = el("input", { attrs: { type: "password" } });
      password.value = "a sentence of my own";
      const google = fresh.button({ label: "Registreren met Google", onClick: () => void password.value });
      document.body.append(password, google);
      fresh.oneAtATime(google);
      return new WeakRef(password);
    })();
    document.body.replaceChildren();
    await collected();
    expect(watched.deref()).toBeUndefined();
  });

  it("leaves buttons that are no longer on the page alone", () => {
    const { first, second, starts } = pair();
    starts.start(first);
    starts.left();
    first.remove();
    second.remove();

    broughtBack(true);

    expect(state(first, second)).toEqual([
      [true, "true"],
      [true, null],
    ]);
  });
});

// A link that looks like a button: for going somewhere, where a button does
// something. It stays a real link.
describe("button link", () => {
  it("is a real link, in the kinds and sizes of a button", () => {
    const home = buttonLink({ label: "Naar de startpagina", href: "/" });
    const back = buttonLink({ label: "Terug", href: "/app", kind: "text", size: "compact" });

    expect(home.tagName).toBe("A");
    expect(home.getAttribute("href")).toBe("/");
    expect(home.textContent).toBe("Naar de startpagina");
    expect(home.className).toBe("button button--primary");
    expect(back.className).toBe("button button--text button--compact");
  });

  // Back, and a link that leaves a form unsaved: the router takes such a
  // link as a step back in the history where it can.
  // It keeps the screen's own place, for the router to lead back there
  // once the way back of the step on show is another.
  it("says when it goes back, and to which place of its own, and only then", () => {
    const back = buttonLink({ label: "Terug", href: "/app/stats", kind: "text", size: "compact", back: "/app/stops" });
    expect(back.hasAttribute("data-back")).toBe(true);
    expect(ownPlaceOf(back)).toBe("/app/stops");
    expect(ownPlaceOf(buttonLink({ label: "Naar de startpagina", href: "/" }))).toBeUndefined();
    expect(buttonLink({ label: "Naar de startpagina", href: "/" }).hasAttribute("data-back")).toBe(false);
    expect(() => buttonLink({ label: "Terug", href: "/app/stats", back: "//example.com/app" })).toThrow(/address of this site/);
  });

  it("only goes to an address of this site", () => {
    for (const href of ["https://example.com/", "//example.com/app", "javascript:alert(1)", "app", " /app", "/app?q=\\", "/app?q= 1"]) {
      expect(() => buttonLink({ label: "Weg", href }), href).toThrow(/address of this site/);
      expect(isOwnAddress(href), href).toBe(false);
    }
    expect(isOwnAddress("/app/stops/stop?id=1")).toBe(true);
  });
});

describe("button row", () => {
  // The same order on every screen and in every dialog.
  it("puts the main action first, whatever order it gets", () => {
    const cancel = button({ label: "Annuleren", kind: "secondary" });
    const save = button({ label: "Opslaan" });
    const rowOfButtons = buttonRow(cancel, save);

    expect([...rowOfButtons.children].map((child) => child.textContent)).toEqual(["Opslaan", "Annuleren"]);
  });

  it("refuses two main actions", () => {
    expect(() => buttonRow(button({ label: "Opslaan" }), button({ label: "Versturen" }))).toThrow(/one main action/);
  });

  it("takes a link as its main action, and counts it as one", () => {
    const home = buttonLink({ label: "Naar de startpagina", href: "/" });
    const rowOfButtons = buttonRow(button({ label: "Annuleren", kind: "secondary" }), home);

    expect(rowOfButtons.firstElementChild).toBe(home);
    expect(() => buttonRow(home, button({ label: "Opslaan" }))).toThrow(/one main action/);
  });
});

// The actions of a row, the same on every list: a compact text button, or a
// link to another screen, named for the row they are for (L7 of the UI
// review of 3.9a). Before, each list built them by hand.
describe("the actions of a row", () => {
  it("are compact text buttons and links, named for their row", () => {
    const onClick = vi.fn();
    const wipe = rowButton({ label: "Wis", name: "Wis de rit van 21 december om 07:42", onClick });
    const edit = rowLink({ label: "Bewerk", name: "Bewerk de rit van 21 december om 07:42", href: "/app/rides/edit?id=1" });
    wipe.click();

    expect([wipe.className, edit.className]).toEqual(["button button--text button--compact", "button button--text button--compact"]);
    expect([wipe.textContent, wipe.getAttribute("aria-label")]).toEqual(["Wis", "Wis de rit van 21 december om 07:42"]);
    expect([edit.textContent, edit.getAttribute("aria-label"), edit.getAttribute("href")]).toEqual(["Bewerk", "Bewerk de rit van 21 december om 07:42", "/app/rides/edit?id=1"]);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("can be off, as Omhoog of the first stop", () => {
    expect(rowButton({ label: "Omhoog", name: "Kerk omhoog", onClick: vi.fn(), disabled: true }).disabled).toBe(true);
  });
});

// The keyboard stays on the control that was used, or goes the other way
// where there is nothing further: Volgende of the pager on the last part,
// Omhoog of a stop that moved to the top.
describe("the keyboard after a step", () => {
  it("stays on the control that was used, or on the other way once that one is off", () => {
    const [back, on] = [button({ label: "Vorige" }), button({ label: "Volgende" })];
    document.body.append(back, on);
    focusStays(on, back);
    expect(document.activeElement).toBe(on);

    on.disabled = true;
    focusStays(on, back);
    expect(document.activeElement).toBe(back);
  });
});

describe("form", () => {
  const build = (onSubmit = vi.fn()) =>
    form({
      name: "Rit toevoegen",
      children: [formWide(text("Uitleg"))],
      actions: [button({ label: "Rit bewaren", type: "submit" }), button({ label: "Annuleren", kind: "secondary" })],
      onSubmit,
    });

  it("is a named form that the browser does not check or send by itself", () => {
    const onSubmit = vi.fn();
    const ride = build(onSubmit);
    document.body.append(ride.root);
    const event = new Event("submit", { cancelable: true });
    ride.root.dispatchEvent(event);

    expect(ride.root.tagName).toBe("FORM");
    expect(ride.root.getAttribute("aria-label")).toBe("Rit toevoegen");
    expect(ride.root.noValidate).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("says at once what went wrong, above its buttons", () => {
    const ride = build();
    ride.setError("Vul een lijn in.");
    const alert = ride.root.querySelector("[role=alert]");

    expect(alert?.textContent).toBe("Vul een lijn in.");
    expect(alert?.nextElementSibling?.className).toBe("button-row");

    ride.setError(null);
    expect(alert?.textContent).toBe("");
  });

  // A button outside the form can still send it, as the main action of the
  // page sends the ride form: by the id of the form.
  it("has an id that a submit button outside it can name", () => {
    const ride = build();
    const save = button({ label: "Rit bewaren", type: "submit", form: ride.root });

    expect(ride.root.id).toMatch(/^form-\d+$/);
    expect(save.getAttribute("form")).toBe(ride.root.id);
  });

  // One who checks the fields starts where the first fault is, in the order
  // of the page, also on a screen of two forms, as the route maker is.
  it("shows what keeps it from being sent, with the keyboard on the first wrong field of the page", () => {
    const first = field({ label: "Lijn", name: "line" });
    const second = field({ label: "Van", name: "from" });
    const lineForm = form({ name: "Lijn en haltes", children: [first.root], actions: [], onSubmit: vi.fn() });
    const stopsForm = form({ name: "Haltes", children: [second.root], actions: [], onSubmit: vi.fn() });
    document.body.append(lineForm.root, stopsForm.root);
    second.setError("Kies een halte.");
    first.setError("Vul een lijn in.");
    stopsForm.showWrong("Kijk de velden na.", lineForm.root);

    expect(stopsForm.root.querySelector("[role=alert]")?.textContent).toBe("Kijk de velden na.");
    expect(document.activeElement).toBe(first.input);

    first.setError(null);
    stopsForm.showWrong("Kijk de velden na.", lineForm.root);
    expect(document.activeElement).toBe(second.input);
  });

  it("lets a part take the whole width", () => {
    expect(formWide(el("p")).className).toBe("form__wide");
  });

  // What became of a write has one kind of message per outcome, above the
  // buttons as in a message (L8 of the UI review of 3.9a; Beslissingen
  // 2026-12-27, choice 4): not sure, or a newer Turfer, is a warning in
  // orange, said politely; what was not written is an error in red, said at
  // once. The ride form showed "not sure" in red.
  it("says what became of a write in the kind of its outcome", () => {
    const ride = form({ name: "Rit toevoegen", children: [], actions: [button({ label: "Rit opslaan", type: "submit" })], onSubmit: vi.fn() });
    const said = () => ride.root.querySelector(".form__error");

    ride.setError("Het is niet zeker of de rit bewaard is.", "unsure");
    expect([said()?.className, said()?.getAttribute("role"), said()?.textContent]).toEqual(["form__error form__error--warning", "status", "Het is niet zeker of de rit bewaard is."]);
    ride.setError("Turfer is intussen bijgewerkt.", "updated");
    expect(said()?.className).toBe("form__error form__error--warning");
    ride.setError("De rit is niet bewaard.", "conflict");
    expect([said()?.className, said()?.getAttribute("role")]).toEqual(["form__error", "alert"]);
    ride.setError("Kijk de velden na.");
    expect([said()?.className, said()?.getAttribute("role")]).toEqual(["form__error", "alert"]);
    ride.setError(null);
    expect(said()?.textContent).toBe("");
  });

  // Cancel goes to another screen, so it is a link, after the main action.
  it("takes a link as the way out", () => {
    const ride = form({
      name: "Rit toevoegen",
      children: [],
      actions: [buttonLink({ label: "Annuleren", href: "/app/rides", kind: "secondary" }), button({ label: "Rit bewaren", type: "submit" })],
      onSubmit: vi.fn(),
    });

    expect([...ride.root.querySelectorAll(".button-row > *")].map((action) => [action.tagName, action.textContent])).toEqual([
      ["BUTTON", "Rit bewaren"],
      ["A", "Annuleren"],
    ]);
  });

  // While what it holds is on its way nothing in it changes, so that what
  // the server says is about what stands there: a field keeps what was
  // typed and the keyboard, a choice and a box stay as they were. Its
  // buttons are not its own to lock: those wait one at a time (oneAtATime).
  it("keeps every field, choice and box as it was while it is sent, and gives them back", () => {
    const address = field({ label: "E-mailadres", name: "email", type: "email" });
    const language = el("fieldset", {}, el("input", { attrs: { type: "radio", name: "locale", value: "nl" } }), el("input", { attrs: { type: "radio", name: "locale", value: "fr" } }));
    const agree = el("input", { attrs: { type: "checkbox", name: "yes" } });
    const show = button({ label: "Toon", kind: "secondary", size: "compact" });
    const registration = form({ name: "Registreren", children: [address.root, language, agree, show], actions: [], onSubmit: vi.fn() });
    document.body.append(registration.root);
    address.input.focus();

    registration.setSending(true);
    expect(address.input.readOnly).toBe(true);
    expect([...registration.root.querySelectorAll<HTMLInputElement>("input[type=radio], input[type=checkbox]")].map((each) => each.disabled)).toEqual([true, true, true]);
    expect(show.disabled).toBe(false);
    expect(document.activeElement).toBe(address.input);

    registration.setSending(false);
    expect(address.input.readOnly).toBe(false);
    expect([...registration.root.querySelectorAll<HTMLInputElement>("input[type=radio], input[type=checkbox]")].map((each) => each.disabled)).toEqual([false, false, false]);
  });
});

describe("sign", () => {
  // The arrow between two stops, as in the prototype: for the eye an arrow,
  // for a screen reader the word.
  it("shows a sign and says it in words", () => {
    const arrow = sign("→", "naar");

    expect([...arrow.children].map((part) => [part.textContent, part.getAttribute("aria-hidden"), part.className])).toEqual([
      ["→", "true", "sign__shown"],
      ["naar", null, "visually-hidden"],
    ]);
  });

  // Barlow has no arrow to the right, so a device draws it with another
  // letter type. Which one is named, as the prototype did: the one of the
  // device itself.
  it("is drawn with the letters of the device, as in the prototype", () => {
    const styles = (name: string) => readFileSync(join(import.meta.dirname, "../../apps/web/src/styles", name), "utf8");

    expect(styles("components.css")).toMatch(/\.sign__shown\s*\{\s*font-family:\s*var\(--font-sign\);\s*\}/);
    expect(styles("scale.css")).toMatch(/--font-sign:\s*system-ui, sans-serif;/);
  });
});

describe("region", () => {
  it("is a place whose content changes while the screen stays", () => {
    const place = region([text("Eerst")]);
    document.body.append(place.root);
    expect(place.root.textContent).toBe("Eerst");

    place.show([text("Daarna"), null, false]);
    expect([...place.root.children].map((child) => child.textContent)).toEqual(["Daarna"]);

    place.show([]);
    expect(place.root.childElementCount).toBe(0);
  });

  // No box of its own: what is in it stands in the layout around it, and
  // an empty one leaves no gap.
  it("has no box of its own", () => {
    const css = readFileSync(join(import.meta.dirname, "../../apps/web/src/styles/components.css"), "utf8");

    expect(region().root.className).toBe("region");
    expect(css).toMatch(/\.region\s*\{\s*display:\s*contents;\s*\}/);
  });
});

describe("loading state", () => {
  it("says politely that something is on its way, with a ring for the eye", () => {
    const loading = loadingState("Ritten laden…");

    expect(loading.getAttribute("role")).toBe("status");
    // A screen reader says the text, and nothing of the ring.
    expect(loading.textContent).toBe("Ritten laden…");
    expect([...loading.children].map((part) => [part.className, part.getAttribute("aria-hidden")])).toEqual([
      ["loading-state__spinner", "true"],
      ["loading-state__text", null],
    ]);
  });
});

// The friendly window of step 3.5: a message that needs reading, with one
// button. Never alert().
describe("message dialog", () => {
  it("is a modal dialog with a title and one button, which has the focus", async () => {
    const closed = messageDialog({ title: "Te vroeg", text: "Turfer telt ritten vanaf 1 december 2026.", close: "Begrepen" });
    const dialog = document.querySelector("dialog");

    expect(dialog?.open).toBe(true);
    expect(document.getElementById(dialog?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Te vroeg");
    expect(dialog?.querySelectorAll("button")).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe("Begrepen");

    dialog?.querySelector("button")?.click();
    await closed;
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("goes away with Escape", async () => {
    const closed = messageDialog({ title: "Te vroeg", text: "x", close: "Begrepen" });
    document.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true }));

    await closed;
    expect(document.querySelector("dialog")).toBeNull();
  });
});

// The palette of the shared blocks: every colour a block may use, with its
// value in each theme. It is read from tokens.css itself, so it cannot drift
// from what the blocks really get.
describe("palette", () => {
  const tokens = readFileSync(join(import.meta.dirname, "../../apps/web/src/styles/tokens.css"), "utf8");
  // The variables of the dark theme, as the stylesheet has them.
  const inFile = [...(/\[data-theme="dark"\][^{]*\{([^}]*)\}/.exec(tokens)?.[1] ?? "").matchAll(/(--[\w-]+):\s*(#[0-9A-F]{6})\s*;/g)].map(
    ([, name = "", value = ""]) => [name, value],
  );
  const labels = Object.fromEntries(themes.map((theme) => [theme, `Thema ${theme}`]));
  const build = () => palette({ label: "Kleuren", css: tokens, themes: labels, uses: { "--accent": "De primaire knop en wat gekozen is." } });

  it("reads every colour of every theme from the stylesheet", () => {
    const read = themeColours(tokens);

    expect(read.map((entry) => entry.theme).sort()).toEqual([...themes].sort());
    expect(inFile.length).toBeGreaterThan(15);
    expect(read.find((entry) => entry.theme === "dark")?.colours).toEqual(inFile);
    for (const entry of read) {
      expect(entry.colours.map(([name]) => name), entry.theme).toEqual(inFile.map(([name]) => name));
    }
  });

  it("is a named list with a row per colour, by the name a stylesheet uses", () => {
    const list = build();

    expect(list.tagName).toBe("UL");
    expect(list.getAttribute("aria-label")).toBe("Kleuren");
    expect([...list.querySelectorAll(".palette__name")].map((name) => name.textContent)).toEqual(inFile.map(([name]) => name));
  });

  it("shows the value of a colour in each theme, as a block of that colour and as its code", () => {
    const list = build();
    const accent = [...list.querySelectorAll("li")].find((row) => row.querySelector(".palette__name")?.textContent === "--accent");
    const values = [...(accent?.querySelectorAll(".palette__value") ?? [])];

    expect(values.map((value) => value.querySelector(".palette__theme")?.textContent)).toEqual(themes.map((theme) => `Thema ${theme}`));
    expect(values.map((value) => value.querySelector(".palette__code")?.textContent)).toEqual(themes.map(() => "#FFD800"));
    for (const value of list.querySelectorAll(".palette__value")) {
      const chip = value.querySelector<HTMLElement>(".palette__chip");
      // For the eye only; the code beside it says the same.
      expect(chip?.getAttribute("aria-hidden")).toBe("true");
      expect(chip?.style.getPropertyValue("--line-colour")).toBe(value.querySelector(".palette__code")?.textContent);
    }
  });

  it("says what a colour is for", () => {
    const list = build();
    const uses = [...list.querySelectorAll(".palette__use")].map((use) => use.textContent);

    expect(uses).toEqual(["De primaire knop en wat gekozen is."]);
  });
});

// A real time beside the planned one, as in the artefact (L9 of the UI review
// of 3.9a): the time with its delay, red when late, blue when early, and on
// time the time alone. The sign says it without colour, and a screen reader
// hears it in words instead of the sign.
describe("real time", () => {
  it("shows a time that is late in red, with its delay, and says it in words", () => {
    const late = realTime({ time: "18:44", delay: 4, said: "4 minuten te laat" });

    expect(late.className).toBe("real-time real-time--late");
    expect([...late.childNodes].map((part) => [part.textContent, part instanceof Element ? part.getAttribute("aria-hidden") : null, part instanceof Element ? part.className : null])).toEqual([
      ["18:44", null, null],
      [" ", null, null],
      ["+4", "true", "real-time__delay"],
      [" (4 minuten te laat)", null, "visually-hidden"],
    ]);
  });

  it("shows a time that is early in blue, with its delay", () => {
    const early = realTime({ time: "09:08", delay: -2, said: "2 minuten te vroeg" });

    expect(early.className).toBe("real-time real-time--early");
    expect(early.textContent).toBe("09:08 -2 (2 minuten te vroeg)");
  });

  it("shows a time on time alone, without colour", () => {
    const onTime = realTime({ time: "18:10", delay: 0, said: "op tijd" });

    expect(onTime.className).toBe("real-time");
    expect(onTime.textContent).toBe("18:10");
  });
});
