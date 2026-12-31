import { pino, type DestinationStream, type Logger } from "pino";

// Keys whose value is never logged, whatever it looks like. Among them every
// secret of keys.md in turfer-ops by its name: AUTH_HMAC_KEY, NOTE_KEYS,
// APP_KEY, the access key of R2 and the webhooks of Coolify too (finding L10
// of the D2 review of step 3.8b). A plain key, such as the key of a stop or a
// piece of route, stays readable.
const secretKey =
  /authorization|cookie|password|pepper|secret|token|api[-_]?key|^t?otp$|backup[-_]?codes?|session|private[-_]?key|hmac[-_]?key|^note[-_]?keys$|^app[-_]?key$|access[-_]?key|webhook/i;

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
  // A password named in text, outside a query string: bare or in quotes, as
  // Node writes out an object, after the name of a setting such as
  // SMTP_PASSWORD, and in SQL (password 'x'), as the tests set the passwords
  // of the roles (finding L31 of the D2 review of step 3.8b). A quote inside
  // the value does not end it: SQL doubles it, other text escapes it.
  [
    /((?<![a-z0-9])(?:password|passwd|pwd)["']?(?:\s{0,8}[=:]\s{0,8}|\s{1,8}(?=['"])))(?:'(?:[^'\\\r\n]|''|\\.){0,1024}'?|"(?:[^"\\\r\n]|\\.){0,1024}"?|[^\s&,;"']+)/gi,
    "$1[redacted]",
  ],
  // A key in PEM, also when its end is missing. Base64 has no dash, so the
  // block ends at the next dash or after a bounded length.
  [/-----BEGIN [A-Z0-9 ]{1,40}-----[^-]{0,16384}(?:-----END [A-Z0-9 ]{1,40}-----)?/g, "[redacted key]"],
  // Password hashes: argon2, bcrypt, and the salt:key in hex of scrypt.
  [/\$argon2(?:id|i|d)\$[^\s"]{1,1024}/g, "[redacted hash]"],
  [/\$2[abxy]?\$\d{2}\$[./A-Za-z0-9]{53}/g, "[redacted hash]"],
  [/\b[0-9a-f]{32}:[0-9a-f]{64,1024}\b/gi, "[redacted hash]"],
  // Keys with a shape of their own, also without their name: the private key
  // of age that opens every backup, in both forms (Bech32 of 32 bytes), and
  // the APP_KEY of Coolify.
  [/AGE-SECRET-KEY-(?:PQ-)?1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}/gi, "[redacted key]"],
  [/\bbase64:[A-Za-z0-9+/]{43}=/g, "[redacted key]"],
  // A secret of keys.md written out as a setting, as an environment or a
  // .env file shows it: NAME=value or NAME: value, in quotes or bare. Last,
  // so that a key in PEM goes whole first.
  [
    /((?<![A-Za-z0-9_])(?:[A-Z0-9]{1,32}_){0,8}(?:SECRET|TOKEN|PASSWORD|PEPPERS?|HMAC_KEY|NOTE_KEYS|APP_KEY|PRIVATE_KEY|ACCESS_KEY|ACCESS_KEY_ID|WEBHOOK|DATABASE_URL)\s{0,8}[=:]\s{0,8})(?:'(?:[^'\\\r\n]|''|\\.){0,4096}'?|"(?:[^"\\\r\n]|\\.){0,4096}"?|[^\s"';]+)/g,
    "$1[redacted]",
  ],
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

// The address of a request goes into the log cut to 2 KiB, before the
// masking (finding L30 of the D2 review of step 3.8b). A visitor chooses the
// address, Node takes up to 16 KiB of headers, and masking runs every pattern
// over the whole line. The cut falls at the end of a part, so that no piece
// of a value stays behind: half a secret escapes the patterns that know its
// shape. In the path that is a /. In the query it is only the ? or an &
// between two parameters: a value may hold a / or a ?, as a key in base64
// does.
export const longestAddress = 2048;

export function cutAddress(url: string): string {
  if (url.length <= longestAddress) return url;
  const kept = url.slice(0, longestAddress);
  const query = kept.indexOf("?");
  const edge = query === -1 ? kept.lastIndexOf("/") : Math.max(query, kept.lastIndexOf("&"));
  return `${kept.slice(0, edge + 1)}[cut]`;
}

// What Fastify writes of a request, as its own description does, with the
// address cut, and without the address and port of the connection: no line
// holds an IP address. Behind the proxy that address is the proxy's, but
// locally, or after a change to the proxy, it is the visitor's own. keys.md
// in turfer-ops finds the proxy for TRUSTED_PROXIES with Docker instead.
// Anything else under the name req stays as it is.
interface Asked {
  raw: unknown;
  method?: unknown;
  url?: unknown;
  host?: unknown;
}

const isAsked = (value: unknown): value is Asked => typeof value === "object" && value !== null && "raw" in value;

const describeRequest = (value: unknown) =>
  isAsked(value)
    ? {
        method: value.method,
        url: typeof value.url === "string" ? cutAddress(value.url) : value.url,
        host: value.host,
      }
    : value;

// Masking the finished line covers everything that ends up in it: the message,
// the fields, errors with their stacks and the bindings of child loggers.
export function createLogger(destination?: DestinationStream): Logger {
  return pino(
    {
      // Without the process id and the name of the machine.
      base: null,
      // Before the line is written, so before the masking. Fastify takes
      // these over its own.
      serializers: { req: describeRequest },
      hooks: { streamWrite: (line) => `${JSON.stringify(mask(JSON.parse(line)))}\n` },
    },
    destination,
  );
}
