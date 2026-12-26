// Headers on every response. The policy allows files from this site only, and
// no inline code except the scripts whose hash it names, so an injected script
// or style does not run.
export function securityHeaders(scriptHashes: readonly string[]): Record<string, string> {
  const contentSecurityPolicy = [
    "default-src 'none'",
    ["script-src 'self'", ...scriptHashes].join(" "),
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self'",
    // The web app calls the API of this site, such as to sign in.
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

  return {
    "content-security-policy": contentSecurityPolicy,
    // One year of HTTPS only, for this host and every host under it: each
    // name a browser can open there serves HTTPS. No preload: the preload
    // list is built into browsers and slow to leave.
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "permissions-policy": "camera=(), geolocation=(), microphone=()",
    // Nothing is ready to be found yet.
    "x-robots-tag": "noindex",
  };
}
