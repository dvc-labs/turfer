// @vitest-environment happy-dom
// The helper that builds the page. Text always becomes a text node, so
// nothing a user typed can turn into HTML.
import { describe, expect, it, vi } from "vitest";
import { el } from "../../apps/web/src/dom.ts";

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
