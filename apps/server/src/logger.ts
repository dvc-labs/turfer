import { pino, type DestinationStream, type Logger } from "pino";

// Keys whose value is never logged, whatever it looks like.
const secretKey =
  /authorization|cookie|password|secret|token|api[-_]?key|^t?otp$|backup[-_]?codes?|session|private[-_]?key/i;

// A key named code holds an error code, or a code that signs someone in. An
// error code stays readable: Turfer's own (not_found), Node's (ECONNREFUSED)
// and the five characters of Postgres (23505). Every other value is masked.
const errorCode = /^(?:[a-z]+(?:_[a-z]+)*|[A-Z][A-Z0-9_]{1,63}|[0-9A-Z]{5})$/;
const isCodeKey = (key: string) => /^code$/i.test(key);

// A UUID names a row, not a secret, also inside an address.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  // An Authorization header written out as text, whatever its scheme.
  [/(\bauthorization"?\s{0,8}[:=]\s{0,8}"?)[^\r\n",]+/gi, "$1[redacted]"],
  // A password named in text, outside a query string.
  [/(\b(?:password|passwd|pwd)\s{0,8}[=:]\s{0,8})[^\s&,;"']+/gi, "$1[redacted]"],
  // A key in PEM, also when its end is missing. Base64 has no dash, so the
  // block ends at the next dash or after a bounded length.
  [/-----BEGIN [A-Z0-9 ]{1,40}-----[^-]{0,16384}(?:-----END [A-Z0-9 ]{1,40}-----)?/g, "[redacted key]"],
  // Password hashes: argon2, bcrypt, and the salt:key in hex of scrypt.
  [/\$argon2(?:id|i|d)\$[^\s"]{1,1024}/g, "[redacted hash]"],
  [/\$2[abxy]?\$\d{2}\$[./A-Za-z0-9]{53}/g, "[redacted hash]"],
  [/\b[0-9a-f]{32}:[0-9a-f]{64,1024}\b/gi, "[redacted hash]"],
];

// A long random part in the path of an address is a secret, such as the token
// of a webhook. It mixes letters and digits; a UUID stays.
const pathSecret = /(\/)([A-Za-z0-9_-]{32,512})(?=[/?#\s"]|$)/g;
const looksRandom = (part: string) => /\d/.test(part) && /[A-Za-z]/.test(part) && !uuid.test(part);

const maskText = (text: string) =>
  patterns
    .reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text)
    .replace(pathSecret, (whole, slash: string, part: string) => (looksRandom(part) ? `${slash}[redacted]` : whole));

const maskValue = (key: string, value: unknown): unknown => {
  if (secretKey.test(key)) return "[redacted]";
  if (isCodeKey(key)) return typeof value === "string" && errorCode.test(value) ? value : "[redacted]";
  return mask(value);
};

function mask(value: unknown): unknown {
  if (typeof value === "string") {
    return maskText(value);
  }
  if (Array.isArray(value)) {
    return value.map(mask);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [maskText(key), maskValue(key, inner)]),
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
