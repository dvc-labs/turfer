// Which build of the web app this page is, and whether the server runs
// another one since. After a rollout a tab that was open keeps running the
// code it loaded, and an answer in a new shape fails in it: the tombstones
// of the review of phase 3 did, in every tab opened before them. The page
// names its build in its head, and every answer of the server names the
// build it serves (buildMeta and buildHeader in packages/core). A tab that
// sees another build is outdated, for good:
// - an answer it can still read works as before;
// - one it cannot read is "outdated" (api.ts), never "not kept": a write the
//   server answered went through;
// - it says so once, in a message that stays and that no other message
//   replaces, with a button to load the page anew (main.ts);
// - the next screen it goes to, also by Back, loads the page anew, with the
//   new build (components/router.ts).
// It never loads by itself while a screen is on show: what is typed in a
// form stays. A page without a name, as with npm run dev, checks nothing.
import { buildHeader, buildMeta } from "@turfer/core";

export interface BuildDeps {
  // The name of the build this page is, or null.
  own: () => string | null;
}

export interface Build {
  // A fetch that notes the build of every answer.
  checked: (fetch: typeof window.fetch) => typeof window.fetch;
  // Whether an answer named another build.
  outdated: () => boolean;
  // Hears once, when the first such answer comes.
  onOutdated: (listener: () => void) => void;
}

const browserDeps = (): BuildDeps => ({
  own: () => document.querySelector(`meta[name="${buildMeta}"]`)?.getAttribute("content") ?? null,
});

export function watchBuild(deps: BuildDeps = browserDeps()): Build {
  const own = deps.own();
  let outdated = false;
  const listeners: (() => void)[] = [];
  const note = (response: Response) => {
    const served = response.headers.get(buildHeader);
    if (outdated || own === null || served === null || served === own) return;
    outdated = true;
    for (const listener of listeners.splice(0)) listener();
  };
  return {
    checked: (fetch) => async (input, init) => {
      const response = await fetch(input, init);
      note(response);
      return response;
    },
    outdated: () => outdated,
    onOutdated(listener) {
      if (outdated) listener();
      else listeners.push(listener);
    },
  };
}
