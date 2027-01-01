// @vitest-environment happy-dom
// The controls of a form, each in Turfer's own style over a real form
// element: the field with its kinds, the date with its month grid, the time,
// the list to pick from, the list to type in, the choice group and the
// switch. Each test checks the role, the name and the keyboard.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { locales } from "@turfer/core";
import { createTranslator } from "@turfer/i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { button } from "../../apps/web/src/components/button.ts";
import { choiceGroup, setChoice, setChoiceColour, showChoices } from "../../apps/web/src/components/choice-group.ts";
import { combobox } from "../../apps/web/src/components/combobox.ts";
import { dateField, parseDay } from "../../apps/web/src/components/date-field.ts";
import { delayField, parseDelay, showDelay } from "../../apps/web/src/components/delay-field.ts";
import { field, parseClockTime, typingClockTime } from "../../apps/web/src/components/field.ts";
import { timeField } from "../../apps/web/src/components/time-field.ts";
import { monthGrid } from "../../apps/web/src/components/month-grid.ts";
import { select } from "../../apps/web/src/components/select.ts";
import { check } from "../../apps/web/src/components/check.ts";
import { toggle } from "../../apps/web/src/components/toggle.ts";

beforeEach(() => document.body.replaceChildren());

const press = (target: Element | null, key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target?.dispatchEvent(event);
  return event;
};
const type = (input: HTMLInputElement, value: string, event = "input") => {
  input.value = value;
  input.dispatchEvent(new Event(event, { bubbles: true }));
};
// A click with a mouse or a finger; the keyboard gives a click without one.
const tap = (target: Element | null) => target?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
const described = (input: Element) =>
  (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent);

describe("form field", () => {
  it("asks a phone for the keyboard with digits, without the arrows of a number field", () => {
    const count = field({ label: "Ritten op die kaart", name: "count", type: "number" });
    const distance = field({ label: "Afstand in km", name: "distance", type: "decimal" });

    expect([count.input.type, count.input.inputMode]).toEqual(["text", "numeric"]);
    expect([distance.input.type, distance.input.inputMode]).toEqual(["text", "decimal"]);
  });

  it("links its hint, and its error beside it", () => {
    const distance = field({ label: "Afstand in km", name: "distance", type: "decimal", hint: "Bijvoorbeeld 6,5." });
    document.body.append(distance.root);

    expect(described(distance.input)).toEqual(["Bijvoorbeeld 6,5."]);

    distance.setError("Vul een afstand in.");
    expect(described(distance.input)).toEqual(["Bijvoorbeeld 6,5.", "Vul een afstand in."]);

    distance.setError(null);
    expect(described(distance.input)).toEqual(["Bijvoorbeeld 6,5."]);
  });

  it("says in its label that it may stay empty", () => {
    const note = field({ label: "Notitie", name: "note", optional: "optioneel", value: "Omleiding", maxLength: 30 });

    expect(note.root.querySelector("label")?.textContent).toBe("Notitie (optioneel)");
    expect(note.input.required).toBe(false);
    expect(note.input.value).toBe("Omleiding");
    expect(note.input.maxLength).toBe(30);
  });

  // A real e-mail field, so that a phone shows the keyboard with @ and a
  // password manager knows what to fill in; the page checks it, not the
  // browser (the form says novalidate).
  it("asks for an e-mail address as one, without corrections", () => {
    const address = field({ label: "E-mailadres", name: "email", type: "email", autocomplete: "email" });

    expect([address.input.type, address.input.inputMode, address.input.autocomplete]).toEqual(["email", "email", "email"]);
    expect(address.input.getAttribute("autocapitalize")).toBe("none");
    expect(address.input.getAttribute("spellcheck")).toBe("false");
  });

  // NIST SP 800-63B-4 asks to let a password be shown rather than typed
  // twice (Beslissingen 2027-01-01).
  it("hides a password, and shows it with the button beside it until that is pressed again", () => {
    const password = field({ label: "Wachtwoord", name: "password", type: "password", autocomplete: "new-password", reveal: { show: "Toon", hide: "Verberg" } });
    document.body.append(password.root);
    const shower = password.root.querySelector(".field__control button");
    if (!(shower instanceof HTMLButtonElement)) throw new Error("no button to show the password");

    expect([password.input.type, password.input.autocomplete, password.input.getAttribute("spellcheck")]).toEqual(["password", "new-password", "false"]);
    expect(password.input.getAttribute("autocapitalize")).toBe("none");
    // Its words say what it does next; a button whose words change is no
    // toggle as well (aria-pressed), or a screen reader hears "Verberg,
    // pressed" (WAI-ARIA, the button pattern).
    expect([shower.textContent, shower.type, shower.hasAttribute("aria-pressed"), shower.getAttribute("aria-controls")]).toEqual(["Toon", "button", false, password.input.id]);

    password.input.value = " een zin met spaties ";
    shower.click();
    expect([password.input.type, shower.textContent, shower.hasAttribute("aria-pressed")]).toEqual(["text", "Verberg", false]);
    expect(password.input.value).toBe(" een zin met spaties ");

    shower.click();
    expect([password.input.type, shower.textContent, shower.hasAttribute("aria-pressed")]).toEqual(["password", "Toon", false]);
  });

  // A page that is left, as for Google, the browser may keep and bring back
  // with Back as it was: a password typed there, or shown, would stand
  // there for whoever presses Back. So it goes, hidden again, whenever the
  // page is left; the other fields stay (the first external review of
  // turfer#117; Beslissingen 2027-01-01).
  it("empties and hides a password once the page is left, so that Back does not bring it back, and leaves the other fields as typed", () => {
    const address = field({ label: "E-mailadres", name: "email", type: "email" });
    const password = field({ label: "Wachtwoord", name: "password", type: "password", reveal: { show: "Toon", hide: "Verberg" } });
    document.body.append(address.root, password.root);
    const shower = password.root.querySelector(".field__control button");
    if (!(shower instanceof HTMLButtonElement)) throw new Error("no button to show the password");
    address.input.value = "invented.person@example.com";
    password.input.value = "a sentence of my own";
    shower.click();

    window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));

    expect([password.input.value, password.input.type, shower.textContent]).toEqual(["", "password", "Toon"]);
    expect(address.input.value).toBe("invented.person@example.com");
  });

  // What empties a password on leaving holds no field itself: one that left
  // the page goes, password and all.
  it("lets go of a password field that left the page", async () => {
    vi.resetModules();
    const fresh = await import("../../apps/web/src/components/field.ts");
    const watched = (() => {
      const password = fresh.field({ label: "Wachtwoord", name: "password", type: "password", reveal: { show: "Toon", hide: "Verberg" } });
      password.input.value = "a sentence of my own";
      document.body.append(password.root);
      return new WeakRef(password.input);
    })();
    document.body.replaceChildren();
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    for (let round = 0; round < 4; round++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      collect();
    }
    expect(watched.deref()).toBeUndefined();
  });

  it("takes small buttons beside it, such as now", () => {
    const now = button({ label: "nu", kind: "secondary", size: "compact" });
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time", actions: [now] });

    expect(departure.root.querySelector(".field__control")?.lastElementChild).toBe(now);
  });

  // A screen fills a field through the block, never on the input itself, so
  // what a field does with its value stays in one place.
  it("takes a value from the screen without telling it back as typed", () => {
    const distance = field({ label: "Afstand in km", name: "distance", type: "decimal" });
    const typed = vi.fn();
    distance.input.addEventListener("input", typed);
    distance.input.addEventListener("change", typed);

    distance.setValue("6,5");
    expect(distance.input.value).toBe("6,5");
    distance.setValue("");
    expect(distance.input.value).toBe("");
    expect(typed).not.toHaveBeenCalled();
  });
});

describe("time field with now", () => {
  const labels = { now: "nu" };

  it("is a time field with a button beside it that fills in the time now", () => {
    const changed = vi.fn();
    const departure = timeField({ label: "Gepland vertrek", name: "departure", labels, now: () => "07:42", onChange: changed });
    document.body.append(departure.root);
    const now = departure.root.querySelector<HTMLButtonElement>(".field__control button");

    expect([departure.input.type, departure.input.inputMode]).toEqual(["text", "numeric"]);
    expect(now?.textContent).toBe("nu");
    expect(now?.type).toBe("button");
    now?.click();
    expect(departure.input.value).toBe("07:42");
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("tidies a typed time before it tells the screen", () => {
    const seen: string[] = [];
    const departure = timeField({ label: "Gepland vertrek", name: "departure", labels, now: () => "07:42", onChange: () => seen.push(departure.input.value) });
    type(departure.input, "742", "change");

    expect(seen).toEqual(["07:42"]);
  });

  it("starts with the time of a ride that is changed", () => {
    const arrival = timeField({ label: "Geplande aankomst", name: "arrival", labels, now: () => "07:42", value: "08:10" });

    expect(arrival.input.value).toBe("08:10");
  });
});

describe("delay field", () => {
  const labels = { less: "Een minuut minder", more: "Een minuut meer" };

  it.each([
    ["+3", 3],
    ["3", 3],
    ["-2", -2],
    ["−2", -2],
    ["0", 0],
    ["", null],
    [" +1440 ", 1440],
    ["-1440", -1440],
  ])("reads %j as %j minutes", (typed, minutes) => {
    expect(parseDelay(typed)).toBe(minutes);
  });

  it.each(["1441", "-1441", "drie", "+", "1,5", "12345"])("reads %j as no delay", (typed) => {
    expect(parseDelay(typed)).toBeUndefined();
  });

  it("shows a delay with its sign, and nothing for none", () => {
    expect([showDelay(3), showDelay(-2), showDelay(0), showDelay(null)]).toEqual(["+3", "-2", "0", ""]);
  });

  // Two buttons, no more: on time is 0, reached with a step or typed. An
  // empty field stays unknown, so a ride without a delay counts for nothing.
  it("steps a minute at a time with − and +, and has no other button", () => {
    const changed = vi.fn();
    const late = delayField({ label: "Vertraging bij vertrek", name: "late", labels, value: null, onChange: changed });
    document.body.append(late.root);
    const buttons = [...late.root.querySelectorAll<HTMLButtonElement>(".field__control button")];
    const [less, more] = buttons;

    expect(late.input.value).toBe("");
    expect(buttons.map((step) => step.textContent)).toEqual(["−", "+"]);
    expect([less?.getAttribute("aria-label"), more?.getAttribute("aria-label")]).toEqual(["Een minuut minder", "Een minuut meer"]);
    more?.click();
    more?.click();
    expect(late.input.value).toBe("+2");
    less?.click();
    less?.click();
    expect(late.input.value).toBe("0");
    less?.click();
    expect(late.input.value).toBe("-1");
    expect(changed).toHaveBeenCalledTimes(5);
  });

  it("asks a phone for digits and starts with the delay of a ride that is changed", () => {
    const late = delayField({ label: "Vertraging bij aankomst", name: "late_in", labels, value: 4 });

    expect([late.input.type, late.input.inputMode]).toEqual(["text", "numeric"]);
    expect(late.input.value).toBe("+4");
  });

  // A day late at most, as the server allows: a step never goes past it.
  it("never steps past a day", () => {
    const late = delayField({ label: "Vertraging bij vertrek", name: "late", labels, value: 1440 });
    const [less, more] = late.root.querySelectorAll<HTMLButtonElement>(".field__control button");
    more?.click();
    expect(late.input.value).toBe("+1440");

    late.setValue("-1440");
    less?.click();
    expect(late.input.value).toBe("-1440");
  });

  it("steps on from what was typed, and from nothing when that is no delay", () => {
    const late = delayField({ label: "Vertraging bij vertrek", name: "late", labels, value: null });
    const [, more] = late.root.querySelectorAll<HTMLButtonElement>(".field__control button");
    type(late.input, "+5");
    more?.click();
    expect(late.input.value).toBe("+6");

    type(late.input, "veel");
    more?.click();
    expect(late.input.value).toBe("+1");
  });
});

// What an empty field shows: the two ways of writing, as a visitor reads them.
describe("the forms of a day and a time", () => {
  it("are dd/mm/jjjj and uu:mm", () => {
    const { t } = createTranslator("nl");

    expect(t("date.placeholder")).toBe("dd/mm/jjjj");
    expect(t("time.placeholder")).toBe("uu:mm");
  });
});

describe("time field", () => {
  it.each([
    ["07:42", "07:42"],
    ["7:42", "07:42"],
    ["742", "07:42"],
    ["0742", "07:42"],
    ["7u42", "07:42"],
    ["7.42", "07:42"],
    ["19 05", "19:05"],
    ["23:59", "23:59"],
    ["00:00", "00:00"],
  ])("reads %s as %s", (typed, time) => {
    expect(parseClockTime(typed)).toBe(time);
  });

  it.each(["", "7", "24:00", "12:60", "half acht", "1:2:3"])("reads %j as no time", (typed) => {
    expect(parseClockTime(typed)).toBeNull();
  });

  // While a time is typed, the colon comes as soon as the digits make a
  // time: a keypad of digits has none. Three digits make a time only from
  // 3 on (742 is 7:42); 022 or 123 may still become 02:24 or 12:30.
  it.each([
    ["0224", "02:24"],
    ["1230", "12:30"],
    ["742", "7:42"],
    ["7:425", "7:425"],
    ["7:42", "7:42"],
    ["022", "022"],
    ["123", "123"],
    ["07", "07"],
    ["2460", "2460"],
    ["999", "999"],
    ["12345", "12345"],
    ["7u42", "7u42"],
  ])("shows %j as %j while it is typed", (typed, shown) => {
    expect(typingClockTime(typed)).toBe(shown);
  });

  it("puts in the colon as the digits are typed, and leaves a deletion alone", () => {
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time" });
    document.body.append(departure.root);
    const press = (value: string, inputType: string) => {
      departure.input.value = value;
      departure.input.setSelectionRange(value.length, value.length);
      departure.input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
      return departure.input.value;
    };

    expect(["0", "02", "022", "0224"].map((value) => press(value, "insertText"))).toEqual(["0", "02", "022", "02:24"]);
    expect(press("02:2", "deleteContentBackward")).toBe("02:2");
    expect(press("02:22", "insertText")).toBe("02:22");
  });

  // Safari fires no change on leaving a field whose value a script set last,
  // as the colon: the field tells it then, once, so the screen still hears
  // of the time and the time is tidied.
  it("tells the time on leaving, also when the browser fires no change after the colon", () => {
    const told: string[] = [];
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time" });
    document.body.append(departure.root);
    departure.input.addEventListener("change", () => told.push(departure.input.value));
    departure.input.focus();
    departure.input.value = "742";
    departure.input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    departure.input.blur();

    expect(told).toEqual(["07:42"]);
    expect(departure.input.value).toBe("07:42");
  });

  it("tells the time once when the browser fires the change itself", () => {
    const told: string[] = [];
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time" });
    document.body.append(departure.root);
    departure.input.addEventListener("change", () => told.push(departure.input.value));
    departure.input.focus();
    departure.input.value = "742";
    departure.input.dispatchEvent(new Event("change", { bubbles: true }));
    departure.input.blur();
    departure.input.focus();
    departure.input.blur();

    expect(told).toEqual(["07:42"]);
  });

  // Typed in the middle, the field waits: a colon put in would move what
  // is being typed.
  it("leaves the time alone while something is typed in the middle", () => {
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time" });
    document.body.append(departure.root);
    departure.input.value = "0224";
    departure.input.setSelectionRange(2, 2);
    departure.input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));

    expect(departure.input.value).toBe("0224");
  });

  // A field of Turfer's own: the browser draws no clock.
  it("is a text field with digits that tidies what was typed", () => {
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time" });
    type(departure.input, "742", "change");

    expect([departure.input.type, departure.input.inputMode]).toEqual(["text", "numeric"]);
    expect(departure.input.value).toBe("07:42");
  });

  // One way to write a time: uu:mm, two digits each, on a clock of 24 hours.
  it.each([
    ["7.05", "07:05"],
    ["1942", "19:42"],
    ["0:07", "00:07"],
  ])("shows %s as uu:mm, %s", (typed, time) => {
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time" });
    type(departure.input, typed, "change");

    expect(departure.input.value).toBe(time);
    expect(departure.input.value).toMatch(/^\d{2}:\d{2}$/);
  });

  it("leaves what it cannot read, for the screen to explain", () => {
    const departure = field({ label: "Gepland vertrek", name: "departure", type: "time" });
    type(departure.input, "half acht", "change");

    expect(departure.input.value).toBe("half acht");
  });
});

const calendar = { open: "Kalender openen", previousMonth: "Vorige maand", nextMonth: "Volgende maand" };

describe("month grid", () => {
  const build = (options: Partial<Parameters<typeof monthGrid>[0]> = {}) => {
    const grid = monthGrid({
      month: "2026-12",
      today: "2026-12-21",
      locale: "nl",
      labels: calendar,
      onPick: vi.fn(),
      ...options,
    });
    document.body.append(grid.root);
    return grid;
  };
  const days = () => [...document.querySelectorAll<HTMLButtonElement>(".month-grid__day")];
  const day = (name: string) => days().find((candidate) => candidate.getAttribute("aria-label") === name);
  const title = () => document.querySelector(".month-grid__title")?.textContent;

  // A screen may follow the month on show, as the month beside the rides on
  // a wide screen (wish (d)): at first, after Vorige and Volgende, and after
  // a month the screen shows itself.
  it("says which month it shows, at first and whenever that changes", () => {
    const heard: string[] = [];
    const grid = build({ min: "2026-11-01", max: "2026-12-21", onMonth: (month) => heard.push(month) });
    document.querySelector<HTMLButtonElement>('[aria-label="Vorige maand"]')?.click();
    document.querySelector<HTMLButtonElement>('[aria-label="Volgende maand"]')?.click();
    grid.show("2026-11");
    grid.show("2026-11");

    expect(heard).toEqual(["2026-12", "2026-11", "2026-12", "2026-11"]);
  });

  it("shows a month from Monday on, with every day named in full", () => {
    build();

    expect(title()).toBe("december 2026");
    expect([...document.querySelectorAll(".month-grid__weekday")].map((weekday) => weekday.textContent)).toEqual([
      "ma",
      "di",
      "wo",
      "do",
      "vr",
      "za",
      "zo",
    ]);
    expect(days()).toHaveLength(31);
    // 1 December 2026 is a Tuesday: one empty place before it.
    expect(document.querySelectorAll(".month-grid__blank")).toHaveLength(1);
    expect(days()[0]?.getAttribute("aria-label")).toBe("dinsdag 1 december 2026");
    expect(days()[0]?.textContent).toBe("1");
  });

  it("marks today and the chosen day, not only by colour", () => {
    build({ selected: "2026-12-03" });

    expect(day("maandag 21 december 2026")?.getAttribute("aria-current")).toBe("date");
    expect(day("donderdag 3 december 2026")?.getAttribute("aria-pressed")).toBe("true");
    expect(days().filter((candidate) => candidate.getAttribute("aria-pressed") === "true")).toHaveLength(1);
  });

  it("is one stop for the Tab key: the chosen day, else today", () => {
    build({ selected: "2026-12-03" });
    expect(days().filter((candidate) => candidate.tabIndex === 0).map((candidate) => candidate.textContent)).toEqual(["3"]);

    document.body.replaceChildren();
    build();
    expect(days().filter((candidate) => candidate.tabIndex === 0).map((candidate) => candidate.textContent)).toEqual(["21"]);
  });

  it("moves with the arrow keys, a day or a week at a time", () => {
    const grid = build({ selected: "2026-12-03" });
    grid.focus();

    press(document.activeElement, "ArrowRight");
    expect(document.activeElement?.textContent).toBe("4");
    press(document.activeElement, "ArrowDown");
    expect(document.activeElement?.textContent).toBe("11");
    press(document.activeElement, "ArrowLeft");
    press(document.activeElement, "ArrowUp");
    expect(document.activeElement?.textContent).toBe("3");
    expect(days().filter((candidate) => candidate.tabIndex === 0)).toHaveLength(1);
  });

  it("goes on into the next month, and back", () => {
    const grid = build({ selected: "2026-12-31" });
    grid.focus();

    press(document.activeElement, "ArrowRight");
    expect(title()).toBe("januari 2027");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("vrijdag 1 januari 2027");

    press(document.activeElement, "PageUp");
    expect(title()).toBe("december 2026");
    expect(document.activeElement?.textContent).toBe("1");
  });

  it("picks a day with a click, which is also Enter and the space bar on a button", () => {
    const onPick = vi.fn();
    build({ onPick });
    day("donderdag 3 december 2026")?.click();

    expect(onPick).toHaveBeenCalledWith("2026-12-03");
  });

  // The date picker of step 3.5 begins on 1 December 2026 and ends today.
  it("offers no day before the first or after the last one", () => {
    const grid = build({ min: "2026-12-01", max: "2026-12-21", selected: "2026-12-21" });
    grid.focus();
    const [previous, next] = [...document.querySelectorAll<HTMLButtonElement>(".month-grid__head button")];

    expect(previous?.getAttribute("aria-label")).toBe("Vorige maand");
    expect(next?.getAttribute("aria-label")).toBe("Volgende maand");
    expect([previous?.disabled, next?.disabled]).toEqual([true, true]);
    expect(day("dinsdag 22 december 2026")?.disabled).toBe(true);
    expect(day("maandag 21 december 2026")?.disabled).toBe(false);

    press(document.activeElement, "ArrowRight");
    expect(document.activeElement?.textContent).toBe("21");
    press(document.activeElement, "PageUp");
    expect(title()).toBe("december 2026");
  });

  // A screen may stay open past midnight: today and the last day may be
  // asked each time the grid is drawn, so that the new day can be picked.
  it("follows a today and a last day that move on", () => {
    let now = "2026-12-21";
    const grid = build({ min: "2026-12-01", today: () => now, max: () => now });
    expect(day("dinsdag 22 december 2026")?.disabled).toBe(true);
    expect(day("maandag 21 december 2026")?.getAttribute("aria-current")).toBe("date");

    now = "2026-12-22";
    grid.refresh();
    expect(day("dinsdag 22 december 2026")?.disabled).toBe(false);
    expect(day("dinsdag 22 december 2026")?.getAttribute("aria-current")).toBe("date");
    expect(day("maandag 21 december 2026")?.hasAttribute("aria-current")).toBe(false);
    expect(day("woensdag 23 december 2026")?.disabled).toBe(true);
  });

  // A day outside the first and the last one can still be typed in the date
  // field. The grid then must not hand the Tab key to that day, which is
  // off: nobody could reach the days with the keyboard.
  it("gives the Tab key to the nearest day that can be picked when the chosen day cannot", () => {
    const grid = build({ min: "2026-12-01", max: "2026-12-21", selected: "2026-12-25" });
    const stops = () => days().filter((candidate) => candidate.tabIndex === 0);

    expect(stops().map((candidate) => [candidate.textContent, candidate.disabled])).toEqual([["21", false]]);
    grid.focus();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("maandag 21 december 2026");

    grid.show("2026-12", "2026-11-28");
    expect(stops().map((candidate) => [candidate.textContent, candidate.disabled])).toEqual([["1", false]]);
  });

  // A whole month outside the first and the last day has no day to stand
  // on. The grid then shows the nearest month that has one, so the keyboard
  // still reaches the days.
  it("shows the nearest month with a day that can be picked when asked for a month without one", () => {
    const grid = build({ min: "2026-12-01", max: "2026-12-21" });
    const stops = () => days().filter((candidate) => candidate.tabIndex === 0);

    grid.show("2027-03", "2027-03-15");
    expect(title()).toBe("december 2026");
    expect(stops().map((candidate) => [candidate.textContent, candidate.disabled])).toEqual([["21", false]]);
    grid.focus();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("maandag 21 december 2026");
    press(document.activeElement, "ArrowLeft");
    expect(document.activeElement?.textContent).toBe("20");

    grid.show("2026-09", "2026-09-10");
    expect(title()).toBe("december 2026");
    expect(stops().map((candidate) => [candidate.textContent, candidate.disabled])).toEqual([["1", false]]);
  });

  it("opens on the month asked for when no first or last day is set", () => {
    const grid = build();
    grid.show("2027-03", "2027-03-15");

    expect(title()).toBe("maart 2027");
  });

  // A press on a month button inside the open date field keeps the focus on
  // the day (the field does that, so its panel stays open). The days are
  // then drawn anew: the focus must land on a day again, or the arrow keys
  // would do nothing.
  it("keeps the focus on a day when the month is turned while a day has it", () => {
    const grid = build({ selected: "2026-12-03" });
    grid.focus();
    const [previous, next] = [...document.querySelectorAll<HTMLButtonElement>(".month-grid__head button")];

    next?.click();
    expect(title()).toBe("januari 2027");
    expect(document.activeElement?.classList.contains("month-grid__day")).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("vrijdag 1 januari 2027");
    press(document.activeElement, "ArrowRight");
    expect(document.activeElement?.textContent).toBe("2");

    previous?.click();
    expect(title()).toBe("december 2026");
    expect(document.activeElement?.classList.contains("month-grid__day")).toBe(true);
  });

  it("leaves the focus on a month button that was used with the keyboard", () => {
    build();
    const next = [...document.querySelectorAll<HTMLButtonElement>(".month-grid__head button")][1];
    next?.focus();
    next?.click();

    expect(document.activeElement).toBe(next);
  });

  // A button that is switched off cannot hold the focus.
  it("moves the focus to a day when the month button under it is switched off", () => {
    build({ min: "2026-11-01", max: "2026-12-21" });
    const previous = [...document.querySelectorAll<HTMLButtonElement>(".month-grid__head button")][0];
    previous?.focus();
    previous?.click();

    expect(title()).toBe("november 2026");
    expect(previous?.disabled).toBe(true);
    expect(document.activeElement?.classList.contains("month-grid__day")).toBe(true);
  });

  it("turns the page with its two buttons", () => {
    build();
    const [previous, next] = [...document.querySelectorAll<HTMLButtonElement>(".month-grid__head button")];

    next?.click();
    expect(title()).toBe("januari 2027");
    previous?.click();
    previous?.click();
    expect(title()).toBe("november 2026");
    // November 2026 begins on a Sunday: six empty places.
    expect(document.querySelectorAll(".month-grid__blank")).toHaveLength(6);
    expect(days()).toHaveLength(30);
  });

  // The calendar of step 3.5 shows the rides of a day in the same grid.
  it("can show something on a day, and say it too", () => {
    build({ cell: (date) => (date === "2026-12-03" ? { detail: "2", name: "2 ritten", marked: true } : undefined) });
    const third = day("donderdag 3 december 2026, 2 ritten");

    expect(third?.className).toContain("month-grid__day--marked");
    expect(third?.querySelector(".month-grid__detail")?.textContent).toBe("2");
  });

  // The calendar of the rides shows the month before as well where there is
  // room for it. Every day of it can be reached with the keyboard through the
  // month above it, so it adds no stop for the Tab key.
  it("can show the month before under the month it shows", () => {
    const onPick = vi.fn();
    const grid = build({ month: "2027-01", today: "2027-01-15", min: "2026-12-01", max: "2027-01-15", previous: true, onPick, cell: (date) => (date === "2026-12-24" ? { detail: "2", name: "2 ritten" } : undefined) });
    const titles = () => [...document.querySelectorAll(".month-grid__title")].map((title) => title.textContent);
    const before = () => [...document.querySelectorAll<HTMLButtonElement>(".month-grid__before .month-grid__day")];

    expect(titles()).toEqual(["januari 2027", "december 2026"]);
    expect(before()).toHaveLength(31);
    expect(before().every((button) => button.tabIndex === -1)).toBe(true);
    expect(document.querySelectorAll('.month-grid__day[tabindex="0"]')).toHaveLength(1);
    day("donderdag 24 december 2026, 2 ritten")?.click();
    expect(onPick).toHaveBeenCalledWith("2026-12-24");

    // It follows the month above it, and goes when asked.
    document.querySelector<HTMLButtonElement>('[aria-label="Vorige maand"]')?.click();
    expect(titles()).toEqual(["december 2026", "november 2026"]);
    // A month before the first day shows, with no day to pick.
    expect(before().every((button) => button.disabled)).toBe(true);
    grid.setPrevious(false);
    expect(titles()).toEqual(["december 2026"]);
  });

  // After a ride is wiped, its day counts one less: the grid draws the month
  // it shows anew, and stays on that month.
  it("can be drawn anew on the month it shows", () => {
    const rides = new Map([["2026-11-30", 2]]);
    const grid = build({ cell: (date) => (rides.has(date) ? { detail: String(rides.get(date)) } : undefined) });
    document.querySelector<HTMLButtonElement>('[aria-label="Vorige maand"]')?.click();
    expect(day("maandag 30 november 2026")?.querySelector(".month-grid__detail")?.textContent).toBe("2");

    rides.set("2026-11-30", 1);
    grid.refresh();

    expect(title()).toBe("november 2026");
    expect(day("maandag 30 november 2026")?.querySelector(".month-grid__detail")?.textContent).toBe("1");
  });

  // Every day is a new element after the drawing. A day that had the focus
  // keeps it, or the arrow keys would do nothing more.
  it("keeps the keyboard on its day when it is drawn anew", () => {
    const grid = build();
    const before = document.querySelector<HTMLButtonElement>('.month-grid__day[tabindex="0"]');
    before?.focus();
    const name = before?.getAttribute("aria-label");
    grid.refresh();

    expect(document.activeElement).not.toBe(before);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(name);
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(document.activeElement?.getAttribute("aria-label")).not.toBe(name);
    expect(document.activeElement?.classList.contains("month-grid__day")).toBe(true);
  });

  it("takes no focus that was outside its days when it is drawn anew", () => {
    const grid = build();
    const previous = document.querySelector<HTMLButtonElement>('[aria-label="Vorige maand"]');
    previous?.focus();
    grid.refresh();

    expect(document.activeElement).toBe(previous);
  });
});

describe("date field", () => {
  it.each([
    ["21/12/2026", "2026-12-21"],
    ["3-12-2026", "2026-12-03"],
    ["3.1.2027", "2027-01-03"],
    ["2026-12-21", "2026-12-21"],
    ["21/12/26", "2026-12-21"],
    [" 21 / 12 / 2026 ", "2026-12-21"],
    // The keypad of a phone may have digits only: no slash, point or dash.
    ["21122026", "2026-12-21"],
    ["03012027", "2027-01-03"],
    ["211226", "2026-12-21"],
  ])("reads %s as %s", (typed, date) => {
    expect(parseDay(typed)).toBe(date);
  });

  it.each(["", "31/02/2027", "12/21/2026", "gisteren", "21/12", "0/1/2027", "31022027", "2112202", "2112", "211220266"])(
    "reads %j as no day",
    (typed) => {
      expect(parseDay(typed)).toBeNull();
    },
  );

  const build = (onChange = vi.fn()) => {
    const date = dateField({
      label: "Datum",
      name: "date",
      value: "2026-12-21",
      today: "2026-12-21",
      min: "2026-12-01",
      max: "2026-12-21",
      locale: "nl",
      labels: calendar,
      onChange,
    });
    document.body.append(date.root);
    return date;
  };
  const opener = () => document.querySelector<HTMLButtonElement>(".field__toggle");
  const popup = () => document.querySelector<HTMLElement>(".popup");

  // A field of Turfer's own: the browser draws no calendar.
  it("is a text field with its label that shows the day the Belgian way", () => {
    const date = build();

    expect(date.input.type).toBe("text");
    expect(date.input.labels?.[0]?.textContent).toBe("Datum");
    expect(date.input.value).toBe("21/12/2026");
    expect(date.value()).toBe("2026-12-21");
  });

  // The day as the language writes it: day, month, year, with two, two and
  // four digits. German sets points between them, the others slashes.
  it.each([
    ["nl", "03/12/2026", "21/01/2027"],
    ["fr", "03/12/2026", "21/01/2027"],
    ["de", "03.12.2026", "21.01.2027"],
    ["en", "03/12/2026", "21/01/2027"],
  ] as const)("shows the day as the language %s writes it", (locale, first, second) => {
    const date = dateField({ label: "Datum", name: "date", value: "2026-12-03", today: "2026-12-21", locale, labels: calendar });

    expect(date.input.value).toBe(first);
    date.setValue("2027-01-21");
    expect(date.input.value).toBe(second);
    // Whatever it shows, a form gets the day as the API takes it.
    expect(date.value()).toBe("2027-01-21");
  });

  it("knows every language of Turfer", () => {
    expect([...locales]).toEqual(["nl", "fr", "de", "en"]);
  });

  // Whatever the language shows, every way of writing can be typed.
  it.each(["21.12.2026", "21/12/2026", "21-12-2026"])("takes %s in any language", (typed) => {
    for (const locale of locales) {
      const date = dateField({ label: "Datum", name: "date", today: "2026-12-21", locale, labels: calendar });
      type(date.input, typed, "change");

      expect(date.value(), locale).toBe("2026-12-21");
    }
  });

  it("takes a day that was typed, and tidies it", () => {
    const onChange = vi.fn();
    const date = build(onChange);
    type(date.input, "3-12-2026", "change");

    expect(date.value()).toBe("2026-12-03");
    expect(date.input.value).toBe("03/12/2026");
    expect(onChange).toHaveBeenCalledWith("2026-12-03");
  });

  it("has no day while it cannot read what was typed, and leaves the text", () => {
    const date = build();
    type(date.input, "31/02/2027", "change");

    expect(date.value()).toBeNull();
    expect(date.input.value).toBe("31/02/2027");
  });

  it("opens its month grid from a button, on the chosen day", () => {
    build();

    expect(opener()?.getAttribute("aria-label")).toBe("Kalender openen");
    expect(opener()?.getAttribute("aria-expanded")).toBe("false");
    expect(popup()?.hidden).toBe(true);

    opener()?.click();

    expect(opener()?.getAttribute("aria-expanded")).toBe("true");
    expect(popup()?.hidden).toBe(false);
    expect(popup()?.getAttribute("role")).toBe("dialog");
    expect(popup()?.getAttribute("aria-label")).toBe("Kalender openen");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("maandag 21 december 2026");
  });

  // A form may stay open past midnight: the calendar that opens then offers
  // the day that began.
  it("offers the day that began since the field was made, once its calendar opens", () => {
    let now = "2026-12-21";
    const date = dateField({ label: "Datum", name: "date", value: "2026-12-21", today: () => now, min: "2026-12-01", max: () => now, locale: "nl", labels: calendar });
    document.body.append(date.root);
    const day22 = () => [...document.querySelectorAll<HTMLButtonElement>(".month-grid__day")].find((day) => day.textContent === "22");
    opener()?.click();
    expect(day22()?.disabled).toBe(true);
    opener()?.click();

    now = "2026-12-22";
    opener()?.click();
    expect(day22()?.disabled).toBe(false);
    day22()?.click();
    expect(date.value()).toBe("2026-12-22");
  });

  it("takes the day that was picked, and closes", () => {
    const onChange = vi.fn();
    const date = build(onChange);
    opener()?.click();
    [...document.querySelectorAll<HTMLButtonElement>(".month-grid__day")].find((day) => day.textContent === "3")?.click();

    expect(date.value()).toBe("2026-12-03");
    expect(date.input.value).toBe("03/12/2026");
    expect(onChange).toHaveBeenCalledWith("2026-12-03");
    expect(popup()?.hidden).toBe(true);
    expect(document.activeElement).toBe(opener());
  });

  it("opens on a day that can be picked when the typed day lies past the last one", () => {
    const date = build();
    type(date.input, "25/12/2026", "change");
    opener()?.click();

    expect(date.value()).toBe("2026-12-25");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("maandag 21 december 2026");
  });

  it("opens on a month with a day that can be picked when the typed day lies months past the last one", () => {
    const date = build();
    type(date.input, "15/03/2027", "change");
    opener()?.click();

    expect(document.querySelector(".month-grid__title")?.textContent).toBe("december 2026");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("maandag 21 december 2026");
  });

  // A form reads the day under the name of the field as the API takes it,
  // 2026-12-21, not as it is shown, 21/12/2026.
  it("is in its form under its name as a day the API takes", () => {
    const date = build();
    const around = document.createElement("form");
    around.append(date.root);
    document.body.append(around);
    const sent = () => [...new FormData(around).entries()];

    expect(sent()).toEqual([["date", "2026-12-21"]]);

    type(date.input, "3-12-2026", "change");
    expect(sent()).toEqual([["date", "2026-12-03"]]);

    opener()?.click();
    [...document.querySelectorAll<HTMLButtonElement>(".month-grid__day")].find((day) => day.textContent === "5")?.click();
    expect(sent()).toEqual([["date", "2026-12-05"]]);

    date.setValue("2026-12-07");
    expect(sent()).toEqual([["date", "2026-12-07"]]);

    // What cannot be read is no day: the form gets nothing to mistake for one.
    type(date.input, "31/02/2027", "change");
    expect(sent()).toEqual([["date", ""]]);
    date.setValue(null);
    expect(sent()).toEqual([["date", ""]]);
  });

  it("keeps the label on the field one types in", () => {
    const date = build();

    expect(date.input.labels?.[0]?.textContent).toBe("Datum");
    expect(date.input.name).toBe("");
  });

  it("closes with Escape and gives the focus back", () => {
    const date = build();
    opener()?.click();
    const event = press(document.activeElement, "Escape");

    expect(popup()?.hidden).toBe(true);
    expect(document.activeElement).toBe(opener());
    expect(date.value()).toBe("2026-12-21");
    // The dialog around it must not close too.
    expect(event.defaultPrevented).toBe(true);
  });

  it("closes when the focus goes elsewhere", () => {
    build();
    opener()?.click();
    popup()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));

    expect(popup()?.hidden).toBe(true);
  });

  it("can be set from the screen, such as to today", () => {
    const date = build();
    date.setValue("2026-12-05");

    expect(date.input.value).toBe("05/12/2026");
    date.setValue(null);
    expect(date.input.value).toBe("");
    expect(date.value()).toBeNull();
  });
});

describe("list to pick from", () => {
  const places = [
    { value: "first", label: "Aan het begin" },
    { value: "after-1", label: "Na Gent Zuid" },
    { value: "last", label: "Aan het einde" },
  ];
  const build = (onChange = vi.fn()) => {
    const place = select({ label: "Op deze plek", name: "place", options: places, value: "last", onChange });
    document.body.append(place.root);
    return place;
  };
  const options = () => document.querySelector<HTMLFieldSetElement>(".select__options");
  const radios = () => [...document.querySelectorAll<HTMLInputElement>(".select__options input[type=radio]")];

  it("is a button named by its label and its choice, closed at first", () => {
    const place = build();

    expect(place.button.type).toBe("button");
    expect(
      (place.button.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent),
    ).toEqual(["Op deze plek", "Aan het einde"]);
    expect(place.button.getAttribute("aria-expanded")).toBe("false");
    expect(options()?.hidden).toBe(true);
    // No list that the browser draws.
    expect(place.root.querySelector("select")).toBeNull();
  });

  it("holds real radio buttons, so the arrow keys work as everywhere", () => {
    build();

    expect(options()?.querySelector("legend")?.textContent).toBe("Op deze plek");
    expect(radios().map((radio) => radio.labels?.[0]?.textContent)).toEqual(places.map((place) => place.label));
    expect(new Set(radios().map((radio) => radio.name)).size).toBe(1);
    expect(radios().map((radio) => radio.checked)).toEqual([false, false, true]);
  });

  // A form reads the choice under the name the screen gave, as for any field.
  it("is in its form under its own name", () => {
    const place = build();
    const around = document.createElement("form");
    around.append(place.root);
    document.body.append(around);

    expect(new Set(radios().map((radio) => radio.name))).toEqual(new Set(["place"]));
    expect(new FormData(around).get("place")).toBe("last");

    radios()[0]?.click();
    expect(new FormData(around).get("place")).toBe("first");
  });

  it("says its hint with the button and with the list", () => {
    const place = select({ label: "Op deze plek", name: "place", options: places, value: "last", hint: "Waar de halte in de route komt." });
    document.body.append(place.root);

    expect(described(place.button)).toEqual(["Waar de halte in de route komt."]);
    expect(described(options() as Element)).toEqual(["Waar de halte in de route komt."]);
    expect(build().button.getAttribute("aria-describedby")).toBeNull();
  });

  it("opens on its choice", () => {
    const place = build();
    place.button.click();

    expect(place.button.getAttribute("aria-expanded")).toBe("true");
    expect(options()?.hidden).toBe(false);
    expect(document.activeElement).toBe(radios()[2]);
  });

  it("takes a choice made with the keyboard and stays open for the next arrow", () => {
    const onChange = vi.fn();
    const place = build(onChange);
    place.button.click();
    radios()[1]?.click();

    expect(onChange).toHaveBeenCalledWith("after-1");
    expect(place.value()).toBe("after-1");
    expect(place.button.textContent).toBe("Na Gent Zuid");
    expect(options()?.hidden).toBe(false);
  });

  // A screen that acts on a choice, such as one that goes to another
  // address for it, hears it once the list closes: the arrow keys walk the
  // list, and a screen drawn anew on each arrow closed the list under the
  // keyboard (found in a review of the whole code).
  it("says what was picked once the list closes, not on each arrow", async () => {
    const onPicked = vi.fn();
    const place = select({ label: "Op deze plek", name: "place", options: places, value: "last", onPicked });
    document.body.append(place.root);
    place.button.click();
    radios()[1]?.click();
    radios()[0]?.click();

    expect(onPicked).not.toHaveBeenCalled();
    press(document.activeElement, "Enter");
    expect(onPicked).toHaveBeenCalledExactlyOnceWith("first");
    // Opened and closed on the same choice: nothing was picked.
    place.button.click();
    press(document.activeElement, "Escape");
    expect(onPicked).toHaveBeenCalledTimes(1);
    // A tap picks and closes.
    place.button.click();
    tap(radios()[2]?.labels?.[0] ?? null);
    await new Promise((resolve) => setTimeout(resolve));
    expect(onPicked).toHaveBeenLastCalledWith("last");
    expect(onPicked).toHaveBeenCalledTimes(2);
  });

  // Found by CodeRabbit: a press on Back closed the list first, and the pick
  // that close made drew the page anew under the press, so Back went
  // nowhere. Only Enter or a tap picks; any other close keeps the choice the
  // list opened on, for a list that says what was picked.
  it("keeps the choice it opened on when it closes without a pick", () => {
    const onPicked = vi.fn();
    const onChange = vi.fn();
    const place = select({ label: "Op deze plek", name: "place", options: places, value: "last", onChange, onPicked });
    const elsewhere = document.createElement("button");
    document.body.append(place.root, elsewhere);
    const closes = [
      () => press(document.activeElement, "Escape"),
      () => elsewhere.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })),
      () => elsewhere.focus(),
    ];

    for (const close of closes) {
      place.button.click();
      radios()[0]?.click();
      close();

      expect(options()?.hidden).toBe(true);
      expect(place.value()).toBe("last");
      expect(place.button.textContent).toBe("Aan het einde");
      expect(radios().map((radio) => radio.checked)).toEqual([false, false, true]);
      expect(onChange).toHaveBeenLastCalledWith("last");
    }
    expect(onPicked).not.toHaveBeenCalled();
  });

  it("closes on a tap, on Enter and on Escape, and gives the focus back", async () => {
    const place = build();

    // After the tap itself, so the radio button can still take it.
    place.button.click();
    tap(radios()[0]?.labels?.[0] ?? null);
    expect(options()?.hidden).toBe(false);
    await new Promise((resolve) => setTimeout(resolve));
    expect(options()?.hidden).toBe(true);
    expect(document.activeElement).toBe(place.button);

    place.button.click();
    press(document.activeElement, "Enter");
    expect(options()?.hidden).toBe(true);

    place.button.click();
    const escape = press(document.activeElement, "Escape");
    expect(options()?.hidden).toBe(true);
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(place.button);
  });

  // A press moves the focus to whatever around it can hold it, such as the
  // main part of the page, before the click arrives: the list would close
  // under the finger and the choice would be lost.
  it("keeps the focus where it is while an option is pressed", () => {
    const place = build();
    place.button.click();
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    radios()[0]?.labels?.[0]?.dispatchEvent(press);

    expect(press.defaultPrevented).toBe(true);
    expect(options()?.hidden).toBe(false);
  });

  it("closes when the focus goes elsewhere", () => {
    const place = build();
    place.button.click();
    place.button.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));

    expect(options()?.hidden).toBe(true);
  });

  it("can be set from the screen", () => {
    const place = build();
    place.setValue("first");

    expect(place.value()).toBe("first");
    expect(place.button.textContent).toBe("Aan het begin");
    expect(radios().map((radio) => radio.checked)).toEqual([true, false, false]);
  });
});

describe("list to type in", () => {
  const stops = ["Gent Zuid", "Gent Korenmarkt", "Gent Sint-Pietersstation", "Zwijnaarde Dorp"];
  const build = (onChange = vi.fn()) => {
    const stop = combobox({ label: "Van (halte)", name: "from", options: stops, labels: { toggle: "Toon de lijst" }, heading: "Je haltes", onChange });
    document.body.append(stop.root);
    return stop;
  };
  const listbox = () => document.querySelector<HTMLElement>("[role=listbox]");
  const shown = () => [...document.querySelectorAll<HTMLElement>("[role=option]")].map((option) => option.textContent);
  const active = (input: HTMLInputElement) => document.getElementById(input.getAttribute("aria-activedescendant") ?? "");

  it("is a text field with its label that says it has a list", () => {
    const stop = build();

    expect(stop.input.labels?.[0]?.textContent).toBe("Van (halte)");
    expect(stop.input.getAttribute("role")).toBe("combobox");
    expect(stop.input.getAttribute("aria-autocomplete")).toBe("list");
    expect(stop.input.getAttribute("aria-expanded")).toBe("false");
    expect(stop.input.getAttribute("aria-controls")).toBe(listbox()?.id);
    expect(stop.input.getAttribute("autocomplete")).toBe("off");
    expect(document.querySelector<HTMLElement>(".popup")?.hidden).toBe(true);
  });

  it("shows what fits the letters typed, whatever their case", () => {
    const stop = build();
    type(stop.input, "KOR");

    expect(stop.input.getAttribute("aria-expanded")).toBe("true");
    expect(shown()).toEqual(["Gent Korenmarkt"]);
    expect(document.querySelector(".popup__heading")?.textContent).toBe("Je haltes");
  });

  it("stays closed when nothing fits, and keeps what was typed", () => {
    const onChange = vi.fn();
    const stop = build(onChange);
    type(stop.input, "Nieuwe halte");

    expect(stop.input.getAttribute("aria-expanded")).toBe("false");
    expect(stop.input.value).toBe("Nieuwe halte");
    expect(onChange).toHaveBeenLastCalledWith("Nieuwe halte");
  });

  it("walks the list with the arrow keys and takes one with Enter", () => {
    const onChange = vi.fn();
    const stop = build(onChange);
    type(stop.input, "gent");

    press(stop.input, "ArrowDown");
    expect(active(stop.input)?.textContent).toBe("Gent Zuid");
    expect(active(stop.input)?.getAttribute("aria-selected")).toBe("true");
    press(stop.input, "ArrowDown");
    press(stop.input, "ArrowDown");
    press(stop.input, "ArrowDown");
    expect(active(stop.input)?.textContent).toBe("Gent Zuid");
    press(stop.input, "ArrowUp");
    expect(active(stop.input)?.textContent).toBe("Gent Sint-Pietersstation");

    const enter = press(stop.input, "Enter");
    expect(stop.input.value).toBe("Gent Sint-Pietersstation");
    expect(stop.input.getAttribute("aria-expanded")).toBe("false");
    expect(stop.input.getAttribute("aria-activedescendant")).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith("Gent Sint-Pietersstation");
    // The form around it is not sent by the same key.
    expect(enter.defaultPrevented).toBe(true);
  });

  it("lets Enter through when the list is closed, so the form can be sent", () => {
    const stop = build();

    expect(press(stop.input, "Enter").defaultPrevented).toBe(false);
  });

  it("opens the whole list with the arrow down, or with its button", () => {
    const stop = build();
    press(stop.input, "ArrowDown");
    expect(shown()).toEqual(stops);

    press(stop.input, "Escape");
    expect(stop.input.getAttribute("aria-expanded")).toBe("false");

    const toggleButton = stop.root.querySelector<HTMLButtonElement>(".field__toggle");
    expect(toggleButton?.getAttribute("aria-label")).toBe("Toon de lijst");
    expect(toggleButton?.tabIndex).toBe(-1);
    toggleButton?.click();
    expect(shown()).toEqual(stops);
    toggleButton?.click();
    expect(stop.input.getAttribute("aria-expanded")).toBe("false");
  });

  it("takes an option that is tapped", () => {
    const onChange = vi.fn();
    const stop = build(onChange);
    type(stop.input, "zw");
    document.querySelector<HTMLElement>("[role=option]")?.click();

    expect(stop.input.value).toBe("Zwijnaarde Dorp");
    expect(stop.input.getAttribute("aria-expanded")).toBe("false");
    expect(onChange).toHaveBeenLastCalledWith("Zwijnaarde Dorp");
  });

  // Two stops may carry one name: a second line tells them apart, and the
  // field says which one was picked, by its value, not by its name.
  describe("with options that carry a value", () => {
    const markets = [
      { label: "Markt", value: "first", detail: "Teststad" },
      { label: "Markt", value: "second", detail: "Voorbeeldgem" },
      { label: "Gent Zuid", value: "third" },
    ];
    const buildMarkets = (onChange = vi.fn()) => {
      const stop = combobox({ label: "Naar (halte)", name: "to", options: markets, labels: { toggle: "Toon de lijst" }, onChange });
      document.body.append(stop.root);
      return stop;
    };
    const details = () => [...document.querySelectorAll("[role=option]")].map((option) => option.querySelector(".combobox__detail")?.textContent ?? null);

    it("shows the second line under the name, and finds an option by it too", () => {
      const stop = buildMarkets();
      type(stop.input, "markt");

      expect(shown()).toEqual(["Markt, Teststad", "Markt, Voorbeeldgem"]);
      expect(details()).toEqual(["Teststad", "Voorbeeldgem"]);

      type(stop.input, "voorbeeld");
      expect(shown()).toEqual(["Markt, Voorbeeldgem"]);
    });

    it("says which option was picked, by tap or by Enter, until the text is changed", () => {
      const onChange = vi.fn();
      const stop = buildMarkets(onChange);
      expect(stop.picked()).toBeNull();

      type(stop.input, "markt");
      document.querySelectorAll<HTMLElement>("[role=option]")[1]?.click();
      expect(stop.input.value).toBe("Markt");
      expect(stop.picked()).toBe("second");
      expect(onChange).toHaveBeenLastCalledWith("Markt");

      type(stop.input, "Markt ");
      expect(stop.picked()).toBeNull();
      // Typed back to the same name, it is a name that two options carry,
      // no longer a pick.
      type(stop.input, "Markt");
      expect(stop.picked()).toBeNull();

      press(stop.input, "ArrowDown");
      press(stop.input, "Enter");
      expect(stop.input.value).toBe("Markt");
      expect(stop.picked()).toBe("first");

      // Text that is set without typing, such as a quick choice, is no pick.
      stop.input.value = "Gent Zuid";
      expect(stop.picked()).toBeNull();
    });

    it("starts with the value it is given, as long as the text is its name", () => {
      const stop = combobox({ label: "Naar (halte)", name: "to", options: markets, labels: { toggle: "Toon de lijst" }, value: "Markt", picked: "second" });

      expect(stop.picked()).toBe("second");
    });
  });

  it("lets a press on the field itself through, to put the cursor there", () => {
    const stop = build();
    const onField = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    const onButton = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    stop.input.dispatchEvent(onField);
    stop.root.querySelector(".field__toggle")?.dispatchEvent(onButton);

    expect(onField.defaultPrevented).toBe(false);
    expect(onButton.defaultPrevented).toBe(true);
  });

  it("closes with Escape without changing the text, and when the focus goes elsewhere", () => {
    const stop = build();
    type(stop.input, "gent");
    const escape = press(stop.input, "Escape");

    expect(stop.input.value).toBe("gent");
    expect(stop.input.getAttribute("aria-expanded")).toBe("false");
    expect(escape.defaultPrevented).toBe(true);

    type(stop.input, "gent");
    stop.input.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
    expect(stop.input.getAttribute("aria-expanded")).toBe("false");
  });

  it("takes a new list, such as the stops of another line", () => {
    const stop = build();
    stop.setOptions(["Melle Leeuw"]);
    press(stop.input, "ArrowDown");

    expect(shown()).toEqual(["Melle Leeuw"]);
  });

  // The stops of the line of a ride first, each direction under its own
  // heading. Every other stop can still be found by typing, and picked:
  // also one with the name of another, which only the list tells apart.
  describe("with a shorter list first", () => {
    const ofLine = { groups: [{ heading: "Haltes van lijn 34", options: ["Gent Sint-Pietersstation", "Gent Zuid"] }], others: "Andere haltes" };
    // What the open list shows: each group by its name, with its options.
    const groups = () =>
      [...(listbox()?.querySelectorAll<HTMLElement>("[role=group]") ?? [])].map((group) => [
        document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent,
        ...[...group.querySelectorAll("[role=option]")].map((option) => option.textContent),
      ]);
    const headingsSeen = () =>
      [...document.querySelectorAll<HTMLElement>(".popup__heading")].filter((heading) => !heading.closest("[hidden]")).map((heading) => heading.textContent);

    it("offers it in its order, under its heading instead of the heading of the field, with the arrow down or its button", () => {
      const stop = build();
      stop.setShortlist(ofLine);
      press(stop.input, "ArrowDown");

      expect(groups()).toEqual([["Haltes van lijn 34", "Gent Sint-Pietersstation", "Gent Zuid"]]);
      expect(headingsSeen()).toEqual(["Haltes van lijn 34"]);

      press(stop.input, "Escape");
      stop.root.querySelector<HTMLButtonElement>(".field__toggle")?.click();
      expect(groups()).toEqual([["Haltes van lijn 34", "Gent Sint-Pietersstation", "Gent Zuid"]]);
    });

    it("finds what is typed in it first, and then among the other options under their own heading", () => {
      const stop = build();
      stop.setShortlist(ofLine);
      type(stop.input, "gent");

      expect(groups()).toEqual([
        ["Haltes van lijn 34", "Gent Sint-Pietersstation", "Gent Zuid"],
        ["Andere haltes", "Gent Korenmarkt"],
      ]);

      type(stop.input, "zw");
      expect(groups()).toEqual([["Andere haltes", "Zwijnaarde Dorp"]]);

      type(stop.input, "Nieuwe halte");
      expect(stop.input.getAttribute("aria-expanded")).toBe("false");
      expect(stop.input.value).toBe("Nieuwe halte");
      // The arrow down then offers the shorter list, as its button does.
      press(stop.input, "ArrowDown");
      expect(groups()).toEqual([["Haltes van lijn 34", "Gent Sint-Pietersstation", "Gent Zuid"]]);
    });

    it("walks every group with the arrow keys, and takes an option of the others", () => {
      const onChange = vi.fn();
      const stop = build(onChange);
      stop.setShortlist(ofLine);
      type(stop.input, "gent");

      press(stop.input, "ArrowDown");
      expect(active(stop.input)?.textContent).toBe("Gent Sint-Pietersstation");
      press(stop.input, "ArrowDown");
      press(stop.input, "ArrowDown");
      expect(active(stop.input)?.textContent).toBe("Gent Korenmarkt");
      press(stop.input, "Enter");

      expect(stop.input.value).toBe("Gent Korenmarkt");
      expect(onChange).toHaveBeenLastCalledWith("Gent Korenmarkt");
    });

    it("shows several groups, each a group of the list named by its heading", () => {
      const stop = build();
      stop.setShortlist({
        groups: [
          { heading: "Richting Zwijnaarde Dorp", options: ["Gent Sint-Pietersstation", "Zwijnaarde Dorp"] },
          { heading: "Richting Gent Korenmarkt", options: ["Gent Korenmarkt"] },
        ],
        others: "Andere haltes",
      });
      press(stop.input, "ArrowDown");

      expect(groups()).toEqual([
        ["Richting Zwijnaarde Dorp", "Gent Sint-Pietersstation", "Zwijnaarde Dorp"],
        ["Richting Gent Korenmarkt", "Gent Korenmarkt"],
      ]);
      // A group belongs to the list, and an option to its group.
      for (const group of listbox()?.querySelectorAll("[role=group]") ?? []) {
        expect(group.closest("[role=listbox]")).toBe(listbox());
        expect(group.querySelectorAll("[role=option]").length).toBeGreaterThan(0);
      }
      expect(listbox()?.querySelectorAll("[role=option]")).toHaveLength(3);
    });

    // A screen may hand it groups without options: the button and the arrow
    // down then still open the list, with every option.
    it("offers every option under the heading of the field when the shorter list has none", () => {
      const stop = build();
      stop.setShortlist({ groups: [{ heading: "Haltes van lijn 34", options: [] }], others: "Andere haltes" });
      press(stop.input, "ArrowDown");

      expect(groups()).toEqual([]);
      expect(shown()).toEqual(stops);
      expect(headingsSeen()).toEqual(["Je haltes"]);
    });

    // A screen that hands it a new shorter list on each key, as the ride
    // form does: the list is drawn once per key, not once more for that.
    it("draws the open list once per key when the screen hands it a new shorter list on each", () => {
      const onChange = vi.fn();
      const stop = build(onChange);
      onChange.mockImplementation(() => stop.setShortlist(ofLine));
      stop.setShortlist(ofLine);
      type(stop.input, "gent");
      const draw = vi.spyOn(listbox() ?? document.body, "replaceChildren");
      type(stop.input, "gent z");

      expect(draw).toHaveBeenCalledTimes(1);
      expect(groups()).toEqual([["Haltes van lijn 34", "Gent Zuid"]]);
    });

    it("follows a new shorter list while it is open, and offers every option again without one", () => {
      const stop = build();
      stop.setShortlist(ofLine);
      press(stop.input, "ArrowDown");
      stop.setShortlist({ groups: [{ heading: "Haltes van lijn 3", options: ["Zwijnaarde Dorp"] }], others: "Andere haltes" });
      expect(groups()).toEqual([["Haltes van lijn 3", "Zwijnaarde Dorp"]]);

      stop.setShortlist(null);
      expect(groups()).toEqual([]);
      expect(shown()).toEqual(stops);
      expect(headingsSeen()).toEqual(["Je haltes"]);
    });

    describe("of options that carry a value", () => {
      const inTeststad = { label: "Markt", value: "first", detail: "Teststad" };
      const zuid = { label: "Gent Zuid", value: "third" };
      const markets = [inTeststad, { label: "Markt", value: "second", detail: "Voorbeeldgem" }, zuid];
      const buildMarkets = () => {
        const stop = combobox({ label: "Naar (halte)", name: "to", options: markets, labels: { toggle: "Toon de lijst" } });
        document.body.append(stop.root);
        stop.setShortlist({ groups: [{ heading: "Haltes van lijn 3", options: [inTeststad, zuid] }], others: "Andere haltes" });
        return stop;
      };

      // An option is told from another by its value, not by its name.
      it("offers among the others an option whose name one in the shorter list carries too, and takes it by its value", () => {
        const stop = buildMarkets();
        type(stop.input, "markt");

        expect(groups()).toEqual([
          ["Haltes van lijn 3", "Markt, Teststad"],
          ["Andere haltes", "Markt, Voorbeeldgem"],
        ]);
        document.querySelectorAll<HTMLElement>("[role=option]")[1]?.click();
        expect(stop.input.value).toBe("Markt");
        expect(stop.picked()).toBe("second");
      });

      it("keeps a pick, and the text, when the shorter list changes or goes", () => {
        const stop = buildMarkets();
        type(stop.input, "markt");
        document.querySelectorAll<HTMLElement>("[role=option]")[1]?.click();

        stop.setShortlist({ groups: [{ heading: "Haltes van lijn 7", options: [zuid] }], others: "Andere haltes" });
        expect(stop.input.value).toBe("Markt");
        expect(stop.picked()).toBe("second");
        stop.setShortlist(null);
        expect(stop.picked()).toBe("second");
      });

      it("starts with the value it is given, also one that is not in the shorter list", () => {
        const stop = combobox({ label: "Naar (halte)", name: "to", options: markets, labels: { toggle: "Toon de lijst" }, value: "Markt", picked: "second" });
        stop.setShortlist({ groups: [{ heading: "Haltes van lijn 3", options: [zuid] }], others: "Andere haltes" });

        expect(stop.picked()).toBe("second");
      });
    });
  });

  it("shows its error as any field does", () => {
    const stop = build();
    stop.setError("Kies een halte.");

    expect(stop.input.getAttribute("aria-invalid")).toBe("true");
    expect(described(stop.input)).toEqual(["Kies een halte."]);
  });
});

describe("choice group", () => {
  const lines = [
    { value: "3", label: "Lijn 3", colour: "#0056A4" },
    { value: "70a", label: "Lijn 70a" },
  ];

  // The quick choice of a line follows what is typed in the field next to it.
  it("can be set from the screen, and to nothing", () => {
    const onChange = vi.fn();
    const group = choiceGroup({ legend: "Lijn snel kiezen", name: "line", options: lines, value: "3", onChange, look: "lines" });
    const chosen = () => [...group.querySelectorAll<HTMLInputElement>("input")].filter((radio) => radio.checked).map((radio) => radio.value);

    setChoice(group, "70a");
    expect(chosen()).toEqual(["70a"]);

    setChoice(group, null);
    expect(chosen()).toEqual([]);

    setChoice(group, "a line that is not offered");
    expect(chosen()).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
  });

  // The quick choice of a line offers only the lines that stop where the
  // ride boards; the others come back once that stop is gone from Van.
  it("can show only some of its choices, and every one again", () => {
    const group = choiceGroup({ legend: "Lijn snel kiezen", name: "line", options: lines, value: null, onChange: vi.fn(), look: "lines" });
    const onShow = () => [...group.querySelectorAll<HTMLElement>(".choice-group__option")].filter((option) => !option.hidden).map((option) => option.querySelector("input")?.value);

    showChoices(group, new Set(["70a"]));
    expect(onShow()).toEqual(["70a"]);

    showChoices(group, new Set());
    expect(onShow()).toEqual([]);

    showChoices(group, new Set(["3", "a line that is not offered"]));
    expect(onShow()).toEqual(["3"]);

    showChoices(group, null);
    expect(onShow()).toEqual(["3", "70a"]);
  });

  it("can show its legend", () => {
    const group = choiceGroup({ legend: "Lijn snel kiezen", name: "line", options: lines, value: "3", onChange: vi.fn(), legendShown: true });

    expect(group.querySelector("legend")?.className).toBe("choice-group__legend");
  });

  it("offers lines as their badges, each still a named radio button", () => {
    const group = choiceGroup({ legend: "Lijn snel kiezen", name: "line", options: lines, value: "3", onChange: vi.fn(), look: "lines" });
    document.body.append(group);
    const radios = [...group.querySelectorAll<HTMLInputElement>("input[type=radio]")];

    expect(group.className).toBe("choice-group choice-group--lines");
    expect(radios.map((radio) => radio.labels?.[0]?.querySelector(".visually-hidden")?.textContent)).toEqual(["Lijn 3", "Lijn 70a"]);
    expect(radios.map((radio) => radio.labels?.[0]?.querySelector(".line-badge [aria-hidden=true]")?.textContent)).toEqual(["3", "70a"]);
    expect(radios[0]?.labels?.[0]?.querySelector<HTMLElement>(".line-badge")?.style.getPropertyValue("--line-colour")).toBe("#0056A4");
  });

  // A colour picked for a line shows at once on its badge, before it is kept.
  it("paints the badge of one line from the screen, and leaves the others", () => {
    const group = choiceGroup({ legend: "Lijn snel kiezen", name: "line", options: lines, value: "3", onChange: vi.fn(), look: "lines" });
    const colourOf = (value: string) =>
      group.querySelector<HTMLElement>(`input[value="${value}"] + label .line-badge`)?.style.getPropertyValue("--line-colour");

    setChoiceColour(group, "70a", "#E40521");
    expect([colourOf("3"), colourOf("70a")]).toEqual(["#0056A4", "#E40521"]);

    setChoiceColour(group, "3", null);
    expect([colourOf("3"), colourOf("70a")]).toEqual(["", "#E40521"]);

    setChoiceColour(group, "a line that is not offered", "#15882E");
    expect([colourOf("3"), colourOf("70a")]).toEqual(["", "#E40521"]);
  });

  it("offers colours as dots, each with its name", () => {
    const onChange = vi.fn();
    const group = choiceGroup({
      legend: "Kleur van de lijn",
      name: "colour",
      options: [
        { value: "#0056A4", label: "Blauw", colour: "#0056A4" },
        { value: "#19A070", label: "Groen", colour: "#19A070" },
      ],
      value: "#0056A4",
      onChange,
      look: "swatches",
    });
    document.body.append(group);
    const radios = [...group.querySelectorAll<HTMLInputElement>("input[type=radio]")];

    expect(group.className).toBe("choice-group choice-group--swatches");
    expect(radios.map((radio) => radio.labels?.[0]?.textContent)).toEqual(["Blauw", "Groen"]);
    expect(radios[1]?.labels?.[0]?.querySelector<HTMLElement>(".swatch")?.style.getPropertyValue("--line-colour")).toBe("#19A070");

    radios[1]?.click();
    expect(onChange).toHaveBeenCalledWith("#19A070");
  });
});

describe("switch", () => {
  it("is a real checkbox that says it is a switch, with its label", () => {
    const onChange = vi.fn();
    const detour = toggle({ label: "Omleiding of extra route", name: "detour", onChange, hint: "Die afstand wordt niet hergebruikt." });
    document.body.append(detour.root);

    expect(detour.input.type).toBe("checkbox");
    expect(detour.input.getAttribute("role")).toBe("switch");
    expect(detour.input.labels?.[0]?.textContent).toBe("Omleiding of extra route");
    expect(detour.input.checked).toBe(false);
    expect(described(detour.input)).toEqual(["Die afstand wordt niet hergebruikt."]);

    detour.input.click();
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("can start switched on", () => {
    expect(toggle({ label: "Dashboard delen", name: "share", checked: true }).input.checked).toBe(true);
  });
});

// A yes given on purpose, such as agreeing to the terms: a checkbox, never a
// switch, so that a screen reader says what it is.
describe("check", () => {
  it("is a real checkbox with its label, not a switch, empty until ticked", () => {
    const onChange = vi.fn();
    const agree = check({ label: "Ik ga akkoord met de gebruiksvoorwaarden.", name: "terms", onChange, hint: "Nog een concept." });
    document.body.append(agree.root);

    expect(agree.input.type).toBe("checkbox");
    expect(agree.input.getAttribute("role")).toBeNull();
    expect(agree.input.labels?.[0]?.textContent).toBe("Ik ga akkoord met de gebruiksvoorwaarden.");
    expect(agree.input.checked).toBe(false);
    expect(described(agree.input)).toEqual(["Nog een concept."]);

    agree.input.labels?.[0]?.click();
    expect(agree.input.checked).toBe(true);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("can start ticked", () => {
    expect(check({ label: "Ja", name: "yes", checked: true }).input.checked).toBe(true);
  });

  // As a field: what is wrong stands under the label, and the box says so.
  it("says what is wrong under its label, and forgets it again", () => {
    const agree = check({ label: "Ik ben 13 jaar of ouder.", name: "age", hint: "Zo zegt de wet het." });
    document.body.append(agree.root);

    agree.setError("Vink dit aan om te registreren.");
    expect(agree.input.getAttribute("aria-invalid")).toBe("true");
    expect(described(agree.input)).toEqual(["Zo zegt de wet het.", "Vink dit aan om te registreren."]);

    agree.setError(null);
    expect(agree.input.hasAttribute("aria-invalid")).toBe(false);
    expect(described(agree.input)).toEqual(["Zo zegt de wet het."]);
  });
});
