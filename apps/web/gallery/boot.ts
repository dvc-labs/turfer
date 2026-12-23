// The entry of the catalogue, as the one of the page: the stylesheets at once,
// then Temporal where the browser lacks it, and then the catalogue.
import "../src/components/styles.ts";
import { withTemporal } from "../src/temporal.ts";

await withTemporal(() => import("./gallery.ts"));
