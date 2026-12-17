// Markdown is only for texts from the admin: the FAQ, the explanation of
// rewards and the notice banner. The server turns it into HTML with a fixed
// list of tags, so nothing in it can run in a visitor's browser.
import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../apps/server/src/markdown.ts";

describe("Markdown from the admin", () => {
  it("keeps bold, italic, lists, paragraphs and links", () => {
    const html = markdownToHtml(
      "Rij **vaak** en *graag*.\n\n- Lijn 34\n- Lijn 5\n\n1. Eén\n2. Twee\n\n[Hulp](/hulp)",
    );

    expect(html).toBe(
      "<p>Rij <strong>vaak</strong> en <em>graag</em>.</p>\n" +
        "<ul>\n<li>Lijn 34</li>\n<li>Lijn 5</li>\n</ul>\n" +
        "<ol>\n<li>Eén</li>\n<li>Twee</li>\n</ol>\n" +
        '<p><a href="/hulp">Hulp</a></p>\n',
    );
  });

  it("gives an outside link rel=noopener noreferrer", () => {
    expect(markdownToHtml("[Open data](https://example.com/data)")).toBe(
      '<p><a href="https://example.com/data" rel="noopener noreferrer">Open data</a></p>\n',
    );
  });

  it("allows headings only where asked, such as in the FAQ, and never a second h1", () => {
    expect(markdownToHtml("## Vraag")).not.toContain("<h2");
    expect(markdownToHtml("## Vraag", { headings: true })).toBe("<h2>Vraag</h2>\n");
    expect(markdownToHtml("# Vraag", { headings: true })).toBe("<h2>Vraag</h2>\n");
  });

  it("leaves out images, code, quotes and tables, but keeps their text", () => {
    const html = markdownToHtml("![Kaart](https://example.com/map.png)\n\n> Citaat\n\n`code`");

    expect(html).not.toMatch(/<(img|blockquote|code|pre|table)/);
    expect(html).toContain("Citaat");
    expect(html).toContain("code");
  });

  // A fixed set of known attacks that must never get through.
  const attacks = [
    "[klik](javascript:alert(1))",
    "[klik](JaVaScRiPt:alert(1))",
    "[klik](jav&#x61;script:alert(1))",
    "[klik](javascript&#0000058;alert(1))",
    "[klik]( javascript:alert(1))",
    "<javascript:alert(1)>",
    "[klik](vbscript:msgbox(1))",
    "[klik](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    "[klik](//evil.example/phish)",
    "[klik](http://example.com/not-https)",
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    '<a href="javascript:alert(1)">klik</a>',
    '<a href="https://example.com" onclick="alert(1)">klik</a>',
    "<iframe src=https://example.com></iframe>",
    "<svg onload=alert(1)>",
    '[klik](https://example.com "title" onmouseover=alert(1))',
    "<style>body{display:none}</style>",
  ];

  // Text in the output has its < escaped, so every < starts a real tag.
  const tagsOf = (html: string) =>
    [...html.matchAll(/<\/?([a-zA-Z][\w-]*)([^>]*)>/g)].map(([, name = "", rest = ""]) => ({
      name: name.toLowerCase(),
      attributes: [...rest.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(([, key = "", value = ""]) => ({ key, value })),
    }));

  it.each(attacks)("never lets %s through", (attack) => {
    const html = markdownToHtml(attack, { headings: true });

    for (const tag of tagsOf(html)) {
      expect(["p", "strong", "em", "ul", "ol", "li", "a", "br", "h2", "h3", "h4"], html).toContain(tag.name);
      for (const { key, value } of tag.attributes) {
        expect(["href", "rel"], html).toContain(key);
        if (key === "href") expect(value, html).toMatch(/^(https:\/\/|\/(?!\/))/);
      }
    }
  });

  it("drops a javascript: link but keeps its text", () => {
    expect(markdownToHtml("[klik](javascript:alert(1))")).not.toContain("href");
  });
});
