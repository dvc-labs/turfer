// The screens of the app under /app, each at its own address, as the router
// shows them. main.ts starts the router with these; a test starts the same
// router with the same screens, around the played API.
import type { App } from "./app.ts";
import { type RouterOptions, appBase } from "./components/router.ts";
import { exportAddress, showExportImport } from "./export-import.ts";
import { registerAddress } from "./addresses.ts";
import { showNotFound } from "./not-found.ts";
import { paybackAddress, showPayback } from "./payback.ts";
import { showNewRide, showRideEdit } from "./ride-form.ts";
import { showNewRoute, showRouteEdit } from "./route-form.ts";
import { editRideAddress, newRideAddress, ridesAddress, showRides } from "./rides.ts";
import { editRouteAddress, newRouteAddress, routesAddress, showRoutes } from "./routes.ts";
import { showStats, statsAddress } from "./stats.ts";
import { showStop, showStops, stopAddress, stopsAddress } from "./stops.ts";

export function appScreens(app: App): RouterOptions {
  return {
    screens: {
      // Sign-in comes back here. Someone who is signed in goes on to the
      // rides, which take the place of this address.
      [appBase]: (still) => void app.session.open(still, () => app.go(ridesAddress, { replace: true })),
      // Registering, for a visitor: a signed-in Turfer goes on to the rides,
      // which take the place of this address.
      [registerAddress]: (still) => void app.session.register(still, () => app.go(ridesAddress, { replace: true })),
      [ridesAddress]: (still) => void showRides(app, still),
      [newRideAddress]: (still) => void showNewRide(app, still),
      [editRideAddress]: (still) => void showRideEdit(app, still),
      [statsAddress]: (still) => void showStats(app, still),
      [paybackAddress]: (still) => void showPayback(app, still),
      [routesAddress]: (still) => void showRoutes(app, still),
      [newRouteAddress]: (still) => void showNewRoute(app, still),
      [editRouteAddress]: (still) => void showRouteEdit(app, still),
      [stopsAddress]: (still) => void showStops(app, still),
      [stopAddress]: (still) => void showStop(app, still),
      [exportAddress]: (still) => void showExportImport(app, still),
    },
    // An address under /app that the app does not know: not-found, with the
    // frame of whoever is there, never sign-in.
    notFound: (still) => void app.session.forAnyone(still, (frame) => showNotFound(app.t, frame)),
  };
}
