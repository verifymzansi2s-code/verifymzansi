/**
 * @vitest-environment jsdom
 */
import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { AutoReveal } from "./auto-reveal";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "animate");
});

it("moves a waiting card but never dims it", () => {
  vi.useFakeTimers();
  const animation = { pause: vi.fn(), play: vi.fn(), finish: vi.fn(), cancel: vi.fn() };
  const animate = vi.fn((_frames: Keyframe[]) => animation);
  Object.defineProperty(Element.prototype, "animate", { configurable: true, value: animate });
  let arrive!: (entries: { isIntersecting: boolean; target: Element }[]) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof arrive) {
        arrive = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const { container } = render(
    <main>
      <div className="surface-card">Card</div>
      <AutoReveal />
    </main>
  );
  const card = container.querySelector<HTMLElement>(".surface-card")!;
  card.getBoundingClientRect = () => ({ top: window.innerHeight + 100 }) as DOMRect;
  vi.advanceTimersByTime(1_000);

  expect(animate).toHaveBeenCalledTimes(1);
  const frames = animate.mock.calls[0][0];
  expect(frames.some((frame) => "opacity" in frame)).toBe(false);
  expect(frames[0].transform).toBe("translateY(14px)");
  expect(animation.pause).toHaveBeenCalled();
  expect(animation.play).not.toHaveBeenCalled();

  arrive([{ isIntersecting: true, target: card }]);
  expect(animation.play).toHaveBeenCalledTimes(1);
});
