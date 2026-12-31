// The other tabs of this browser. All tabs share one session cookie, so a tab
// that signs in, as the same account or as another, changes who every tab
// is. A tab that loaded before still holds the book and the cursor of the
// account it loaded for: a new ride with a new line, typed there, landed in
// the account that was signed in since (reviews 3.5b and 3.8b).
//
// The tabs tell each other through what they share, localStorage: a mark
// that a tab replaces when it starts a sign-in, before the cookie can
// change, and once more when it is back from one. A tab that finds another
// mark than the one it loaded with no longer knows whose page it is. It
// sends nothing more of its own data: its requests are answered here, as
// unauthenticated, and never leave. And it loads again as soon as it is on
// show, to ask who is signed in now.
//
// Whether the same account signed in again cannot be told here: the server
// names no account. So a form in an old tab is lost in that case too.
// Without localStorage, as with some strict settings, nothing is shared and
// nothing is noticed.

export interface OtherTabsDeps {
  // What all tabs of this site share, and what this tab alone remembers
  // until it closes. A browser may refuse either: asking can throw.
  shared: () => Pick<Storage, "getItem" | "setItem">;
  tab: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  // A mark no other tab made.
  newMark: () => string;
  // Hears when another tab replaced the mark.
  onMark: (listener: () => void) => void;
  // Whether this tab is on show, and when it comes on show.
  shown: () => boolean;
  onShown: (listener: () => void) => void;
  // Loads the page again.
  reload: () => void;
}

export interface OtherTabs {
  // This tab starts a sign-in, and is about to leave for it.
  signingIn: () => void;
  // Whether no tab signed in since this page loaded.
  same: () => boolean;
  // The mark all tabs share now, which every sign-in replaces; null where
  // nothing is shared. What a page says on its way to a new load carries it
  // (write-message.ts).
  mark: () => string | null;
  // A fetch for the data of the account this page loaded for: once another
  // tab signed in, it sends nothing and answers as the API does to nobody.
  guarded: (fetch: typeof window.fetch) => typeof window.fetch;
}

// The mark all tabs share, and that this tab is on its way to a sign-in.
export const signInMark = "turfer.sign-in";
export const signingInKey = "turfer.signing-in";

const browserDeps = (): OtherTabsDeps => ({
  shared: () => window.localStorage,
  tab: () => window.sessionStorage,
  newMark: () => crypto.randomUUID(),
  onMark: (listener) => {
    window.addEventListener("storage", (event) => {
      // A null key is the whole storage cleared.
      if (event.key === signInMark || event.key === null) listener();
    });
  },
  shown: () => document.visibilityState === "visible",
  onShown: (listener) => {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") listener();
    });
  },
  reload: () => {
    window.location.reload();
  },
});

export function watchOtherTabs(deps: OtherTabsDeps = browserDeps()): OtherTabs {
  const read = (): string | null => {
    try {
      return deps.shared().getItem(signInMark);
    } catch {
      return null;
    }
  };
  const replace = () => {
    try {
      deps.shared().setItem(signInMark, deps.newMark());
    } catch {
      // Nothing is shared.
    }
  };
  // Back from a sign-in this tab started: the cookie may be another now.
  let back = false;
  try {
    back = deps.tab().getItem(signingInKey) !== null;
    deps.tab().removeItem(signingInKey);
  } catch {
    // Nothing was kept.
  }
  if (back) replace();

  let loadedWith = read();
  let over = false;
  const same = () => {
    if (!over && read() !== loadedWith) {
      over = true;
      // A tab in the background loads when someone looks at it: by then the
      // sign-in in the other tab is mostly done.
      if (deps.shown()) deps.reload();
      else deps.onShown(() => deps.reload());
    }
    return !over;
  };
  deps.onMark(() => void same());

  return {
    signingIn() {
      try {
        deps.tab().setItem(signingInKey, "1");
      } catch {
        // The tab comes back without saying so; its start was said.
      }
      replace();
      // This tab's own mark: it is the one that leaves.
      loadedWith = read();
    },
    same,
    mark: read,
    guarded: (fetch) => (input, init) =>
      same()
        ? fetch(input, init)
        : Promise.resolve(new Response(JSON.stringify({ code: "unauthenticated" }), { status: 401, headers: { "content-type": "application/json" } })),
  };
}
