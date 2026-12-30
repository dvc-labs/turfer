// The home page at /, for anyone: the name, one line, and in the header the
// way into the app that fits whoever is there, once Turfer knows: a link to
// sign in for a visitor, one to the rides for a signed-in Turfer (one step
// less to sign in, Beslissingen 2026-12-31). The page itself stays the same
// for everyone, as the caches on the way keep it; only GET /v1/session, which
// names no account, says who is there. It also says once that this tab just
// signed out.
import type { Translator } from "@turfer/i18n";
import { renderPage } from "./components/page.ts";
import { text } from "./components/text.ts";
import { type Session, showSignedOutMessage } from "./sign-in.ts";

export function showHome(t: Translator["t"], session: Pick<Session, "forAnyone">): Promise<void> {
  document.title = t("comingSoon.title");
  const shown = session.forAnyone(
    () => true,
    (frame) =>
      void renderPage(t, {
        title: { text: t("app.name"), label: t("comingSoon.label"), display: true },
        content: [text(t("comingSoon.tagline"))],
        centred: true,
        ...frame,
      }),
  );
  // The page is drawn by now, with the place of the way in kept: the
  // message stays when it is drawn again.
  showSignedOutMessage(t);
  return shown;
}
