// Icons drawn by Turfer with lines in the colour of the text around them,
// on a grid of 24 by 24: the icons of the themes (theme-icon.ts), a person
// before the way into the app in the header, and a door with an arrow before
// sign-out. For the eye only: the words beside them say what they are. Flat,
// with the line width of the signs of a message, and the same shapes in
// every theme. No font or file is loaded for them.
import { svg } from "../dom.ts";

// One drawing of lines, with the classes that name it.
export function drawn(classes: string, shapes: SVGElement[]): SVGSVGElement {
  return svg(
    "svg",
    {
      class: classes,
      attrs: {
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
        focusable: "false",
      },
    },
    ...shapes,
  );
}

const shapes = {
  // A head and shoulders.
  person: () => [svg("circle", { attrs: { cx: "12", cy: "8", r: "4" } }), svg("path", { attrs: { d: "M4 21a8 8 0 0 1 16 0" } })],
  // An open door, and an arrow that goes out of it.
  "sign-out": () => [svg("path", { attrs: { d: "M10 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4" } }), svg("path", { attrs: { d: "M15 8l4 4-4 4M19 12H9" } })],
};

export type LineIconName = keyof typeof shapes;

export function lineIcon(name: LineIconName): SVGSVGElement {
  return drawn(`line-icon line-icon--${name}`, shapes[name]());
}
