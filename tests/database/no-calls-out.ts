// Loaded into the real server by the tests that start it (--import), before
// the server wraps fetch: every call out is answered here, so no request
// leaves the machine. The check of breaches gets an answer that names no
// breach, padded as the real one; anything else is refused.
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  if (/^\/range\/[0-9A-F]{5}$/.test(new URL(request.url).pathname)) {
    return Promise.resolve(new Response(`${"0".repeat(35)}:0\r\n${"A".repeat(35)}:0`, { headers: { "content-type": "text/plain" } }));
  }
  return Promise.resolve(new Response("No call leaves a test", { status: 502 }));
};
