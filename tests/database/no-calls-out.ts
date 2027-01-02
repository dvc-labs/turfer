// Loaded into the real server by the tests that start it (--import), before
// the server wraps fetch: every call out is answered here, so no request
// leaves the machine. The check of breaches gets an answer that names no
// breach, padded as the real one to 800 lines of count 0 (the server takes
// nothing less); anything else is refused. It stands alone, as the image
// test mounts only this file.
const range = Array.from({ length: 800 }, (_, n) => `${n.toString(16).toUpperCase().padStart(35, "F")}:0`).join("\r\n");

globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  if (/^\/range\/[0-9A-F]{5}$/.test(new URL(request.url).pathname)) {
    return Promise.resolve(new Response(range, { headers: { "content-type": "text/plain" } }));
  }
  return Promise.resolve(new Response("No call leaves a test", { status: 502 }));
};
