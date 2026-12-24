// The stops of a route under each other, as in the prototype: each a dot in
// Turfer yellow, and between two stops a line with what lies between them,
// their segment. In the route maker a stop has its controls (up, down, wipe)
// and a segment its fields; beside the ride form the same block only shows.
// The dots and the line are for the eye: a screen reader hears an ordered
// list of stops, each with its segment to the next.
import { el } from "../dom.ts";

export interface RouteStop {
  name: string;
  // Small controls of this stop, such as up, down and wipe.
  actions?: HTMLElement[];
  // What lies between this stop and the next one: its distance and
  // duration, as fields or as words. The last stop has none.
  segment?: (Node | string | null | false)[];
}

export interface RouteStopsOptions {
  // What the list is: "Haltes van lijn 70a".
  label: string;
  stops: RouteStop[];
}

export function routeStops({ label, stops }: RouteStopsOptions): HTMLOListElement {
  return el(
    "ol",
    { class: "route-stops", attrs: { "aria-label": label } },
    ...stops.map((stop, at) =>
      el(
        "li",
        { class: "route-stops__stop" },
        el(
          "div",
          { class: "route-stops__row" },
          el("span", { class: "route-stops__dot", attrs: { "aria-hidden": "true" } }),
          el("span", { class: "route-stops__name" }, stop.name),
          stop.actions && stop.actions.length > 0 ? el("div", { class: "route-stops__actions" }, ...stop.actions) : null,
        ),
        at < stops.length - 1 && stop.segment
          ? el(
              "div",
              { class: "route-stops__segment" },
              el("span", { class: "route-stops__rail", attrs: { "aria-hidden": "true" } }),
              el("div", { class: "route-stops__between" }, ...stop.segment),
            )
          : null,
      ),
    ),
  );
}
