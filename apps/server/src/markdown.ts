// Markdown is only for texts the admin writes: the FAQ, the explanation of
// rewards and the notice banner. Notes of users stay plain text. The server
// turns it into HTML once, when it is saved; a browser never does.
//
// Two locks. markdown-it reads no HTML and refuses javascript: and similar
// links. sanitize-html then keeps only the tags and attributes on a fixed
// list, whatever markdown-it produced.
import MarkdownIt from "markdown-it";
import sanitizeHtml from "sanitize-html";

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false }).disable([
  "image",
  "table",
  "code",
  "fence",
  "blockquote",
  "hr",
  "strikethrough",
]);

const textTags = ["p", "br", "strong", "em", "ul", "ol", "li", "a"];
const headingTags = ["h2", "h3", "h4"];

function options(headings: boolean): sanitizeHtml.IOptions {
  return {
    allowedTags: headings ? [...textTags, ...headingTags] : textTags,
    allowedAttributes: { a: ["href", "rel"] },
    // https: for links to elsewhere; a path such as /hulp stays on Turfer.
    allowedSchemes: ["https"],
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    transformTags: {
      // The page has its own h1.
      ...(headings ? { h1: "h2" } : {}),
      a: (tagName, attribs) => {
        const href = attribs["href"] ?? "";
        const outside = href.startsWith("https://");
        return {
          tagName,
          attribs: outside ? { href, rel: "noopener noreferrer" } : href.startsWith("/") ? { href } : {},
        };
      },
    },
    // Of a tag that is not allowed, keep the text and drop the tag.
    disallowedTagsMode: "discard",
  };
}

export function markdownToHtml(source: string, { headings = false }: { headings?: boolean } = {}): string {
  return sanitizeHtml(markdown.render(source), options(headings));
}
