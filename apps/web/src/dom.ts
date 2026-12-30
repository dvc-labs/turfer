// The one way the web app builds its page. Text always becomes a text node,
// never HTML, so nothing a user typed can run as code. Listeners are
// functions, never attributes, and no attribute may hold HTML.
type Child = Node | string | null | undefined | false;

type Listeners = { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };

export interface Options {
  class?: string;
  attrs?: Record<string, string>;
  on?: Listeners;
}

const linkAttributes = new Set(["href", "src", "action", "formaction", "xlink:href"]);
const scriptScheme = /^(javascript|data|vbscript):/i;
// A browser ignores spaces and control characters in a scheme: "java\tscript:"
// still runs. Leave them out before looking at it.
const isScriptLink = (value: string) =>
  scriptScheme.test([...value].filter((character) => character.charCodeAt(0) > 0x20).join(""));

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: Options = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (options.class) element.className = options.class;
  return dress(element, options, children);
}

// The same for a drawing: an icon of lines, such as the sun of the light
// theme. Only shapes and their attributes: never a script, or HTML in a
// foreignObject; text still becomes a text node.
const svgSpace = "http://www.w3.org/2000/svg";
export function svg<K extends Exclude<keyof SVGElementTagNameMap, "script" | "foreignObject">>(
  tag: K,
  options: Options = {},
  ...children: Child[]
): SVGElementTagNameMap[K] {
  if (/^(script|foreignobject)$/i.test(tag)) throw new Error(`Refused ${tag}: it can run code or hold HTML`);
  const element = document.createElementNS(svgSpace, tag);
  if (options.class) element.setAttribute("class", options.class);
  return dress(element, options, children);
}

// Gives an element its attributes, listeners and children, refusing what
// could run as code.
function dress<E extends Element>(element: E, options: Options, children: Child[]): E {
  for (const [name, value] of Object.entries(options.attrs ?? {})) {
    if (/^on/i.test(name)) {
      throw new Error(`Add a listener with on, not the attribute ${name}`);
    }
    if (name.toLowerCase() === "srcdoc") {
      throw new Error("Refused srcdoc: it turns text into HTML");
    }
    if (name.toLowerCase() === "style") {
      throw new Error("Refused style: a look comes from a class, a size from the scale");
    }
    if (linkAttributes.has(name.toLowerCase()) && isScriptLink(value)) {
      throw new Error(`Refused a script link in ${name}`);
    }
    element.setAttribute(name, value);
  }
  for (const [type, listener] of Object.entries(options.on ?? {})) {
    element.addEventListener(type, listener as EventListener);
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return element;
}

// A unique id, to link a label or an error to its field.
let counter = 0;
export const uniqueId = (prefix: string) => `${prefix}-${String(++counter)}`;
