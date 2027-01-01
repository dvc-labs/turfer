// The addresses of the screens that the rides link to, apart from the
// screens themselves, so that the rides can name them without loading them.
// The app: the screen of the rides for whoever is signed in, sign-in for
// anyone else. The way into the app in the header links to it for a
// visitor, and to the rides for a signed-in Turfer.
export const appAddress = "/app";
export const ridesAddress = "/app/rides";
// Registering, for a visitor: "Nog geen account?" on sign-in leads there.
export const registerAddress = "/app/register";
export const statsAddress = "/app/stats";
export const paybackAddress = "/app/payback";
export const routesAddress = "/app/routes";
export const stopsAddress = "/app/stops";
// The screen of one stop, with its id: /app/stops/stop?id=….
export const stopAddress = "/app/stops/stop";
export const exportAddress = "/app/export";
