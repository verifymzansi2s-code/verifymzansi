let holders = 0;
let overflowBefore = "";

/**
 * Stops the page behind a full-screen layer from scrolling. Layers can overlap
 * and close in any order: the first one locks, and the page scrolls again (with
 * the inline value it had before) only when the last one has released.
 *
 * The lock is on <html>: on <body> it turned the body into a scroll container,
 * and the sticky header then left the screen on a scrolled page (globals.css).
 *
 * Returns the release function, which can be used as an effect's cleanup.
 * Calling it more than once does nothing.
 */
export function lockPageScroll(): () => void {
  const { style } = document.documentElement;
  if (holders === 0) {
    overflowBefore = style.overflow;
    style.overflow = "hidden";
  }
  holders += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    if (holders === 0) style.overflow = overflowBefore;
  };
}
