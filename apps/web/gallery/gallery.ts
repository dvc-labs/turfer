// The overview of the shared blocks: every block in every state, three
// sample screens that fill the zones of the page, and the not-found screen
// of Turfer itself. It exists for the tests
// and for `npm run dev` (at /gallery/); the build of the server leaves it
// out. It is a screen like any other: made of blocks alone. Its words are
// invented sample data, not text of Turfer.
import "../src/components/styles.ts";
import { themeChoices, themes } from "@turfer/core";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { bars } from "../src/components/bars.ts";
import { button, buttonLink, buttonRow, setBusy, setKind } from "../src/components/button.ts";
import { fileButton, setFileBusy } from "../src/components/file-button.ts";
import { card } from "../src/components/card.ts";
import { choiceGroup, setChoiceColour, showChoices } from "../src/components/choice-group.ts";
import { combobox } from "../src/components/combobox.ts";
import { dateField } from "../src/components/date-field.ts";
import { delayField } from "../src/components/delay-field.ts";
import { celebrate } from "../src/components/confetti.ts";
import { confirmDialog, messageDialog } from "../src/components/dialog.ts";
import { disclosure, disclosureButton } from "../src/components/disclosure.ts";
import { emptyState } from "../src/components/empty-state.ts";
import { field } from "../src/components/field.ts";
import { form, formWide } from "../src/components/form.ts";
import { lineBadge } from "../src/components/line-badge.ts";
import { list, listRow, pager, rowButton, rowLink } from "../src/components/list.ts";
import { loadingState } from "../src/components/loading-state.ts";
import { menu, menuAction, setMenuMark } from "../src/components/menu.ts";
import { monthGrid } from "../src/components/month-grid.ts";
import { renderPage } from "../src/components/page.ts";
import { routeLine } from "../src/components/route-line.ts";
import { routeStops } from "../src/components/route-stops.ts";
import { palette } from "../src/components/palette.ts";
import { pill } from "../src/components/pill.ts";
import { progressList } from "../src/components/progress-list.ts";
import { ranking } from "../src/components/ranking.ts";
import { realTime } from "../src/components/real-time.ts";
import { subheading } from "../src/components/section.ts";
import { segmentFields } from "../src/components/segment-fields.ts";
import { select } from "../src/components/select.ts";
import { columns, hint, label, link, row, sign, stack, text } from "../src/components/text.ts";
import { showRegistration } from "../src/register.ts";
import { accountLink } from "../src/components/account-link.ts";
import { lineIcon } from "../src/components/line-icon.ts";
import { themeIcon } from "../src/components/theme-icon.ts";
import { tile, tileGrid } from "../src/components/tile.ts";
import { timeField } from "../src/components/time-field.ts";
import { closeToast, showToast } from "../src/components/toast.ts";
import { check } from "../src/components/check.ts";
import { toggle } from "../src/components/toggle.ts";
import { sayWrite, writeMessages } from "../src/components/write-message.ts";
import { colourTokens } from "../src/components/tokens.ts";
import { showNotFound } from "../src/not-found.ts";
import { applyTheme, followSystem } from "../src/theme.ts";

const { locale, t } = createTranslator(pickLocale(navigator.languages));
document.documentElement.lang = locale;
applyTheme();
followSystem();

// A fixed day, so the page looks the same on every run.
const today = "2026-12-21";
const calendar = { open: t("date.open"), previousMonth: t("date.previousMonth"), nextMonth: t("date.nextMonth") };
const nothing = () => undefined;

const lines = [
  { value: "3", label: "Lijn 3", colour: "#0056A4" },
  { value: "34", label: "Lijn 34" },
  { value: "70a", label: "Lijn 70a", colour: "#19A070" },
  { value: "N70a", label: "Lijn N70a", colour: "#E40521" },
];
const stops = ["Gent Zuid", "Gent Korenmarkt", "Gent Sint-Pietersstation", "Zwijnaarde Dorp", "Melle Leeuw"];
// Two stops of one name that came through the API with a municipality: the
// municipality is a second line under each.
const twins = [
  { label: "Markt", value: "markt-melle", detail: "Melle" },
  { label: "Markt", value: "markt-merelbeke", detail: "Merelbeke" },
];

const ridesOn = (day: string) => (["2026-12-03", "2026-12-20"].includes(day) ? { detail: "2", name: "2 ritten", marked: true } : undefined);

const rideRows = () => [
  listRow({
    // The day of the week above the date, as the rides show it.
    lead: ["ma", "21/12"],
    title: [lineBadge({ line: "3", name: "Lijn 3", colour: "#0056A4" }), " Gent Zuid ", sign("→", "naar"), " Gent Korenmarkt"],
    meta: "07:42 tot 07:51 · 9 min · 2,1 km",
    // The actions of a row, each named for the row it is for.
    actions: [
      rowLink({ label: "Terugrit", name: "Terugrit voor de rit van 21 december 2026 om 07:42", href: "/" }),
      rowLink({ label: "Bewerk", name: "Bewerk de rit van 21 december 2026 om 07:42", href: "/" }),
      rowButton({ label: "Wis", name: "Wis de rit van 21 december 2026 om 07:42", onClick: nothing }),
    ],
  }),
  listRow({
    lead: "20 dec",
    title: [lineBadge({ line: "70a", name: "Lijn 70a", colour: "#19A070" }), " Zwijnaarde Dorp ", sign("→", "naar"), " Gent Sint-Pietersstation"],
    // A real time that differs from the plan: red when late, blue when
    // early, with its delay; on time, the time alone.
    meta: {
      inline: [
        "17:05 tot 17:31 · echt ",
        realTime({ time: "17:04", delay: -1, said: "1 minuut te vroeg" }),
        " tot ",
        realTime({ time: "17:35", delay: 4, said: "4 minuten te laat" }),
        " · 31 min · 8,4 km",
      ],
    },
    actions: [rowLink({ label: "Bewerk", name: "Bewerk de rit van 20 december 2026 om 17:05", href: "/" })],
  }),
  listRow({ title: "Een rij zonder dag ervoor", meta: "Zoals een halte in een route" }),
];

const rideTiles = () =>
  tileGrid([
    tile({ label: "Ritten", value: "12", of: "/ 15", detail: "minimum 10" }),
    tile({ label: "Terugverdiend", value: "€ 24,80", detail: "van € 31", tone: "good", progress: { value: 0.8, label: "Terugverdiend" } }),
    tile({ label: "Prijs per rit", value: "€ 2,58", detail: "los ticket € 3,00" }),
    tile({ label: "Te laat", value: "3", detail: "van 12 ritten", progress: { value: 0.25, label: "Te laat", tone: "late" } }),
  ]);

// Naar as the ride form offers it once a line is chosen: the stops after
// the boarding stop in each direction, and every other stop when typed.
function toStops() {
  const to = combobox({ label: "Naar (halte)", name: "to", options: [...stops, ...twins], labels: { toggle: t("list.show") }, heading: "Je haltes" });
  to.setShortlist({
    groups: [
      { heading: "Richting Zwijnaarde Dorp", options: ["Gent Sint-Pietersstation", "Zwijnaarde Dorp"] },
      { heading: "Richting Gent Korenmarkt", options: ["Gent Zuid", "Gent Korenmarkt"] },
    ],
    others: "Andere haltes",
  });
  return to;
}

// The form of a ride. On the overview with its own buttons, as a form that
// keeps itself; on the sample screen in its card, with the main action of
// the page (main), as the ride form of the app (Beslissingen 2026-12-30).
function rideForm(main = false): { root: HTMLElement; save: HTMLButtonElement } {
  const quick = choiceGroup({ legend: "Lijn snel kiezen", name: "quick-line", options: lines, value: "34", onChange: nothing, look: "lines", legendShown: true });
  setChoiceColour(quick, "34", "#19A070");
  const departure = timeField({
    label: "Gepland vertrek",
    name: "departure",
    placeholder: t("time.placeholder"),
    labels: { now: "nu" },
    now: () => "07:42",
  });
  const late = delayField({
    label: "Vertraging bij vertrek",
    name: "late",
    optional: "optioneel",
    placeholder: t("rideForm.delayPlaceholder"),
    value: 3,
    labels: { less: t("rideForm.less"), more: t("rideForm.more") },
  });
  const distance = field({ label: "Afstand in km", name: "distance", type: "decimal", optional: "optioneel", hint: "Bijvoorbeeld 6,5." });
  const line = combobox({ label: "Lijn", name: "line", options: lines.map((known) => known.value), labels: { toggle: t("list.show") }, heading: "Je lijnen" });
  const inForm = button({ label: "Rit bewaren", type: "submit" });
  const ride = form({
    name: "Rit toevoegen",
    children: [
      dateField({
        label: "Datum",
        name: "date",
        value: today,
        today,
        min: "2026-12-01",
        max: today,
        locale,
        labels: calendar,
        placeholder: t("date.placeholder"),
      }).root,
      line.root,
      formWide(quick),
      // A colour picked for the chosen line shows on its badge at once.
      formWide(
        choiceGroup({
          legend: "Kleur van de lijn",
          name: "colour",
          options: [
            { value: "#0056A4", label: "Blauw", colour: "#0056A4" },
            { value: "#19A070", label: "Groen", colour: "#19A070" },
            { value: "#E40521", label: "Rood", colour: "#E40521" },
            { value: "#FFD800", label: "Geel", colour: "#FFD800" },
          ],
          value: "#19A070",
          onChange: (colour) => setChoiceColour(quick, "34", colour),
          look: "swatches",
          legendShown: true,
        }),
      ),
      combobox({ label: "Van (halte)", name: "from", options: stops, labels: { toggle: t("list.show") }, heading: "Je haltes" }).root,
      toStops().root,
      departure.root,
      late.root,
      distance.root,
      formWide(toggle({ label: "Omleiding of extra route", name: "detour", hint: "Die afstand wordt niet hergebruikt voor andere ritten." }).root),
      formWide(check({ label: "Ik ben 13 jaar of ouder.", name: "age-example" }).root),
      formWide(check({ label: "Ik ga akkoord met de gebruiksvoorwaarden.", name: "terms-example", checked: true }).root),
    ],
    actions: main ? [] : [inForm, button({ label: "Annuleren", kind: "secondary" })],
    // What a check finds: the field says what, the form says to check, and
    // the keyboard goes to the first wrong field.
    onSubmit: () => {
      line.setError("Vul een lijn in.");
      ride.showWrong(t("form.check"));
    },
  });
  return main
    ? { root: card({ title: "Rit", children: [ride.root] }), save: button({ label: "Rit bewaren", type: "submit", form: ride.root }) }
    : { root: ride.root, save: inForm };
}

// The quick choice once Van names a stop: only the lines that stop there,
// and at a stop where none stops yet, words in their place.
function quickAtStops() {
  const atStop = (legend: string, name: string, shown: string[], words: string) => {
    const group = choiceGroup({ legend, name, options: lines, value: null, onChange: nothing, look: "lines", legendShown: true });
    showChoices(group, new Set(shown));
    return stack([group, hint(words)]);
  };
  return stack([
    atStop("Lijn snel kiezen, vanaf Gent Zuid", "quick-at-stop", ["3", "70a"], t("rideForm.quickHint")),
    atStop("Lijn snel kiezen, vanaf Melle Leeuw", "quick-no-line", [], t("rideForm.noLineAtStop")),
  ]);
}

// The stops visited most, as a ranking: the place, the stop and how often.
const visitedStops = () =>
  ranking({
    label: "Meest bezochte haltes",
    rows: [
      { name: link({ label: "Gent Zuid", href: "/" }), value: "12×" },
      { name: link({ label: "Gent Jubileumlaan (Verenigde-Natieslaan)", href: "/" }), value: "9×" },
      { name: link({ label: "Melle Leeuw", href: "/" }), value: "4×" },
    ],
  });

// The rewards as one list that scrolls, each with how far it is: reached,
// on its way, not begun, and without an honest figure, with the reason in
// the place of the bar. A tap shows what one means under it.
const rewardList = () =>
  progressList({
    label: "Beloningen",
    items: [
      { label: "Eerste halte", value: "Behaald", reached: true, progress: 1, detail: ["Je eerste rit"] },
      { label: "Twee lijnen", value: "Behaald", reached: true, progress: 1, detail: ["2 verschillende lijnen"] },
      { label: "Rit van 30 min", value: "22 van 30 min", reached: false, progress: 22 / 30, detail: ["Een rit van minstens 30 minuten", "Je langste rit tot nu toe duurde 22 minuten."] },
      { label: "Vijf ritten", value: "3 van 5", reached: false, progress: 0.6, detail: ["5 ritten", "Nog 2 ritten."] },
      { label: "Dubbele dag", value: "1 van 2", reached: false, progress: 0.5, detail: ["2 ritten op één dag", "Op je beste dag nam je 1 van de 2 ritten."] },
      { label: "Weekendrit", value: "0 van 1", reached: false, progress: 0, detail: ["Een rit op zaterdag of zondag", "Nog geen rit op zaterdag of zondag."] },
      { label: "Minimumdoel", value: "", reached: false, progress: null, reason: "Nog geen pas", detail: ["Het minimumdoel van een pas", "Deze beloning hoort bij een pas, en je hebt nog geen pas in Turfer."] },
      { label: "Terugverdiend", value: "", reached: false, progress: null, reason: "Nog geen bedrag", detail: ["Een pas die zich terugverdient", "Turfer kent de prijzen voor je pas nog niet, dus rekent het hier niets uit."] },
    ],
  });

// The line of the payback screen, with the bus at the ninth stop of fifteen.
// The bus of the artefact: it rocks where it stands, and with the rides of
// a last visit it drives on from there, popping each stop it passes; only
// for who does not mind motion.
const payback = (from?: number) =>
  routeLine({
    stops: 15,
    reached: 9,
    marks: [
      { at: 8, label: "Minimum" },
      { at: 12, label: "Terugverdiend" },
    ],
    summary: "De bus staat bij halte 9 van 15.",
    ...(from === undefined ? {} : { from }),
  });

// A route as the route maker shows it: each stop with up, down and wipe, and
// between two stops the fields of their segment, one of them still empty.
// Beside the ride form the same block only shows.
const route = ["Gent Zuid", "Gent Korenmarkt", "Gent Sint-Pietersstation", "Zwijnaarde Dorp"];
const segments = [
  { distance: 600, duration: 120, note: "" },
  { distance: null, duration: 180, note: "Afstand nog invullen · Ook op lijn 70a" },
  { distance: 2100, duration: 0, note: "" },
];
const routeEditor = () =>
  routeStops({
    label: "Haltes van lijn 3",
    stops: route.map((name, at) => ({
      name,
      actions: [
        button({ label: "Omhoog", kind: "text", size: "compact", name: `${name} omhoog`, disabled: at === 0 }),
        button({ label: "Omlaag", kind: "text", size: "compact", name: `${name} omlaag`, disabled: at === route.length - 1 }),
        button({ label: "Haal weg", kind: "text", size: "compact", name: `${name} uit de route halen` }),
      ],
      segment: segments[at]
        ? [
            segmentFields({
              name: `segment-${String(at)}`,
              labels: { distance: `Afstand van ${name} naar ${route[at + 1] ?? ""}, in km`, duration: `Rittijd van ${name} naar ${route[at + 1] ?? ""}, in minuten` },
              units: { distance: "km", duration: "min" },
              distance: segments[at].distance,
              duration: segments[at].duration,
              locale,
              note: segments[at].note,
            }).root,
          ]
        : [],
    })),
  });
const routeOverview = () =>
  routeStops({
    label: "Haltes van lijn 3",
    stops: route.map((name, at) => ({ name, segment: [["0,6 km · 2 min", "Nog in te vullen", "2,1 km · minder dan een minuut"][at] ?? ""] })),
  });

// Bars per line, and how often a line ran late.
const lineBars = () =>
  bars({
    label: "Lijnen",
    rows: lines.slice(0, 3).map((line, at) => ({
      lead: lineBadge({ line: line.value, name: line.label, colour: line.colour }),
      value: 9 - at * 3,
      max: 9,
      text: `${String(9 - at * 3)}×`,
    })),
  });
const lateBars = () =>
  bars({
    label: "Stiptheid per lijn",
    tone: "late",
    rows: [
      { lead: lineBadge({ line: "3", name: "Lijn 3", colour: "#0056A4" }), value: 3, max: 5, text: "3 van 5 te laat" },
      { lead: lineBadge({ line: "34", name: "Lijn 34" }), value: 0, max: 2, text: "0 van 2 te laat" },
    ],
  });

function blocks(): Node[] {
  const busy = button({ label: "Bezig met bewaren" });
  setBusy(busy, true);
  const wrong = field({ label: "Afstand in km", name: "wrong", type: "decimal", value: "veel" });
  wrong.setError("Vul een afstand in, zoals 6,5.");

  const words = card({
    title: "Tekst",
    children: [
      label("Label"),
      text("Gewone tekst: je ritten turven, op één plek."),
      text("Zachte tekst, voor wat minder belangrijk is.", { soft: true }),
      hint("Een hulptekst, klein en zacht."),
      text([link({ label: "Een link naar de startpagina", href: "/" })]),
      subheading("Een tussenkop"),
      row([pill("12 dagen")]),
      // A ranking; the list of the rewards has a card of its own.
      visitedStops(),
      row(lines.map((line) => lineBadge({ line: line.value, name: line.label, colour: line.colour }))),
      // The longest name the API allows: the block grows, never clips it.
      row([lineBadge({ line: "ABCDEFGHIJKL", name: "Lijn ABCDEFGHIJKL" })]),
    ],
  });
  let driven = payback();
  const progress = card({
    title: "Terugverdienen",
    children: [
      driven,
      // As the next visit after five rides came in: from stop 4 to stop 9.
      button({
        label: "Laat de bus rijden vanaf halte 4",
        kind: "secondary",
        size: "compact",
        onClick: () => {
          const next = payback(4);
          driven.replaceWith(next);
          driven = next;
        },
      }),
      routeLine({ stops: 5, reached: 0, marks: [{ at: 5, label: "Minimum" }], summary: "De bus wacht bij de eerste halte." }),
      lineBars(),
      lateBars(),
      // Confetti falls only for who does not mind motion.
      button({ label: "Confetti", kind: "secondary", onClick: () => celebrate() }),
    ],
  });
  const pickingOff = fileButton({ label: "Kies een bestand", name: "gallery-file-busy", onPick: nothing });
  setFileBusy(pickingOff, true);
  const replaces = button({ label: "Importeren" });
  setKind(replaces, "danger");
  const buttons = card({
    title: "Knoppen",
    children: [
      row([
        button({ label: "Primair" }),
        button({ label: "Secundair", kind: "secondary" }),
        button({ label: "Gevaar", kind: "danger" }),
        button({ label: "Alleen tekst", kind: "text" }),
      ]),
      row([
        button({ label: "Compact", kind: "secondary", size: "compact" }),
        button({ label: "Compacte tekst", kind: "text", size: "compact" }),
        button({ label: "Uitgeschakeld", disabled: true }),
        busy,
      ]),
      button({ label: "Volle breedte", kind: "secondary", wide: true }),
      buttonRow(button({ label: "Annuleren", kind: "secondary" }), button({ label: "Opslaan" })),
      // A choice that cannot be undone, red once chosen, and the main action
      // that turns red with it (setKind), as on the import.
      choiceGroup({
        legend: "Welke rit wil je behouden?",
        name: "gallery-keep",
        legendShown: true,
        options: [
          { value: "mine", label: "Jouw rit" },
          { value: "file", label: "Uit het bestand", tone: "danger" },
        ],
        value: "file",
        onChange: nothing,
      }),
      replaces,
      // A button that picks a file: a real file field under a label.
      buttonRow(button({ label: "Importeren" }), fileButton({ label: "Kies een bestand", name: "gallery-file", accept: ".json,application/json", onPick: nothing })),
      // Off while an import runs.
      pickingOff,
      // Links that look like a button: they go somewhere, as back does.
      row([
        buttonLink({ label: "Link als knop", href: "/" }),
        buttonLink({ label: "Secundaire link", href: "/", kind: "secondary" }),
        buttonLink({ label: "Terug", href: "/", kind: "text", size: "compact" }),
      ]),
    ],
  });
  // The header beside the name: the way into the app, then the menu with
  // sign-out (only when signed in) and the theme as a list with the icon of
  // each theme. Its button shows the icon of the theme on show; setMenuMark
  // puts another.
  const menuTheme = (name: string) =>
    choiceGroup({
      legend: "Thema",
      name,
      legendShown: true,
      look: "list",
      options: themeChoices.map((choice) => ({ value: choice, label: { system: "Systeem", light: "Licht", dark: "Donker", oled: "Donker (OLED)" }[choice], icon: themeIcon(choice) })),
      value: "dark",
      onChange: nothing,
    });
  const signedInMenu = menu({ label: "Menu", mark: themeIcon("dark"), items: [menuAction({ label: "Afmelden", icon: lineIcon("sign-out"), onClick: nothing }), menuTheme("gallery-menu-in")] });
  const visitorMenu = menu({ label: "Menu", mark: themeIcon("dark"), items: [menuTheme("gallery-menu-visitor")] });
  const signInFace = { label: "Aanmelden" };
  const ridesFace = { label: "Mijn ritten", person: true };
  const menus = card({
    title: "Menu van de kop",
    children: [
      text("Naast het menu de weg naar de app. Een bezoeker: Aanmelden. Aangemeld: Mijn ritten, en Afmelden in het menu. Op het aanmeldscherm alleen het menu met het thema."),
      text("Elke toestand houdt de plaats van de andere, dus de knop is altijd even breed."),
      label("Aangemeld"),
      row([accountLink({ label: "Mijn ritten", href: "/app/rides", person: true, room: signInFace }), signedInMenu.root]),
      label("Een bezoeker"),
      row([accountLink({ label: "Aanmelden", href: "/app", room: ridesFace }), visitorMenu.root]),
      label("Op Ritten zelf, en alleen haar plaats: terwijl de pagina vraagt wie er is, en op het aanmeldscherm"),
      row([
        accountLink({ label: "Mijn ritten", href: "/app/rides", person: true, current: true, room: signInFace }),
        accountLink({ label: "Aanmelden", href: "/app", kept: true, room: ridesFace }),
      ]),
      label("De iconen"),
      row([...themeChoices.map((choice) => themeIcon(choice)), lineIcon("person"), lineIcon("sign-out")]),
      button({ label: "Toon het icoon van Licht op de eerste knop", kind: "secondary", size: "compact", onClick: () => setMenuMark(signedInMenu.root, themeIcon("light")) }),
    ],
  });
  const fields = card({
    title: "Velden",
    children: [
      rideForm().root,
      quickAtStops(),
      wrong.root,
      // A date without a first or a last day, as in the settings of a pass.
      dateField({ label: "Eerste dag", name: "first-day", value: today, today, locale, labels: calendar, placeholder: t("date.placeholder") }).root,
      select({
        label: "Op deze plek",
        name: "place",
        options: [
          { value: "first", label: "Aan het begin" },
          { value: "after-1", label: "Na Gent Zuid" },
          { value: "last", label: "Aan het einde" },
        ],
        value: "last",
      }).root,
      toggle({ label: "Een schakelaar die aan staat", name: "on", checked: true }).root,
      // Segments of one width, four side by side where they fit and two by
      // two on an iPhone SE, as the language of the mails.
      choiceGroup({
        legend: "Taal van je mails",
        legendShown: true,
        name: "language-example",
        look: "grid",
        options: [
          { value: "nl", label: "Nederlands" },
          { value: "fr", label: "Français" },
          { value: "de", label: "Deutsch" },
          { value: "en", label: "English" },
        ],
        value: "nl",
        onChange: nothing,
      }),
      // An address and a password, as registering asks them: the keyboard
      // with @, and the password shown with the button beside it.
      field({ label: "E-mailadres", name: "email-example", type: "email", autocomplete: "email" }).root,
      field({
        label: "Wachtwoord",
        name: "password-example",
        type: "password",
        autocomplete: "new-password",
        hint: "Minstens 8 tekens.",
        reveal: { show: "Toon", hide: "Verberg" },
      }).root,
    ],
  });
  const tiles = card({
    title: "Tegels",
    children: [
      rideTiles(),
      // Two by two, whatever the width: four tiles on a card, as the month
      // beside the rides on a wide screen.
      subheading("Twee bij twee, op een kaart"),
      tileGrid(
        [
          tile({ label: "Ritten", value: "4" }),
          tile({ label: "Totale reistijd", value: "7 min" }),
          tile({ label: "Totale afstand", value: "2,3 km" }),
          tile({ label: "Op tijd", value: "75%", detail: "3 van 4" }),
        ],
        { across: 2 },
      ),
    ],
  });
  const routes = card({
    title: "Route",
    children: [
      text("Totaal 2,7 km · rittijd 11 min"),
      hint("4 haltes · nog 1 stukje zonder afstand"),
      routeEditor(),
      subheading("Alleen te lezen, zoals naast het ritformulier"),
      routeOverview(),
    ],
  });
  // A long list shows a part at a time, with a pager under it.
  const ridePages = () =>
    pager({ label: "Bladeren door de ritten", position: "1 tot 3 van 23", previous: { label: "Vorige" }, next: { label: "Volgende", onClick: nothing } }).root;
  // A stop with the badges of the lines that stop there, as on the screen of
  // the stops: the detail of the row in parts.
  const stopRows = () =>
    list({
      label: "Gevonden haltes",
      items: [
        listRow({ title: "Gent Zuid", meta: lines.slice(0, 3).map((line) => lineBadge({ line: line.value, name: line.label, colour: line.colour })) }),
        listRow({ title: "Markt", meta: ["Melle", lineBadge({ line: "N70a", name: "Lijn N70a", colour: "#E40521" })] }),
        listRow({ title: "Melle Leeuw", meta: ["Geen lijn bekend"] }),
      ],
    });
  const rides = card({
    title: "Lijst",
    count: "23",
    children: [list({ label: "Ritten", ordered: true, items: rideRows() }), ridePages(), subheading("Haltes met hun lijnen"), stopRows()],
  });
  const month = card({
    title: "Maandrooster",
    children: [
      monthGrid({
        month: "2026-12",
        today,
        // A day picked, beside two days with rides: each has its own look.
        selected: "2026-12-10",
        locale,
        labels: calendar,
        onPick: nothing,
        cell: (day) => (["2026-12-03", "2026-12-20"].includes(day) ? { detail: "2", name: "2 ritten", marked: true } : undefined),
      }).root,
    ],
  });
  const close = t("message.close");
  const messages = card({
    title: "Meldingen",
    children: [
      text("Eén systeem voor elke melding: onderaan, met een kruisje. Goed nieuws gaat vanzelf weg; een waarschuwing of een fout blijft tot je ze sluit."),
      row([
        button({ label: "Toon een gewone melding", kind: "secondary", onClick: () => void showToast({ text: "Je bent afgemeld.", close }) }),
        button({ label: "Toon een bevestiging", kind: "secondary", onClick: () => void showToast({ kind: "success", text: "Rit bewaard", close }) }),
        button({
          label: "Toon een melding met actie",
          kind: "secondary",
          onClick: () => void showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: nothing }, close }),
        }),
        button({
          label: "Toon een waarschuwing",
          kind: "secondary",
          onClick: () => void showToast({ kind: "warning", text: "Je thema is niet in je account bewaard.", close }),
        }),
        button({
          label: "Toon een fout",
          kind: "secondary",
          onClick: () => void showToast({ kind: "error", text: "Aanmelden is niet gelukt. Probeer het opnieuw.", action: { label: "Opnieuw", onClick: nothing }, close }),
        }),
        // A message that a later event makes untrue closes, if it is still
        // the one on show, as the theme does once a later choice is kept.
        button({
          label: "Toon een waarschuwing die een latere actie sluit",
          kind: "secondary",
          onClick: () => {
            const unsure = showToast({ kind: "warning", text: "Het is niet zeker of je thema in je account bewaard is.", close });
            setTimeout(() => closeToast(unsure), 2_000);
          },
        }),
        // A message about the whole page, such as a page that runs an older
        // build: it stays until it is closed, steps aside for any other
        // message and comes back once that one is gone.
        button({
          label: "Toon een melding over de hele pagina",
          kind: "secondary",
          onClick: () =>
            void showToast({
              kind: "warning",
              lasting: true,
              text: t("app.outdated"),
              action: { label: t("app.reload"), onClick: nothing },
              close,
            }),
        }),
        // A message that may wait never pushes away an error with an action:
        // it shows once that one is closed or used.
        button({
          label: "Toon een waarschuwing die op haar beurt wacht",
          kind: "secondary",
          onClick: () => {
            showToast({ kind: "error", text: t("rides.undoFailed"), action: { label: t("message.again"), onClick: nothing }, close });
            showToast({ kind: "warning", text: "Het is niet zeker of je thema in je account bewaard is.", close, waits: { still: () => true } });
          },
        }),
      ]),
      // What became of a write: one kind of message per outcome, from the
      // table in outcome.ts. The same write is offered again only where it
      // may go through, and that message comes back after a newer one.
      subheading("Wat een schrijfactie werd"),
      text("Eén soort melding per uitkomst: groen voor bewaard, oranje voor niet zeker, rood voor wat niet geschreven is. Opnieuw proberen staat er alleen waar het kan lukken."),
      row([
        ...(
          [
            ["Bewaard", "kept", "Rit bewaard"],
            ["Niet zeker", "unsure", "Het is niet zeker of de rit gewist is: er kwam geen antwoord."],
            ["Bijgewerkt", "updated", t("app.outdated")],
            ["Afgemeld", "signedOut", "De rit is niet bewaard: je bent niet meer aangemeld. Meld je opnieuw aan."],
            ["Conflict", "conflict", "De rit is niet gewist: ze is intussen op een ander toestel gewijzigd."],
            ["Geweigerd", "refused", "De rit is niet teruggezet: haar lijn of een halte is intussen gewist."],
            ["Nu geweigerd", "refusedForNow", "De rit is niet teruggezet: die dag heeft al het hoogste aantal ritten."],
          ] as const
        ).map(([name, outcome, words]) =>
          button({
            label: `Uitkomst: ${name.toLowerCase()}`,
            kind: "secondary",
            onClick: () =>
              void sayWrite({
                outcome,
                text: words,
                close,
                still: () => true,
                again: { label: t("message.again"), onClick: nothing },
                signIn: { label: t("signIn.again"), onClick: nothing, asked: true },
              }),
          }),
        ),
        // The offer of the same write comes back once a newer message is
        // gone, until it is closed, used or another screen comes.
        button({
          label: "Toon een melding die terugkomt",
          kind: "secondary",
          onClick: () => {
            sayWrite({
              outcome: "unsure",
              text: "Het is niet zeker of de rit teruggezet is: er kwam geen antwoord.",
              close,
              still: () => true,
              again: { label: t("message.again"), onClick: nothing },
            });
            setTimeout(() => void showToast({ kind: "success", text: "Rit bewaard", close }), 1_000);
          },
        }),
        // What was said of a write goes once a later try went through.
        button({
          label: "Toon een melding die een latere poging sluit",
          kind: "secondary",
          onClick: () => {
            const about = writeMessages();
            about.say({ outcome: "unsure", text: "Het is niet zeker of je thema in je account bewaard is.", close, still: () => true });
            setTimeout(() => about.done(), 2_000);
          },
        }),
      ]),
      subheading("Vensters"),
      row([
        button({
          label: "Vraag om bevestiging",
          kind: "secondary",
          onClick: () => void confirmDialog({ title: "Rit wissen?", text: "Je kunt dit even ongedaan maken.", confirm: "Wissen", cancel: "Annuleren" }),
        }),
        button({
          label: "Toon een bericht",
          kind: "secondary",
          onClick: () => void messageDialog({ title: "Te vroeg", text: "Turfer telt ritten vanaf 1 december 2026.", close: "Begrepen" }),
        }),
      ]),
      subheading("Toestanden"),
      emptyState({ title: "Nog geen ritten", text: "Turf je eerste rit met Nieuwe rit.", action: { label: "Nieuwe rit", href: "/" } }),
      loadingState("Ritten laden…"),
      text("De ring toont pas na een korte wachttijd. Met beweging beperken staat ze stil, met de tekst ernaast; anders draait ze en is de tekst alleen voor een schermlezer."),
    ],
  });
  // A part that a button elsewhere opens, as registering on sign-in.
  const elsewhere = text("Dit deel opent met de knop erboven, die in een rij met andere knoppen kan staan.");
  const folded = card({
    title: "Uitklapblok",
    children: [
      disclosure({ summary: "Haltes en afstanden per lijn", children: [text("Dicht tot iemand erom vraagt.")] }),
      disclosure({ summary: "Een blok dat open staat", children: [text("De inhoud staat eronder.")], open: true }),
      disclosureButton({ label: "Nog geen account?", part: elsewhere }),
      elsewhere,
    ],
  });

  // What each colour is for. The names and the values come from tokens.css.
  const colours = card({
    title: "Kleuren",
    children: [
      text("Het palet van de bouwstenen: elke kleur die een bouwsteen mag gebruiken, met haar waarde in elk thema. Een stijlbestand gebruikt de naam, nooit de code."),
      palette({
        label: "Kleuren",
        css: colourTokens,
        themes: Object.fromEntries(themes.map((theme) => [theme, t(`theme.choice.${theme}`)])),
        uses: {
          "--background": "De pagina, en een veld of tegel op een kaart.",
          "--surface": "Kaart, dialoog, keuzelijst.",
          "--deep": "Pil, een optie onder de muis.",
          "--line": "Scheidingslijnen, de rand van een kaart.",
          "--muted": "De rand van een bedieningselement, voorbeeldtekst, de ring van een wachttijd.",
          "--text": "Gewone tekst.",
          "--text-soft": "Labels, hulptekst, details.",
          "--heading": "Titels, links, tekstknoppen.",
          "--title": "Het blok achter de naam Turfer.",
          "--on-title": "De letters op dat blok.",
          "--accent": "De primaire knop, wat gekozen is, en het kwart dat draait in de ring van een wachttijd.",
          "--accent-strong": "De primaire knop onder de muis.",
          "--on-accent": "Letters op het accent.",
          "--focus": "De focusrand, en vandaag in het maandrooster.",
          "--good": "Gelukt, terugverdiend.",
          "--warning": "Waarschuwing.",
          "--error": "Fout, gevaar.",
          "--late": "Te laat (vlak).",
          "--on-time": "Op tijd (vlak).",
          "--on-signal": "Letters op zo'n vlak.",
          "--message": "Het blok van een melding: de stijl van het thema ernaast.",
          "--on-message": "De tekst van een melding.",
          "--message-good": "Goed nieuws in een melding.",
          "--message-warning": "Een waarschuwing in een melding.",
          "--message-error": "Een fout in een melding.",
          "--message-line": "De lijn rond een gewone melding.",
        },
      }),
    ],
  });

  // Two columns on a wide screen, one under the other on a phone.
  // The rewards, as one list that scrolls in its card.
  const rewards = card({ title: "Beloningen", count: "2 van 8", children: [rewardList()] });
  return [columns([stack([words, buttons, menus, tiles, rides, folded, colours]), stack([fields, routes, month, messages, progress, rewards])])];
}

const screen = new URLSearchParams(window.location.search).get("screen");
// Back on a sample screen leads to the overview of the blocks.
const overview = window.location.pathname;

if (screen === "short") {
  // As the coming-soon page and sign-in: the name, one line or the switch
  // of sign-in, one action; in the header the link to sign in, as on the
  // home page.
  renderPage(t, {
    title: { text: t("app.name"), label: "Label", display: true },
    content: [text("Een kort scherm staat in het midden.")],
    // A link in words beside it, as the way to register on sign-in.
    mainAction: { label: "Hoofdactie", onClick: nothing, beside: { label: "Nog geen account?", href: overview } },
    centred: true,
    account: "visitor",
  });
} else if (screen === "register") {
  // A form for a visitor, as registering: its fields, the main action with
  // a button of another kind beside it, and in the header the way to sign
  // in. Sending it says what comes next, as the server answers every
  // address.
  showRegistration(t, () => true, {
    client: { signUp: () => new Promise((resolve) => setTimeout(() => resolve({ next: "confirm_address" }), 600)) },
    locale: "nl",
    startGoogle: () => new Promise(nothing),
    startFailed: nothing,
    frame: { account: "visitor" },
  });
} else if (screen === "list") {
  renderPage(t, {
    title: { text: "Ritten", label: "December 2026", subtitle: "12 ritten deze maand" },
    content: [
      rideTiles(),
      columns([
        card({ title: "Ritten", count: "3", children: [list({ label: "Ritten", ordered: true, items: rideRows() })] }),
        card({ title: "Deze maand", children: [monthGrid({ month: "2026-12", today, locale, labels: calendar, onPick: nothing, cell: ridesOn }).root] }),
      ]),
    ],
    back: overview,
    mainAction: { label: "Nieuwe rit", onClick: nothing },
    signOut: nothing,
    account: "signedIn",
  });
} else if (screen === "stats") {
  // As the statistics and the payback screen: the stage of a pass with its
  // line, tiles, and bars in cards side by side.
  renderPage(t, {
    title: { text: "Terugverdienen", label: "Ritten", subtitle: "Winterpas · 5 december 2026 tot 3 januari 2027 · € 27,50" },
    content: [
      card({ title: "Minimumdoel gehaald", count: "9", children: [text("Nog 1 rit tot je pas goedkoper is dan losse tickets."), payback(), hint("Elke halte is een rit.")] }),
      rideTiles(),
      // Two pairs of narrow columns: four cards in a row on a wide screen,
      // two by two below that.
      columns(
        [
          columns([card({ title: "Lijnen", children: [lineBars()] }), card({ title: "Stiptheid per lijn", children: [lateBars()] })], { size: "narrow" }),
          columns([card({ title: "Meest bezochte haltes", children: [visitedStops()] }), card({ title: "Beloningen", count: "2 van 8", children: [rewardList()] })], {
            size: "narrow",
          }),
        ],
        { size: "pairs" },
      ),
    ],
    back: overview,
    signOut: nothing,
    account: "signedIn",
  });
} else if (screen === "waiting") {
  // While Turfer asks who is signed in: no title yet, the header and the
  // footnote in their places, and the ring after a moment.
  renderPage(t, { content: [loadingState(t("app.loading"))], centred: true, account: "kept" });
} else if (screen === "not-found") {
  // The screen of Turfer itself, as an address that has nothing shows it.
  showNotFound(t, { account: "visitor" });
} else if (screen === "form") {
  // A form in its card, with Rit bewaren and Annuleren as the main action
  // of the page, as the ride form and the route maker of the app.
  const ride = rideForm(true);
  renderPage(t, {
    title: { text: "Nieuwe rit", label: "Ritten" },
    content: [ride.root],
    back: overview,
    signOut: nothing,
    account: "signedIn",
    mainAction: { button: ride.save, cancel: { label: "Annuleren", href: overview } },
  });
} else {
  renderPage(t, {
    title: { text: "Bouwstenen", label: "Overzicht", subtitle: "Elke bouwsteen van Turfer, in elke toestand." },
    content: blocks(),
    back: overview,
    signOut: nothing,
    account: "signedIn",
  });
}
