// @vitest-environment happy-dom
// The helper that builds the page. Text always becomes a text node, so
// nothing a user typed can turn into HTML.
import { describe, expect, it, vi } from "vitest";
import { el, svg } from "../../apps/web/src/dom.ts";

describe("el()", () => {
  it("makes an element with a class, attributes and children", () => {
    const link = el("a", { class: "link", attrs: { href: "/hulp" } }, "Hulp");

    expect(link.tagName).toBe("A");
    expect(link.className).toBe("link");
    expect(link.getAttribute("href")).toBe("/hulp");
    expect(link.textContent).toBe("Hulp");
  });

  it("puts text in as text, never as HTML", () => {
    const note = el("p", {}, '<img src="x" onerror="alert(1)">');

    expect(note.childElementCount).toBe(0);
    expect(note.textContent).toBe('<img src="x" onerror="alert(1)">');
  });

  it("nests elements and skips empty children", () => {
    const list = el("ul", {}, el("li", {}, "Lijn 34"), null, undefined, false, el("li", {}, "Lijn 5"));

    expect([...list.children].map((item) => item.textContent)).toEqual(["Lijn 34", "Lijn 5"]);
  });

  it("adds listeners as functions", () => {
    const click = vi.fn();
    el("button", { on: { click } }, "Ok").click();

    expect(click).toHaveBeenCalledOnce();
  });

  it("refuses an event handler as an attribute", () => {
    expect(() => el("div", { attrs: { onclick: "alert(1)" } })).toThrow();
    expect(() => el("div", { attrs: { OnMouseOver: "alert(1)" } })).toThrow();
  });

  // srcdoc turns its text into a page, as innerHTML does.
  it("refuses srcdoc, which holds HTML", () => {
    expect(() => el("iframe", { attrs: { srcdoc: "<p>text</p>" } })).toThrow();
    expect(() => el("iframe", { attrs: { SrcDoc: "<p>text</p>" } })).toThrow();
  });

  // The Content Security Policy refuses it too; a look comes from a class.
  it("refuses a style of its own", () => {
    expect(() => el("p", { attrs: { style: "padding: 13px" } })).toThrow(/style/);
    expect(() => el("p", { attrs: { STYLE: "color: red" } })).toThrow(/style/);
  });

  it.each(["javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "vbscript:x"])(
    "refuses the link %s",
    (href) => {
      expect(() => el("a", { attrs: { href } })).toThrow();
    },
  );
});

// A drawing, such as the icon of a theme, is made the same way, with the
// same refusals, and never holds a script or HTML.
describe("svg()", () => {
  it("makes a drawing with a class, attributes and shapes", () => {
    const icon = svg("svg", { class: "theme-icon", attrs: { viewBox: "0 0 24 24", "aria-hidden": "true" } }, svg("circle", { attrs: { cx: "12", cy: "12", r: "4" } }));

    expect(icon.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(icon.getAttribute("class")).toBe("theme-icon");
    expect(icon.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(icon.firstElementChild?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(icon.firstElementChild?.getAttribute("r")).toBe("4");
  });

  it("puts text in as text, never as markup", () => {
    const words = svg("text", {}, "<script>alert(1)</script>");

    expect(words.textContent).toBe("<script>alert(1)</script>");
    expect(words.children).toHaveLength(0);
  });

  it("refuses an event handler, a style, a script link, a script and HTML", () => {
    expect(() => svg("circle", { attrs: { onclick: "alert(1)" } })).toThrow(/listener/);
    expect(() => svg("circle", { attrs: { style: "fill: red" } })).toThrow(/style/);
    expect(() => svg("a", { attrs: { href: "javascript:alert(1)" } })).toThrow(/script link/);
    expect(() => svg("script" as "circle")).toThrow(/Refused script/);
    expect(() => svg("foreignObject" as "circle")).toThrow(/Refused foreignObject/);
  });
});
