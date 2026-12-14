import { pino, type DestinationStream, type Logger } from "pino";

// Keys whose value is never logged, whatever it looks like.
const secretKey = /authorization|cookie|password|secret|token|api[-_]?key|^t?otp$/i;

// What must not show up inside a text either. Every quantifier that could
// backtrack is bounded or anchored: visitors control part of what gets logged.
const patterns: [RegExp, string][] = [
  // E-mail addresses, also URL encoded.
  [/[\p{L}\p{N}._%+-]{1,64}(?:@|%40)(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}/gu, "[email]"],
  // Authorization values and signed tokens.
  [/\bBearer\s+[\w.~+/=-]{8,}/gi, "Bearer [redacted]"],
  [/(?<![\w-])eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted]"],
  // Cookie headers and the prefixed cookies Turfer sets.
  [/\b(cookie)\s*:\s*[^\r\n"]+/gi, "$1: [redacted]"],
  [/(__(?:Host|Secure)-[\w.-]{1,64}=)[^;\s"]+/g, "$1[redacted]"],
  // Secrets in an object that was written out as text, as %o and %j do.
  [
    /("[\w-]{0,32}(?:authorization|cookie|password|secret|token|api[-_]?key)[\w-]{0,32}":)(?:"(?:\\.|[^"\\])*"|\[[^\]]{0,4096}\])/gi,
    '$1"[redacted]"',
  ],
  // Secrets in a query string, and the password in an address.
  [/([?&#][\w-]{0,32}(?:token|code|secret|password|key)=)[^&#\s"]+/gi, "$1[redacted]"],
  [/(:\/\/)[^\s/?#@":]*:[^\s/?#@"]*@/g, "$1[redacted]@"],
];

const maskText = (text: string) =>
  patterns.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);

function mask(value: unknown): unknown {
  if (typeof value === "string") {
    return maskText(value);
  }
  if (Array.isArray(value)) {
    return value.map(mask);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        maskText(key),
        secretKey.test(key) ? "[redacted]" : mask(inner),
      ]),
    );
  }
  return value;
}

// Masking the finished line covers everything that ends up in it: the message,
// the fields, errors with their stacks and the bindings of child loggers.
export function createLogger(destination?: DestinationStream): Logger {
  return pino(
    {
      // Without the process id and the name of the machine.
      base: null,
      hooks: { streamWrite: (line) => `${JSON.stringify(mask(JSON.parse(line)))}\n` },
    },
    destination,
  );
}
