// Which build of the web app a page is. Each build gets a name of its own
// (vite.config.ts writes it into the page, as the meta tag below), the server
// reads it from the same page and names it on every answer (the header). A
// tab that sees another build than its own runs older code than the server:
// after a rollout, an answer of a new shape would fail in it (apps/web/src/
// build.ts says what the tab does then).
export const buildMeta = "turfer-build";
export const buildHeader = "x-turfer-build";

// A name as the build gives it: a random UUID, new with every build.
export const buildName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
