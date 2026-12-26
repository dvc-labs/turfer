// @vitest-environment happy-dom
// After a rollout a tab that was open keeps running the code it loaded. The
// page names its build, every answer names the build of the server, and a
// tab that sees another one is outdated: it says so once and loads anew at
// the next screen (Codex on the tombstones of the review of phase 3).
import { buildHeader } from "@turfer/core";
import { describe, expect, it, vi } from "vitest";
import { watchBuild } from "../../apps/web/src/build.ts";

const page = "0190c8a0-0000-4000-8000-000000000001";
const newer = "0190c8a0-0000-4000-8000-000000000002";
const answering = (build: string | null) => () =>
  Promise.resolve(new Response("{}", { headers: build === null ? {} : { [buildHeader]: build } }));

describe("the build of the page", () => {
  it("stays current while every answer names the same build, or none", async () => {
    const build = watchBuild({ own: () => page });
    const heard = vi.fn();
    build.onOutdated(heard);

    await build.checked(answering(page))("/v1/changes?since=0");
    await build.checked(answering(null))("/v1/changes?since=0");

    expect(build.outdated()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
  });

  it("is outdated for good once an answer names another build, and says so once", async () => {
    const build = watchBuild({ own: () => page });
    const heard = vi.fn();
    build.onOutdated(heard);

    const answer = await build.checked(answering(newer))("/v1/changes?since=0");
    await build.checked(answering(newer))("/v1/rides");
    await build.checked(answering(page))("/v1/rides");

    // The answer itself goes on as it came: a screen may still read it.
    expect(await answer.json()).toEqual({});
    expect(build.outdated()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    const late = vi.fn();
    build.onOutdated(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  // npm run dev serves a page without a name: nothing to compare.
  it("checks nothing on a page without a name", async () => {
    const build = watchBuild({ own: () => null });

    await build.checked(answering(newer))("/v1/changes?since=0");

    expect(build.outdated()).toBe(false);
  });

  it("reads its name from the head of the page", async () => {
    const meta = document.createElement("meta");
    meta.name = "turfer-build";
    meta.content = page;
    document.head.append(meta);
    try {
      const build = watchBuild();
      await build.checked(answering(newer))("/v1/changes?since=0");
      expect(build.outdated()).toBe(true);
    } finally {
      meta.remove();
    }
  });
});
