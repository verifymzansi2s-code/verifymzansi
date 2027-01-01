/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

// Its own file: the pop-up's code must not have been loaded by another test.
const slow = vi.hoisted(() => {
  const gate = { requested: false, arrive: () => {}, loading: Promise.resolve() };
  gate.loading = new Promise<void>((resolve) => (gate.arrive = resolve));
  return gate;
});

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));
vi.mock("./prelaunch-banner-dialog", async (original) => {
  slow.requested = true;
  await slow.loading;
  return original();
});

import { PrelaunchBanner } from "./prelaunch-banner";

it("leaves the page scrolling until the pop-up has loaded", async () => {
  const locked = () => document.documentElement.style.overflow === "hidden";
  window.sessionStorage.clear();
  render(<PrelaunchBanner />);

  // The pop-up is due and its code is on the way, but not here yet.
  await vi.waitFor(() => expect(slow.requested).toBe(true), { timeout: 5000 });
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(locked()).toBe(false);

  slow.arrive();
  await screen.findByRole("dialog", {}, { timeout: 5000 });
  expect(locked()).toBe(true);
});
