// How every screen opens and follows its data, in one place. Each screen had
// its own copy of it (tests/web/shared-modules.test.ts).
//
// Opening: a ring while the screen reads (loadingState), then what it read.
// A session that is gone shows sign-in, never "could not load"
// (api/client.md, rule 6); a newer build says so (build.ts); anything else
// is the sentence of the screen that it could not load, which is what the
// screen is now, not something that just happened. Once the screen is no
// longer on show, nothing is drawn at all (rule 5).
import type { Key } from "@turfer/i18n";
import { type Client, failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { loadingState } from "./components/loading-state.ts";
import { text } from "./components/text.ts";
import { outcomeOf } from "./outcome.ts";

export interface LoadScreen<T> {
  read: () => Promise<T>;
  // Draws the page with this content, in the zones of the screen.
  page: (content: Node[]) => void;
  // What the ring says while it waits, for a screen reader.
  waiting: Key;
  // What the screen says when it could not load.
  unreachable: Key;
}

// What was read, or null when there is nothing for the screen to draw.
export async function loadScreen<T>(app: Pick<App, "t" | "session">, still: Still, { read, page, waiting, unreachable }: LoadScreen<T>): Promise<{ value: T } | null> {
  const { t } = app;
  page([loadingState(t(waiting))]);
  try {
    const value = await read();
    return still() ? { value } : null;
  } catch (error) {
    if (!still()) return null;
    const outcome = outcomeOf(failureOf(error));
    if (outcome === "signedOut") app.session.expired();
    else page([text(t(outcome === "updated" ? "app.outdated" : unreachable))]);
    return null;
  }
}

// The book read again while a screen is on show, as after a write that was
// refused because another device was first: true once read, false when it
// could not (the screen stays as it is), null for someone who went elsewhere
// meanwhile, or whose session is gone (sign-in shows, rule 6).
export async function readBook(app: Pick<App, "session" | "client">, still: Still): Promise<boolean | null> {
  try {
    await app.client.load();
  } catch (error) {
    if (!still()) return null;
    if (outcomeOf(failureOf(error)) !== "signedOut") return false;
    app.session.expired();
    return null;
  }
  return still() ? true : null;
}

// What another screen writes may end while this one is on show, when it was
// left before its answer came: the screen follows the book for as long as it
// is on show, and stops hearing once it is gone (api/client.md, part 5).
export function followBook(client: Pick<Client, "onChange">, still: Still, show: () => void): void {
  const stopHearing = client.onChange(() => {
    if (still()) show();
    else stopHearing();
  });
}
