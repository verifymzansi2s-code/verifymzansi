/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import { lockPageScroll } from "./scroll-lock";

const { style } = document.documentElement;

describe("lockPageScroll", () => {
  afterEach(() => {
    style.overflow = "";
  });

  it("locks the page and lets it scroll again", () => {
    const release = lockPageScroll();
    expect(style.overflow).toBe("hidden");
    release();
    expect(style.overflow).toBe("");
  });

  it.each([
    ["the first layer closes first", [0, 1]],
    ["the last layer closes first", [1, 0]],
  ])("stays locked until both layers are closed: %s", (_name, [closes, thenCloses]) => {
    const releases = [lockPageScroll(), lockPageScroll()];
    releases[closes]();
    expect(style.overflow).toBe("hidden");
    releases[thenCloses]();
    expect(style.overflow).toBe("");
  });

  it("counts each layer once, however often it is released", () => {
    const releaseFirst = lockPageScroll();
    const releaseSecond = lockPageScroll();
    releaseFirst();
    releaseFirst();
    expect(style.overflow).toBe("hidden");
    releaseSecond();
    releaseFirst();
    expect(style.overflow).toBe("");

    // A late second release does not unlock the next layer either.
    const releaseNext = lockPageScroll();
    releaseFirst();
    expect(style.overflow).toBe("hidden");
    releaseNext();
    expect(style.overflow).toBe("");
  });

  it("puts back the inline value the page had", () => {
    style.overflow = "clip";
    const releaseFirst = lockPageScroll();
    const releaseSecond = lockPageScroll();
    releaseFirst();
    releaseSecond();
    expect(style.overflow).toBe("clip");
  });
});
