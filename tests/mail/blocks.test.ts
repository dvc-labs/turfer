// The shared blocks of a mail, as the web app has its own: every mail of
// Turfer is a page of these blocks, so that each has the look of the app and
// keeps its shape where the mail program picks the colours itself.
import { describe, expect, it } from "vitest";
import * as blocks from "../../apps/server/src/mail/blocks.ts";
import { card, code, page, paragraph } from "../../apps/server/src/mail/blocks.ts";
import { look } from "../../apps/server/src/mail/look.ts";

const written = page(
  { locale: "fr", subject: "Votre code pour Turfer", footer: "© 2026 Turfer" },
  card(paragraph("Une phrase <b>à moi</b> & « la tienne »."), code("482915"), paragraph("La fin <i>& rien</i>.", { tone: "soft", last: true })),
);

describe("the blocks of a mail", () => {
  it("make a whole page in the language of the account, with its subject as title and the name Turfer as a picture inside the mail", () => {
    expect(written.startsWith("<!doctype html>\n<html lang=\"fr\" dir=\"ltr\">")).toBe(true);
    expect(written).toContain("<title>Votre code pour Turfer</title>");
    expect(written).toContain('src="cid:turfer-wordmark"');
    expect(written).toContain("© 2026 Turfer</td></tr>");
  });

  it("escape every word they are given", () => {
    expect(written).toContain("Une phrase &lt;b&gt;à moi&lt;/b&gt; &amp; « la tienne ».");
    expect(written).toContain("La fin &lt;i&gt;&amp; rien&lt;/i&gt;.");
    expect(written).not.toMatch(/<b>|<i>/);
  });

  it("put a paragraph in the colour of text, or of softer text, with room under it unless it is the last", () => {
    expect(written).toMatch(new RegExp(`<p class="mail-text" style="margin: 0 0 ${look.scale["space-4"]} 0; color: ${look.light.text};[^"]*">Une phrase`));
    expect(written).toMatch(new RegExp(`<p class="mail-soft" style="margin: 0; color: ${look.light["text-soft"]};[^"]*">La fin &lt;i&gt;&amp; rien&lt;/i&gt;\\.</p>`));
  });

  // Only blocks.ts makes Markup, so that every value of a mail is escaped:
  // others may name the type, never make one.
  it("give no way to put a value into a mail unescaped", () => {
    expect(Object.keys(blocks)).not.toContain("Markup");
    expect(Object.keys(blocks).sort()).toEqual(["card", "code", "html", "page", "paragraph", "wordmark"]);
  });

  // A plain object with a text is no block: the card and the page take only
  // what the blocks made, also when the type is got round.
  // The type check refuses it (the type check fails as soon as it would not),
  // and the blocks refuse it at run time.
  it("take no plain object for a block, so that nothing lands in a mail unescaped", () => {
    expect(() =>
      // @ts-expect-error A plain object with a text is no block of a mail.
      card({ text: "<b>not escaped</b>" }),
    ).toThrow();
    expect(() =>
      // @ts-expect-error A plain object with a text is no block of a mail.
      page({ locale: "nl", subject: "S", footer: "F" }, { text: "<b>not escaped</b>" }),
    ).toThrow();
  });

  it("put a code alone in its own cell, inside the card, in the order they are given", () => {
    const card = written.indexOf('class="mail-card"');
    const text = written.indexOf("Une phrase");
    const value = written.indexOf(">482915</td>");
    const end = written.indexOf("La fin ");
    expect([card, text, value, end].every((at, index, all) => at > -1 && (index === 0 || at > (all[index - 1] ?? 0)))).toBe(true);
  });
});
