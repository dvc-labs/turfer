// Where the overview of the shared blocks is served during the end-to-end
// tests: a small server of its own (e2e/gallery-server.ts), never the server
// of Turfer.
export const galleryPort = 8082;
export const galleryUrl = `http://127.0.0.1:${String(galleryPort)}/`;
