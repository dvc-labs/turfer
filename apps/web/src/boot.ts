// The entry of the page: the stylesheets at once, so that the page has the
// colours of its theme before anything is drawn; then Temporal where the
// browser lacks it, and then the app.
import "./components/styles.ts";
import { withTemporal } from "./temporal.ts";

await withTemporal(() => import("./main.ts"));
