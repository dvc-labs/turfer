// The icon of a theme, drawn by Turfer with lines in the colour of the text
// around it: a computer for the system, a sun for light, a moon for dark and
// a light bulb for Dark (OLED). For the eye only: the words beside it say
// the theme. Flat, with the line width of the signs of a message, and the
// same shapes in every theme. No font or file is loaded for it.
import type { ThemeChoice } from "@turfer/core";
import { svg } from "../dom.ts";

// The shapes of each icon, on a grid of 24 by 24.
const shapes: Record<ThemeChoice, () => SVGElement[]> = {
  system: () => [
    svg("rect", { attrs: { x: "3", y: "4", width: "18", height: "12", rx: "2" } }),
    svg("path", { attrs: { d: "M8 20h8M12 16v4" } }),
  ],
  light: () => [
    svg("circle", { attrs: { cx: "12", cy: "12", r: "4" } }),
    ...[
      [12, 2, 12, 4.5],
      [12, 19.5, 12, 22],
      [2, 12, 4.5, 12],
      [19.5, 12, 22, 12],
      [4.9, 4.9, 6.7, 6.7],
      [17.3, 17.3, 19.1, 19.1],
      [4.9, 19.1, 6.7, 17.3],
      [17.3, 6.7, 19.1, 4.9],
    ].map(([x1, y1, x2, y2]) => svg("line", { attrs: { x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2) } })),
  ],
  dark: () => [svg("path", { attrs: { d: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" } })],
  oled: () => [
    svg("path", { attrs: { d: "M9 18h6M10 21h4" } }),
    svg("path", { attrs: { d: "M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" } }),
  ],
};

export function themeIcon(choice: ThemeChoice): SVGSVGElement {
  return svg(
    "svg",
    {
      class: `theme-icon theme-icon--${choice}`,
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
    ...shapes[choice](),
  );
}
